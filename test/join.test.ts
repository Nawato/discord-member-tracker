import type { DatabaseSync } from 'node:sqlite';
import { Collection, EmbedBuilder, type Guild, type GuildMember } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { createEventRepo, type EventRepo } from '../src/db/repositories/events.js';
import { createMembersRepo, type MemberRepo } from '../src/db/repositories/members.js';
import { createSettingsRepo, type SettingsRepo } from '../src/db/repositories/settings.js';
import { handleJoin, type TrackerDeps } from '../src/events/join.js';
import type { Logger } from '../src/lib/logger.js';
import { banKey } from '../src/lib/recent.js';
import { openTestDb } from './helpers/db.js';

const guildId = 'guild-1';
const userId = 'user-1';
const channelId = 'channel-1';
const joinedAt = new Date('2026-01-02T03:04:05.000Z');
const createdAt = new Date('2024-01-01T00:00:00.000Z');
const avatarUrl = 'https://cdn.example/avatar.png';

function fakeGuild(): Guild {
  return { id: guildId, name: 'Test Guild', memberCount: 42 } as unknown as Guild;
}

function fakeMember(
  guild: Guild,
  options: { bot?: boolean; joinedAt?: Date | null } = {},
): GuildMember {
  return {
    guild,
    user: {
      id: userId,
      username: 'test_user',
      globalName: 'Test User',
      bot: options.bot ?? false,
      createdAt,
    },
    joinedAt: options.joinedAt === undefined ? joinedAt : options.joinedAt,
    displayName: 'Test Display',
    roles: { cache: new Collection() },
    displayAvatarURL: () => avatarUrl,
  } as unknown as GuildMember;
}

describe('join', () => {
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

  function inviteField() {
    return send.mock.calls[0]?.[2].data.fields?.find((field) => field.name === 'Invite');
  }

  it('should store member and send embed', async () => {
    settings.setChannel(guildId, channelId);

    await handleJoin(fakeMember(guild), deps());

    expect(members.get(guildId, userId)).toMatchObject({
      guildId,
      userId,
      joinedAt: joinedAt.toISOString(),
      leftAt: null,
      username: 'test_user',
      globalName: 'Test User',
      displayName: 'Test Display',
      avatarUrl,
      isBot: false,
      lastSeenAt: expect.any(String),
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(guild, channelId, expect.any(EmbedBuilder));
    expect(send.mock.calls[0]?.[2].data.title).toBe('Member joined');
  });

  it('should record join event without channel', async () => {
    const resolveInvite = vi.fn(async () => ({
      code: 'abc123',
      inviterId: 'user-2',
      inviterName: 'Inviter',
    }));

    await handleJoin(fakeMember(guild), deps({ events, resolveInvite }));

    expect(send).not.toHaveBeenCalled();
    expect(events.list(guildId, userId, 10, 0)).toMatchObject([
      {
        guildId,
        userId,
        type: 'join',
        occurredAt: expect.any(String),
        actorId: null,
        details: {},
      },
    ]);
  });

  it('should omit username and invite from join event', async () => {
    const resolveInvite = vi.fn(async () => ({
      code: 'abc123',
      inviterId: 'user-2',
      inviterName: 'Inviter',
    }));

    await handleJoin(fakeMember(guild), deps({ events, resolveInvite }));

    const [event] = events.list(guildId, userId, 10, 0);
    expect(event?.details).toEqual({});
    expect(JSON.stringify(event)).not.toContain('test_user');
    expect(JSON.stringify(event)).not.toContain('abc123');
  });

  it('should clear recent ban', async () => {
    settings.setChannel(guildId, channelId);
    const recentBans = new Map([[banKey(guildId, userId), Date.now()]]);

    await handleJoin(fakeMember(guild), deps({ recentBans }));

    expect(recentBans.size).toBe(0);
  });

  it('should clear only matching guild ban', async () => {
    settings.setChannel(guildId, channelId);
    const recentBans = new Map([
      [banKey(guildId, userId), Date.now()],
      [banKey('guild-2', userId), Date.now()],
    ]);

    await handleJoin(fakeMember(guild), deps({ recentBans }));

    expect(recentBans.has(banKey(guildId, userId))).toBe(false);
    expect(recentBans.has(banKey('guild-2', userId))).toBe(true);
  });

  it('should skip disabled guild', async () => {
    settings.setChannel(guildId, channelId);
    settings.setEnabled(guildId, false);

    await handleJoin(fakeMember(guild), deps());

    expect(send).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)).toBeUndefined();
  });

  it('should skip send when channel unset', async () => {
    await handleJoin(fakeMember(guild), deps());

    expect(send).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)).toBeDefined();
  });

  it('should skip send when joins off', async () => {
    settings.setChannel(guildId, channelId);
    settings.setCategory(guildId, 'joins', false);

    await handleJoin(fakeMember(guild), deps());

    expect(send).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)).toBeDefined();
  });

  it('should skip bot when bot logging off', async () => {
    settings.setChannel(guildId, channelId);

    await handleJoin(fakeMember(guild, { bot: true }), deps());

    expect(send).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)?.isBot).toBe(true);
  });

  it('should include invite', async () => {
    settings.setChannel(guildId, channelId);
    const resolveInvite = vi.fn(async () => ({
      code: 'abc123',
      inviterId: 'user-2',
      inviterName: 'Inviter',
    }));

    await handleJoin(fakeMember(guild), deps({ resolveInvite }));

    expect(resolveInvite).toHaveBeenCalledWith(guild);
    expect(inviteField()?.value).toBe('abc123 by <@user-2> (Inviter)');
  });

  it('should mark unknown invite', async () => {
    settings.setChannel(guildId, channelId);
    const resolveInvite = vi.fn(async () => null);

    await handleJoin(fakeMember(guild), deps({ resolveInvite }));

    expect(inviteField()?.value).toBe('Unknown');
  });

  it('should omit invite when invites off', async () => {
    settings.setChannel(guildId, channelId);
    settings.setCategory(guildId, 'invites', false);
    const resolveInvite = vi.fn(async () => ({
      code: 'abc123',
      inviterId: 'user-2',
      inviterName: 'Inviter',
    }));

    await handleJoin(fakeMember(guild), deps({ resolveInvite }));

    expect(resolveInvite).not.toHaveBeenCalled();
    expect(inviteField()).toBeUndefined();
  });

  it('should skip invite when joins off', async () => {
    settings.setChannel(guildId, channelId);
    settings.setCategory(guildId, 'joins', false);
    const resolveInvite = vi.fn(async () => null);

    await handleJoin(fakeMember(guild), deps({ resolveInvite }));

    expect(resolveInvite).not.toHaveBeenCalled();
  });

  it('should log invite failure', async () => {
    settings.setChannel(guildId, channelId);
    const resolveInvite = vi.fn(async () => {
      throw new Error('boom');
    });

    await expect(handleJoin(fakeMember(guild), deps({ resolveInvite }))).resolves.toBeUndefined();

    expect(inviteField()?.value).toBe('Unknown');
    expect(send).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error), guildId, userId }),
      'Failed to resolve join invite',
    );
  });

  it('should store join date when missing', async () => {
    await handleJoin(fakeMember(guild, { joinedAt: null }), deps());

    expect(members.get(guildId, userId)?.joinedAt).toEqual(expect.any(String));
  });

  it('should log send failure', async () => {
    settings.setChannel(guildId, channelId);
    send.mockRejectedValue(new Error('boom'));

    await expect(handleJoin(fakeMember(guild), deps())).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error), guildId, userId }),
      'Failed to send join log',
    );
    expect(members.get(guildId, userId)).toBeDefined();
  });
});
