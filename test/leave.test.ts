import type { DatabaseSync } from 'node:sqlite';
import { Collection, type EmbedBuilder, type Guild, type GuildMember, type Role } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { createEventRepo, type EventRepo } from '../src/db/repositories/events.js';
import {
  createMembersRepo,
  type MemberRepo,
  type MemberSnapshot,
} from '../src/db/repositories/members.js';
import { createSettingsRepo, type SettingsRepo } from '../src/db/repositories/settings.js';
import type { TrackerDeps } from '../src/events/join.js';
import { handleLeave } from '../src/events/leave.js';
import type { AuditMatch } from '../src/lib/audit.js';
import type { Logger } from '../src/lib/logger.js';
import { banKey } from '../src/lib/recent.js';
import { openTestDb } from './helpers/db.js';

const guildId = 'guild-1';
const userId = 'user-1';
const channelId = 'channel-1';
const storedJoinedAt = new Date('2025-06-01T00:00:00.000Z');
const memberJoinedAt = new Date('2025-12-01T00:00:00.000Z');
const createdAt = new Date('2024-01-01T00:00:00.000Z');
const avatarUrl = 'https://cdn.example/avatar.png';

type LeaveAuditFn = NonNullable<TrackerDeps['leaveAudit']>;

function fakeGuild(): Guild {
  return { id: guildId, name: 'Test Guild', memberCount: 42 } as unknown as Guild;
}

function fakeRole(id: string, name: string): Role {
  return { id, name } as unknown as Role;
}

function fakeMember(
  guild: Guild,
  options: { bot?: boolean; joinedAt?: Date | null; partial?: boolean } = {},
): GuildMember {
  const roles = new Collection<string, Role>();
  const everyone = fakeRole(guild.id, '@everyone');
  const moderator = fakeRole('role-mod', 'Moderator');
  roles.set(everyone.id, everyone);
  roles.set(moderator.id, moderator);

  return {
    guild,
    user: {
      id: userId,
      username: 'test_user',
      globalName: 'Test User',
      bot: options.bot ?? false,
      createdAt,
    },
    joinedAt: options.joinedAt === undefined ? memberJoinedAt : options.joinedAt,
    displayName: 'Test Display',
    partial: options.partial ?? false,
    roles: { cache: roles },
    displayAvatarURL: () => avatarUrl,
  } as unknown as GuildMember;
}

function auditMatch(overrides: Partial<AuditMatch> = {}): AuditMatch {
  return {
    executorId: 'mod-1',
    executorName: 'moderator',
    reason: 'rule break',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function leaveAuditFor(
  action: 'kick' | 'ban' | null,
  match: AuditMatch = auditMatch(),
): Mock<LeaveAuditFn> {
  const audit = vi.fn<LeaveAuditFn>();
  audit.mockResolvedValue(action ? { action, match } : null);
  return audit;
}

function field(embed: EmbedBuilder | undefined, name: string) {
  return embed?.data.fields?.find((entry) => entry.name === name);
}

describe('leave', () => {
  let db: DatabaseSync;
  let settings: SettingsRepo;
  let members: MemberRepo;
  let events: EventRepo;
  let send: Mock<TrackerDeps['send']>;
  let error: ReturnType<typeof vi.fn>;
  let logger: Logger;
  let guild: Guild;

  beforeEach(() => {
    db = openTestDb();
    settings = createSettingsRepo(db);
    members = createMembersRepo(db);
    events = createEventRepo(db);
    send = vi.fn<TrackerDeps['send']>();
    error = vi.fn();
    logger = { error } as unknown as Logger;
    guild = fakeGuild();
  });

  afterEach(() => {
    db.close();
  });

  function deps(overrides: Partial<TrackerDeps> = {}): TrackerDeps {
    return { settings, members, send, logger, ...overrides };
  }

  function seed(overrides: Partial<MemberSnapshot> = {}): void {
    members.upsert({
      guildId,
      userId,
      joinedAt: storedJoinedAt.toISOString(),
      leftAt: null,
      username: 'old_user',
      globalName: 'Old User',
      displayName: 'Old Display',
      avatarUrl: 'https://cdn.example/old.png',
      isBot: false,
      lastSeenAt: storedJoinedAt.toISOString(),
      ...overrides,
    });
  }

  it('should store leave and use stored join date', async () => {
    settings.setChannel(guildId, channelId);
    seed();

    await handleLeave(fakeMember(guild), deps());

    const stored = members.get(guildId, userId);
    expect(stored?.joinedAt).toBe(storedJoinedAt.toISOString());
    expect(stored?.leftAt).toEqual(expect.any(String));
    expect(stored?.lastSeenAt).toBe(stored?.leftAt);
    expect(stored?.username).toBe('test_user');

    expect(send).toHaveBeenCalledTimes(1);
    const embed = send.mock.calls[0]?.[2];
    expect(embed?.data.title).toBe('Member left');
    const fields = embed?.data.fields ?? [];
    const joinedField = fields.find((entry) => entry.name === 'Joined');
    expect(joinedField?.value).toBe(`<t:${Math.floor(storedJoinedAt.getTime() / 1000)}:F>`);
    expect(fields.find((entry) => entry.name === 'Time in server')).toBeDefined();
    expect(fields.find((entry) => entry.name === 'Roles')?.value).toBe('Moderator');
  });

  it('should record leave event without channel', async () => {
    seed();

    await handleLeave(fakeMember(guild), deps({ events }));

    expect(send).not.toHaveBeenCalled();
    expect(events.list(guildId, userId, 10, 0)).toMatchObject([
      {
        type: 'leave',
        actorId: null,
        details: { roles: 1 },
      },
    ]);
  });

  it('should record kick event', async () => {
    settings.setChannel(guildId, channelId);
    seed();
    const leaveAudit = leaveAuditFor('kick', auditMatch({ reason: 'spam' }));

    await handleLeave(fakeMember(guild), deps({ events, leaveAudit }));

    expect(events.list(guildId, userId, 10, 0)).toMatchObject([
      {
        type: 'kick',
        occurredAt: '2026-01-01T00:00:00.000Z',
        actorId: 'mod-1',
        details: { reason: 'spam' },
      },
    ]);
  });

  it('should not record ban-triggered leave', async () => {
    settings.setChannel(guildId, channelId);
    seed();
    const leaveAudit = leaveAuditFor('ban');

    await handleLeave(fakeMember(guild), deps({ events, leaveAudit }));

    expect(events.count(guildId, userId)).toBe(0);
  });

  it('should skip disabled guild', async () => {
    settings.setChannel(guildId, channelId);
    settings.setEnabled(guildId, false);
    seed();

    await handleLeave(fakeMember(guild), deps());

    expect(send).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)).toMatchObject({
      joinedAt: storedJoinedAt.toISOString(),
      leftAt: null,
      username: 'old_user',
    });
  });

  it('should mark roles unknown for partial member', async () => {
    settings.setChannel(guildId, channelId);
    seed();

    await handleLeave(fakeMember(guild, { partial: true }), deps());

    expect(send).toHaveBeenCalledTimes(1);
    const fields = send.mock.calls[0]?.[2].data.fields ?? [];
    expect(fields.find((entry) => entry.name === 'Roles')?.value).toBe('Unknown');
    expect(members.get(guildId, userId)?.leftAt).toEqual(expect.any(String));
  });

  it('should skip send when leaves off', async () => {
    settings.setChannel(guildId, channelId);
    settings.setCategory(guildId, 'leaves', false);
    seed();

    await handleLeave(fakeMember(guild), deps());

    expect(send).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)?.leftAt).toEqual(expect.any(String));
  });

  it('should skip bot when bot logging off', async () => {
    settings.setChannel(guildId, channelId);
    seed();
    const leaveAudit = leaveAuditFor('kick');

    await handleLeave(fakeMember(guild, { bot: true }), deps({ leaveAudit }));

    expect(send).not.toHaveBeenCalled();
    expect(leaveAudit).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)?.leftAt).toEqual(expect.any(String));
  });

  it('should use member join date when not stored', async () => {
    settings.setChannel(guildId, channelId);

    await handleLeave(fakeMember(guild), deps());

    expect(members.get(guildId, userId)?.joinedAt).toBe(memberJoinedAt.toISOString());
    const fields = send.mock.calls[0]?.[2].data.fields ?? [];
    const joinedField = fields.find((entry) => entry.name === 'Joined');
    expect(joinedField?.value).toBe(`<t:${Math.floor(memberJoinedAt.getTime() / 1000)}:F>`);
  });

  it('should omit tenure when join date unknown', async () => {
    settings.setChannel(guildId, channelId);

    await handleLeave(fakeMember(guild, { joinedAt: null }), deps());

    expect(members.get(guildId, userId)?.joinedAt).toBeNull();
    const fields = send.mock.calls[0]?.[2].data.fields ?? [];
    expect(fields.some((entry) => entry.name === 'Joined')).toBe(false);
    expect(fields.some((entry) => entry.name === 'Time in server')).toBe(false);
  });

  it('should log kick with moderator', async () => {
    settings.setChannel(guildId, channelId);
    seed();
    const leaveAudit = leaveAuditFor('kick', auditMatch({ reason: 'spam' }));

    await handleLeave(fakeMember(guild), deps({ leaveAudit }));

    expect(send).toHaveBeenCalledTimes(1);
    const embed = send.mock.calls[0]?.[2];
    expect(embed?.data.title).toBe('Member kicked');
    expect(field(embed, 'Moderator')?.value).toBe('<@mod-1> (moderator)');
    expect(field(embed, 'Reason')?.value).toBe('spam');
    expect(leaveAudit).toHaveBeenCalledTimes(1);
    expect(leaveAudit).toHaveBeenCalledWith(
      guild,
      userId,
      storedJoinedAt.getTime(),
      expect.any(Number),
    );
    expect(members.get(guildId, userId)?.leftAt).toEqual(expect.any(String));
  });

  it('should record kick without channel', async () => {
    seed();
    const leaveAudit = leaveAuditFor('kick', auditMatch({ reason: 'spam' }));

    await handleLeave(fakeMember(guild), deps({ events, leaveAudit }));

    expect(send).not.toHaveBeenCalled();
    expect(leaveAudit).toHaveBeenCalledTimes(1);
    expect(events.list(guildId, userId, 10, 0)).toMatchObject([
      {
        type: 'kick',
        occurredAt: '2026-01-01T00:00:00.000Z',
        actorId: 'mod-1',
        details: { reason: 'spam' },
      },
    ]);
    expect(members.get(guildId, userId)?.leftAt).toEqual(expect.any(String));
  });

  it('should skip audit when moderation off', async () => {
    settings.setChannel(guildId, channelId);
    settings.setCategory(guildId, 'moderation', false);
    seed();
    const leaveAudit = leaveAuditFor('kick');

    await handleLeave(fakeMember(guild), deps({ leaveAudit }));

    expect(leaveAudit).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[2].data.title).toBe('Member left');
  });

  it('should suppress leave when audit finds ban', async () => {
    settings.setChannel(guildId, channelId);
    seed();
    const leaveAudit = leaveAuditFor('ban');

    await handleLeave(fakeMember(guild), deps({ leaveAudit }));

    expect(send).not.toHaveBeenCalled();
    expect(leaveAudit).toHaveBeenCalledTimes(1);
    expect(members.get(guildId, userId)?.leftAt).toEqual(expect.any(String));
  });

  it('should suppress leave for recent ban', async () => {
    settings.setChannel(guildId, channelId);
    seed();
    const leaveAudit = leaveAuditFor(null);
    const recentBans = new Map([[banKey(guildId, userId), Date.now()]]);

    await handleLeave(fakeMember(guild), deps({ leaveAudit, recentBans }));

    expect(send).not.toHaveBeenCalled();
    expect(leaveAudit).not.toHaveBeenCalled();
    expect(recentBans.size).toBe(0);
  });

  it('should ignore recent ban from another guild', async () => {
    settings.setChannel(guildId, channelId);
    seed();
    const leaveAudit = leaveAuditFor(null);
    const recentBans = new Map([[banKey('guild-2', userId), Date.now()]]);

    await handleLeave(fakeMember(guild), deps({ leaveAudit, recentBans }));

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[2].data.title).toBe('Member left');
    expect(leaveAudit).toHaveBeenCalledTimes(1);
    expect(recentBans.has(banKey('guild-2', userId))).toBe(true);
  });

  it('should ignore stale recent ban', async () => {
    settings.setChannel(guildId, channelId);
    seed();
    const leaveAudit = leaveAuditFor(null);
    const recentBans = new Map([[banKey(guildId, userId), Date.now() - 15_001]]);

    await handleLeave(fakeMember(guild), deps({ leaveAudit, recentBans }));

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[2].data.title).toBe('Member left');
    expect(leaveAudit).toHaveBeenCalledTimes(1);
  });

  it('should log leave when audit finds nothing', async () => {
    settings.setChannel(guildId, channelId);
    seed();
    const leaveAudit = leaveAuditFor(null);

    await handleLeave(fakeMember(guild), deps({ leaveAudit }));

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[2].data.title).toBe('Member left');
    expect(leaveAudit).toHaveBeenCalledTimes(1);
  });

  it('should log kick send failure', async () => {
    settings.setChannel(guildId, channelId);
    seed();
    send.mockRejectedValue(new Error('boom'));
    const leaveAudit = leaveAuditFor('kick');

    await expect(handleLeave(fakeMember(guild), deps({ leaveAudit }))).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error), guildId, userId }),
      'Failed to send kick log',
    );
    expect(members.get(guildId, userId)?.leftAt).toEqual(expect.any(String));
  });

  it('should log send failure', async () => {
    settings.setChannel(guildId, channelId);
    seed();
    send.mockRejectedValue(new Error('boom'));

    await expect(handleLeave(fakeMember(guild), deps())).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error), guildId, userId }),
      'Failed to send leave log',
    );
    expect(members.get(guildId, userId)?.leftAt).toEqual(expect.any(String));
  });
});
