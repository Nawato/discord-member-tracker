import type { DatabaseSync } from 'node:sqlite';
import { Collection, EmbedBuilder, type Guild, type GuildMember, type Role } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { createEventRepo, type EventRepo } from '../src/db/repositories/events.js';
import {
  createMembersRepo,
  type MemberRepo,
  type MemberSnapshot,
} from '../src/db/repositories/members.js';
import { createSettingsRepo, type SettingsRepo } from '../src/db/repositories/settings.js';
import type { TrackerDeps } from '../src/events/join.js';
import { handleMemberUpdate } from '../src/events/memberUpdate.js';
import type { AuditKind, AuditMatch } from '../src/lib/audit.js';
import type { Logger } from '../src/lib/logger.js';
import { openTestDb } from './helpers/db.js';

const guildId = 'guild-1';
const userId = 'user-1';
const channelId = 'channel-1';
const storedAt = new Date('2025-01-01T00:00:00.000Z');

type AuditFn = NonNullable<TrackerDeps['audit']>;

type FakeRole = string | { id: string; name: string };

type MemberOptions = {
  nick?: string | null;
  avatar?: string | null;
  roles?: FakeRole[];
  everyone?: boolean;
  timeout?: number | null;
  boost?: number | null;
  pending?: boolean;
  partial?: boolean;
  bot?: boolean;
  username?: string;
  globalName?: string | null;
  displayName?: string;
};

function fakeGuild(): Guild {
  return { id: guildId, name: 'Test Guild', memberCount: 42 } as unknown as Guild;
}

function fakeRole(id: string, name: string): Role {
  return { id, name } as unknown as Role;
}

function fakeMember(guild: Guild, options: MemberOptions = {}): GuildMember {
  const roles = new Collection<string, Role>();
  if (options.everyone ?? true) {
    const everyone = fakeRole(guild.id, '@everyone');
    roles.set(everyone.id, everyone);
  }
  for (const value of options.roles ?? ['Member']) {
    const role = typeof value === 'string' ? { id: `role-${value}`, name: value } : value;
    roles.set(role.id, fakeRole(role.id, role.name));
  }

  const avatar = options.avatar ?? null;

  return {
    guild,
    user: {
      id: userId,
      username: options.username ?? 'test_user',
      globalName: options.globalName === undefined ? 'Test User' : options.globalName,
      bot: options.bot ?? false,
    },
    nickname: options.nick ?? null,
    avatar,
    roles: { cache: roles },
    communicationDisabledUntilTimestamp: options.timeout ?? null,
    premiumSinceTimestamp: options.boost ?? null,
    pending: options.pending ?? false,
    partial: options.partial ?? false,
    displayName: options.displayName ?? 'Test Display',
    displayAvatarURL: () => `https://cdn.example/display/${avatar ?? 'default'}.png`,
    avatarURL: () => (avatar === null ? null : `https://cdn.example/avatars/${avatar}.png`),
  } as unknown as GuildMember;
}

function field(embed: EmbedBuilder | undefined, name: string) {
  return embed?.data.fields?.find((entry) => entry.name === name);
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

function auditFor(matches: Partial<Record<AuditKind, AuditMatch>>): Mock<AuditFn> {
  const audit = vi.fn<AuditFn>();
  audit.mockImplementation(async (_guild, kind) => matches[kind] ?? null);
  return audit;
}

describe('member update', () => {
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
      joinedAt: storedAt.toISOString(),
      leftAt: null,
      username: 'old_user',
      globalName: 'Old Name',
      displayName: 'Old Display',
      avatarUrl: 'https://cdn.example/old.png',
      isBot: false,
      lastSeenAt: storedAt.toISOString(),
      ...overrides,
    });
  }

  it('should log nickname, roles, and timeout', async () => {
    settings.setChannel(guildId, channelId);
    seed();
    const until = Date.now() + 3_600_000;

    await handleMemberUpdate(
      fakeMember(guild, { nick: 'Old Nick' }),
      fakeMember(guild, {
        nick: 'New Nick',
        roles: ['Member', 'Moderator'],
        timeout: until,
        username: 'new_user',
        globalName: 'New Name',
        displayName: 'New Display',
      }),
      deps(),
    );

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(guild, channelId, expect.any(EmbedBuilder));
    const embed = send.mock.calls[0]?.[2];
    expect(embed?.data.title).toBe('Member updated');
    expect(field(embed, 'Nickname')?.value).toBe('Old Nick → New Nick');
    expect(field(embed, 'Roles')?.value).toBe('Added: Moderator');
    expect(field(embed, 'Timeout')?.value).toBe(`Until <t:${Math.floor(until / 1000)}:F>`);
    expect(embed?.data.thumbnail?.url).toBe('https://cdn.example/display/default.png');
    expect(members.get(guildId, userId)).toMatchObject({
      username: 'new_user',
      globalName: 'New Name',
      displayName: 'New Display',
      avatarUrl: 'https://cdn.example/display/default.png',
      lastSeenAt: expect.any(String),
    });
  });

  it('should record member update without channel', async () => {
    seed();
    const audit = auditFor({ timeout: auditMatch({ executorName: 'mod', reason: 'spam' }) });

    await handleMemberUpdate(
      fakeMember(guild, { nick: 'Old Nick' }),
      fakeMember(guild, {
        nick: 'New Nick',
        roles: ['Member', 'Moderator'],
        timeout: Date.now() + 60_000,
      }),
      deps({ events, audit }),
    );

    expect(send).not.toHaveBeenCalled();
    expect(events.list(guildId, userId, 10, 0)).toMatchObject([
      {
        type: 'member',
        occurredAt: expect.any(String),
        actorId: 'mod-1',
        details: {
          categories: ['nickname', 'roles', 'timeout'],
          timeoutReason: 'spam',
        },
      },
    ]);
  });

  it('should record untracked member update', async () => {
    await handleMemberUpdate(
      fakeMember(guild, { nick: 'Old Nick' }),
      fakeMember(guild, { nick: 'New Nick' }),
      deps({ events }),
    );

    expect(events.list(guildId, userId, 10, 0)).toMatchObject([
      {
        type: 'member',
        occurredAt: expect.any(String),
        actorId: null,
        details: { categories: ['nickname'] },
      },
    ]);
    expect(members.get(guildId, userId)).toMatchObject({ guildId, userId });
  });

  it('should log removed timeout with moderator and reason', async () => {
    settings.setChannel(guildId, channelId);
    seed();
    const audit = auditFor({
      timeout: auditMatch({ executorName: 'mod', reason: 'appeal' }),
    });

    await handleMemberUpdate(
      fakeMember(guild, { timeout: Date.now() + 60_000 }),
      fakeMember(guild),
      deps({ audit }),
    );

    const embed = send.mock.calls[0]?.[2];
    expect(send).toHaveBeenCalledTimes(1);
    expect(field(embed, 'Timeout')?.value).toBe('Removed\nBy <@mod-1> (mod)\nReason: appeal');
    expect(audit).toHaveBeenCalledWith(guild, 'timeout', userId, expect.any(Number), {
      fresh: true,
      timeoutState: 'removed',
    });
  });

  it('should log expired timeout without audit', async () => {
    settings.setChannel(guildId, channelId);
    seed();
    const audit = auditFor({ timeout: auditMatch() });

    await handleMemberUpdate(
      fakeMember(guild, { timeout: Date.now() - 60_000 }),
      fakeMember(guild),
      deps({ audit }),
    );

    const embed = send.mock.calls[0]?.[2];
    expect(send).toHaveBeenCalledTimes(1);
    expect(field(embed, 'Timeout')?.value).toBe('Expired');
    expect(audit).not.toHaveBeenCalled();
  });

  it('should log server avatar change', async () => {
    settings.setChannel(guildId, channelId);
    seed();

    await handleMemberUpdate(
      fakeMember(guild, { avatar: 'oldhash' }),
      fakeMember(guild, { avatar: 'newhash' }),
      deps(),
    );

    expect(send).toHaveBeenCalledTimes(1);
    const embed = send.mock.calls[0]?.[2];
    expect(field(embed, 'Server avatar')?.value).toBe(
      '[before](https://cdn.example/avatars/oldhash.png) → [after](https://cdn.example/avatars/newhash.png)',
    );
    expect(embed?.data.thumbnail?.url).toBe('https://cdn.example/display/newhash.png');
  });

  it('should skip profile changes when profile off', async () => {
    settings.setChannel(guildId, channelId);
    settings.setCategory(guildId, 'profile', false);
    seed();

    await handleMemberUpdate(
      fakeMember(guild, { nick: 'Old Nick', avatar: 'oldhash' }),
      fakeMember(guild, { nick: 'New Nick', avatar: 'newhash' }),
      deps(),
    );

    expect(send).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)?.avatarUrl).toBe('https://cdn.example/display/newhash.png');
  });

  it('should skip roles when roles off', async () => {
    settings.setChannel(guildId, channelId);
    settings.setCategory(guildId, 'roles', false);
    seed();

    await handleMemberUpdate(
      fakeMember(guild, { nick: 'Old Nick', roles: ['Member'] }),
      fakeMember(guild, { nick: 'New Nick', roles: ['Member', 'Moderator'] }),
      deps(),
    );

    expect(send).toHaveBeenCalledTimes(1);
    const embed = send.mock.calls[0]?.[2];
    expect(field(embed, 'Nickname')?.value).toBe('Old Nick → New Nick');
    expect(field(embed, 'Roles')).toBeUndefined();
  });

  it('should diff roles by id when names repeat', async () => {
    settings.setChannel(guildId, channelId);
    seed();

    await handleMemberUpdate(
      fakeMember(guild, { roles: [{ id: 'role-1', name: 'Member' }] }),
      fakeMember(guild, {
        roles: [
          { id: 'role-1', name: 'Member' },
          { id: 'role-2', name: 'Member' },
        ],
      }),
      deps(),
    );

    expect(send).toHaveBeenCalledTimes(1);
    const embed = send.mock.calls[0]?.[2];
    expect(field(embed, 'Roles')?.value).toBe('Added: Member');
  });

  it('should skip timeout when moderation off', async () => {
    settings.setChannel(guildId, channelId);
    settings.setCategory(guildId, 'moderation', false);
    seed();

    await handleMemberUpdate(
      fakeMember(guild),
      fakeMember(guild, { timeout: Date.now() + 60_000 }),
      deps(),
    );

    expect(send).not.toHaveBeenCalled();
  });

  it('should log timeout actor and reason', async () => {
    settings.setChannel(guildId, channelId);
    seed();
    const until = Date.now() + 3_600_000;
    const audit = auditFor({ timeout: auditMatch({ executorName: 'mod', reason: 'spam' }) });

    await handleMemberUpdate(
      fakeMember(guild),
      fakeMember(guild, { timeout: until }),
      deps({ audit }),
    );

    expect(send).toHaveBeenCalledTimes(1);
    expect(field(send.mock.calls[0]?.[2], 'Timeout')?.value).toBe(
      `Until <t:${Math.floor(until / 1000)}:F>\nBy <@mod-1> (mod)\nReason: spam`,
    );
    expect(audit).toHaveBeenCalledWith(guild, 'timeout', userId, expect.any(Number), {
      fresh: true,
      timeoutState: 'applied',
    });
  });

  it('should log boost start', async () => {
    settings.setChannel(guildId, channelId);
    seed();

    await handleMemberUpdate(fakeMember(guild), fakeMember(guild, { boost: Date.now() }), deps());

    expect(send).toHaveBeenCalledTimes(1);
    expect(field(send.mock.calls[0]?.[2], 'Boost')?.value).toBe('Started');
  });

  it('should log boost end', async () => {
    settings.setChannel(guildId, channelId);
    seed();

    await handleMemberUpdate(fakeMember(guild, { boost: Date.now() }), fakeMember(guild), deps());

    expect(send).toHaveBeenCalledTimes(1);
    expect(field(send.mock.calls[0]?.[2], 'Boost')?.value).toBe('Ended');
  });

  it('should log completed screening', async () => {
    settings.setChannel(guildId, channelId);
    seed();

    await handleMemberUpdate(fakeMember(guild, { pending: true }), fakeMember(guild), deps());

    expect(send).toHaveBeenCalledTimes(1);
    expect(field(send.mock.calls[0]?.[2], 'Screening')?.value).toBe('Completed');
  });

  it('should skip boost when boosts off', async () => {
    settings.setChannel(guildId, channelId);
    settings.setCategory(guildId, 'boosts', false);
    seed();

    await handleMemberUpdate(fakeMember(guild), fakeMember(guild, { boost: Date.now() }), deps());

    expect(send).not.toHaveBeenCalled();
  });

  it('should skip screening when joins off', async () => {
    settings.setChannel(guildId, channelId);
    settings.setCategory(guildId, 'joins', false);
    seed();

    await handleMemberUpdate(fakeMember(guild, { pending: true }), fakeMember(guild), deps());

    expect(send).not.toHaveBeenCalled();
  });

  it('should skip partial member', async () => {
    settings.setChannel(guildId, channelId);
    seed();

    await handleMemberUpdate(
      fakeMember(guild, {
        partial: true,
        everyone: false,
        roles: [],
        nick: null,
        avatar: null,
        timeout: null,
      }),
      fakeMember(guild, {
        nick: 'New Nick',
        avatar: 'newhash',
        roles: ['Member', 'Moderator'],
        timeout: Date.now() + 60_000,
        username: 'new_user',
        displayName: 'New Display',
      }),
      deps(),
    );

    expect(send).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)).toMatchObject({
      username: 'new_user',
      displayName: 'New Display',
      avatarUrl: 'https://cdn.example/display/newhash.png',
      lastSeenAt: expect.any(String),
    });
    expect(members.get(guildId, userId)?.lastSeenAt).not.toBe(storedAt.toISOString());
  });

  it('should skip disabled guild', async () => {
    settings.setChannel(guildId, channelId);
    settings.setEnabled(guildId, false);
    seed();

    await handleMemberUpdate(
      fakeMember(guild, { nick: 'Old Nick' }),
      fakeMember(guild, { nick: 'New Nick', username: 'new_user' }),
      deps(),
    );

    expect(send).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)).toMatchObject({
      username: 'old_user',
      displayName: 'Old Display',
      avatarUrl: 'https://cdn.example/old.png',
      lastSeenAt: storedAt.toISOString(),
    });
  });

  it('should skip send when channel unset', async () => {
    seed();

    await handleMemberUpdate(
      fakeMember(guild, { nick: 'Old Nick' }),
      fakeMember(guild, { nick: 'New Nick' }),
      deps(),
    );

    expect(send).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)?.lastSeenAt).not.toBe(storedAt.toISOString());
  });

  it('should skip bot when bot logging off', async () => {
    settings.setChannel(guildId, channelId);
    seed();

    await handleMemberUpdate(
      fakeMember(guild, { nick: 'Old Nick' }),
      fakeMember(guild, {
        nick: 'New Nick',
        bot: true,
        username: 'new_user',
        displayName: 'New Display',
      }),
      deps(),
    );

    expect(send).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)).toMatchObject({
      username: 'new_user',
      displayName: 'New Display',
      avatarUrl: 'https://cdn.example/display/default.png',
      lastSeenAt: expect.any(String),
    });
    expect(members.get(guildId, userId)?.lastSeenAt).not.toBe(storedAt.toISOString());
  });

  it('should skip send when nothing changed', async () => {
    settings.setChannel(guildId, channelId);
    seed();

    await handleMemberUpdate(fakeMember(guild), fakeMember(guild), deps());

    expect(send).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)?.lastSeenAt).not.toBe(storedAt.toISOString());
  });

  it('should log send failure', async () => {
    settings.setChannel(guildId, channelId);
    seed();
    send.mockRejectedValue(new Error('boom'));

    await expect(
      handleMemberUpdate(
        fakeMember(guild, { nick: 'Old Nick' }),
        fakeMember(guild, { nick: 'New Nick' }),
        deps(),
      ),
    ).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error), guildId, userId }),
      'Failed to send member update log',
    );
    expect(members.get(guildId, userId)?.lastSeenAt).not.toBe(storedAt.toISOString());
  });
});
