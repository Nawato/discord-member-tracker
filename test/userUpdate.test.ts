import type { DatabaseSync } from 'node:sqlite';
import {
  type Client,
  Collection,
  EmbedBuilder,
  type Guild,
  type GuildMember,
  type User,
} from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { createEventRepo, type EventRepo } from '../src/db/repositories/events.js';
import {
  createMembersRepo,
  type MemberRepo,
  type MemberSnapshot,
} from '../src/db/repositories/members.js';
import { createSettingsRepo, type SettingsRepo } from '../src/db/repositories/settings.js';
import type { TrackerDeps } from '../src/events/join.js';
import { handleUserUpdate } from '../src/events/userUpdate.js';
import type { Logger } from '../src/lib/logger.js';
import { openTestDb } from './helpers/db.js';

const guildId = 'guild-1';
const otherGuildId = 'guild-2';
const profileOffGuildId = 'guild-3';
const missingGuildId = 'guild-4';
const userId = 'user-1';
const channelId = 'channel-1';
const storedAt = new Date('2025-01-01T00:00:00.000Z');

type UserOptions = {
  username?: string;
  globalName?: string | null;
  avatar?: string | null;
  bot?: boolean;
};

function fakeUser(options: UserOptions = {}): User {
  const avatar = options.avatar === undefined ? 'avatar-1' : options.avatar;

  return {
    id: userId,
    username: options.username ?? 'test_user',
    globalName: options.globalName === undefined ? 'Test User' : options.globalName,
    avatar,
    bot: options.bot ?? false,
    displayAvatarURL: () => `https://cdn.example/display/${avatar ?? 'default'}.png`,
    avatarURL: () => (avatar === null ? null : `https://cdn.example/avatars/${avatar}.png`),
  } as unknown as User;
}

function fakeMember(
  guild: Guild,
  options: { displayName?: string; avatar?: string } = {},
): GuildMember {
  const avatar = options.avatar ?? 'guild-avatar';

  return {
    guild,
    user: { id: userId },
    displayName: options.displayName ?? 'Guild Display',
    displayAvatarURL: () => `https://cdn.example/guilds/${guild.id}/${avatar}.png`,
  } as unknown as GuildMember;
}

type GuildOptions = {
  displayName?: string;
  avatar?: string;
  hasMember?: boolean;
  fetchMember?: { displayName?: string; avatar?: string } | null;
};

function fakeGuild(id: string, name: string, options: GuildOptions = {}): Guild {
  const cache = new Collection<string, GuildMember>();
  const fetch = vi.fn<() => Promise<GuildMember>>();
  const guild = { id, name, members: { cache, fetch } } as unknown as Guild;

  if (options.hasMember ?? true) {
    cache.set(userId, fakeMember(guild, options));
  }
  if (options.fetchMember) {
    fetch.mockResolvedValue(fakeMember(guild, options.fetchMember));
  } else if (options.fetchMember === null) {
    fetch.mockRejectedValue(new Error('Unknown Member'));
  }

  return guild;
}

function fakeClient(guilds: Guild[]): Client {
  const cache = new Collection<string, Guild>();
  for (const guild of guilds) {
    cache.set(guild.id, guild);
  }
  return { guilds: { cache } } as unknown as Client;
}

function field(embed: EmbedBuilder | undefined, name: string) {
  return embed?.data.fields?.find((entry) => entry.name === name);
}

describe('user update', () => {
  let db: DatabaseSync;
  let settings: SettingsRepo;
  let members: MemberRepo;
  let events: EventRepo;
  let send: Mock<TrackerDeps['send']>;
  let error: ReturnType<typeof vi.fn>;
  let logger: Logger;

  beforeEach(() => {
    db = openTestDb();
    settings = createSettingsRepo(db);
    members = createMembersRepo(db);
    events = createEventRepo(db);
    send = vi.fn<TrackerDeps['send']>();
    error = vi.fn();
    logger = { error } as unknown as Logger;
  });

  afterEach(() => {
    db.close();
  });

  function deps(overrides: Partial<TrackerDeps> = {}): TrackerDeps {
    return { settings, members, send, logger, ...overrides };
  }

  function seed(id: string, overrides: Partial<MemberSnapshot> = {}): void {
    members.upsert({
      guildId: id,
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

  it('should log username, display name, and avatar changes', async () => {
    settings.setChannel(guildId, channelId);
    seed(guildId);
    const guild = fakeGuild(guildId, 'Test Guild', { displayName: 'Test Display' });
    const oldUser = fakeUser({ username: 'old_user', globalName: 'Old Name', avatar: 'oldhash' });
    const newUser = fakeUser({ username: 'new_user', globalName: 'New Name', avatar: 'newhash' });

    await handleUserUpdate(oldUser, newUser, fakeClient([guild]), deps());

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(guild, channelId, expect.any(EmbedBuilder));
    const embed = send.mock.calls[0]?.[2];
    expect(embed?.data.title).toBe('Profile updated');
    expect(field(embed, 'Username')?.value).toBe('old\\_user → new\\_user');
    expect(field(embed, 'Display name')?.value).toBe('Old Name → New Name');
    expect(field(embed, 'Avatar')?.value).toBe(
      '[before](https://cdn.example/avatars/oldhash.png) → [after](https://cdn.example/avatars/newhash.png)',
    );
    expect(embed?.data.thumbnail?.url).toBe('https://cdn.example/display/newhash.png');
    expect(embed?.data.footer?.text).toBe('Test Guild');
    expect(members.get(guildId, userId)).toMatchObject({
      username: 'new_user',
      globalName: 'New Name',
      displayName: 'Test Display',
      avatarUrl: 'https://cdn.example/guilds/guild-1/guild-avatar.png',
      lastSeenAt: expect.any(String),
    });
  });

  it('should record profile event per guild without channel', async () => {
    seed(guildId);
    seed(otherGuildId);
    const guild = fakeGuild(guildId, 'Test Guild');
    const other = fakeGuild(otherGuildId, 'Other Guild');

    await handleUserUpdate(
      fakeUser({ username: 'old_user', avatar: 'oldhash' }),
      fakeUser({ username: 'new_user', avatar: 'newhash' }),
      fakeClient([guild, other]),
      deps({ events }),
    );

    expect(send).not.toHaveBeenCalled();
    for (const id of [guildId, otherGuildId]) {
      expect(events.list(id, userId, 10, 0)).toMatchObject([
        {
          type: 'profile',
          occurredAt: expect.any(String),
          actorId: null,
          details: { labels: ['Username'], avatar: true },
        },
      ]);
    }
  });

  it('should record untracked profile event', async () => {
    const guild = fakeGuild(guildId, 'Test Guild');

    await handleUserUpdate(
      fakeUser({ username: 'old_user' }),
      fakeUser({ username: 'new_user' }),
      fakeClient([guild]),
      deps({ events }),
    );

    expect(events.list(guildId, userId, 10, 0)).toMatchObject([
      {
        type: 'profile',
        occurredAt: expect.any(String),
        actorId: null,
        details: { labels: ['Username'], avatar: false },
      },
    ]);
    expect(members.get(guildId, userId)).toMatchObject({ guildId, userId });
  });

  it('should log avatar-only change', async () => {
    settings.setChannel(guildId, channelId);
    seed(guildId);
    const guild = fakeGuild(guildId, 'Test Guild');
    const oldUser = fakeUser({ avatar: 'oldhash' });
    const newUser = fakeUser({ avatar: 'newhash' });

    await handleUserUpdate(oldUser, newUser, fakeClient([guild]), deps());

    expect(send).toHaveBeenCalledTimes(1);
    const embed = send.mock.calls[0]?.[2];
    expect(embed?.data.fields?.map((entry) => entry.name)).toEqual(['Avatar']);
  });

  it('should send only to mutual guilds with profile logging and channel', async () => {
    settings.setChannel(guildId, channelId);
    settings.setChannel(profileOffGuildId, channelId);
    settings.setCategory(profileOffGuildId, 'profile', false);
    seed(guildId);
    seed(otherGuildId);
    seed(profileOffGuildId);
    const guild = fakeGuild(guildId, 'Test Guild');
    const other = fakeGuild(otherGuildId, 'Other Guild');
    const profileOff = fakeGuild(profileOffGuildId, 'Profile Off Guild');
    const missing = fakeGuild(missingGuildId, 'Missing Guild', { hasMember: false });

    await handleUserUpdate(
      fakeUser({ username: 'old_user' }),
      fakeUser({ username: 'new_user' }),
      fakeClient([guild, other, profileOff, missing]),
      deps(),
    );

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toBe(guild);
    for (const id of [guildId, otherGuildId, profileOffGuildId]) {
      expect(members.get(id, userId)).toMatchObject({
        username: 'new_user',
        displayName: 'Guild Display',
        avatarUrl: `https://cdn.example/guilds/${id}/guild-avatar.png`,
        lastSeenAt: expect.any(String),
      });
      expect(members.get(id, userId)?.lastSeenAt).not.toBe(storedAt.toISOString());
    }
    expect(members.get(missingGuildId, userId)).toBeUndefined();
  });

  it('should update snapshot when profile off', async () => {
    settings.setChannel(guildId, channelId);
    settings.setCategory(guildId, 'profile', false);
    seed(guildId);
    const guild = fakeGuild(guildId, 'Test Guild', { displayName: 'Test Display' });

    await handleUserUpdate(
      fakeUser({ username: 'old_user' }),
      fakeUser({ username: 'new_user' }),
      fakeClient([guild]),
      deps(),
    );

    expect(send).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)).toMatchObject({
      username: 'new_user',
      displayName: 'Test Display',
      avatarUrl: 'https://cdn.example/guilds/guild-1/guild-avatar.png',
      lastSeenAt: expect.any(String),
    });
    expect(members.get(guildId, userId)?.lastSeenAt).not.toBe(storedAt.toISOString());
  });

  it('should update snapshot when channel unset', async () => {
    seed(guildId);
    const guild = fakeGuild(guildId, 'Test Guild', { displayName: 'Test Display' });

    await handleUserUpdate(
      fakeUser({ username: 'old_user' }),
      fakeUser({ username: 'new_user' }),
      fakeClient([guild]),
      deps(),
    );

    expect(send).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)).toMatchObject({
      username: 'new_user',
      displayName: 'Test Display',
      lastSeenAt: expect.any(String),
    });
    expect(members.get(guildId, userId)?.lastSeenAt).not.toBe(storedAt.toISOString());
  });

  it('should verify uncached member before logging', async () => {
    settings.setChannel(guildId, channelId);
    seed(guildId, {
      displayName: 'Stored Display',
      avatarUrl: 'https://cdn.example/stored.png',
    });
    const guild = fakeGuild(guildId, 'Test Guild', {
      hasMember: false,
      fetchMember: { displayName: 'Fetched Display', avatar: 'fetched' },
    });

    await handleUserUpdate(
      fakeUser({ username: 'old_user' }),
      fakeUser({ username: 'new_user' }),
      fakeClient([guild]),
      deps(),
    );

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(guild, channelId, expect.any(EmbedBuilder));
    expect(members.get(guildId, userId)).toMatchObject({
      username: 'new_user',
      displayName: 'Fetched Display',
      avatarUrl: 'https://cdn.example/guilds/guild-1/fetched.png',
      lastSeenAt: expect.any(String),
    });
    expect(members.get(guildId, userId)?.lastSeenAt).not.toBe(storedAt.toISOString());
  });

  it('should skip uncached member when fetch fails', async () => {
    settings.setChannel(guildId, channelId);
    seed(guildId, { displayName: 'Stored Display' });
    const guild = fakeGuild(guildId, 'Test Guild', { hasMember: false, fetchMember: null });

    await handleUserUpdate(
      fakeUser({ username: 'old_user' }),
      fakeUser({ username: 'new_user' }),
      fakeClient([guild]),
      deps(),
    );

    expect(send).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)).toMatchObject({
      username: 'old_user',
      displayName: 'Stored Display',
      lastSeenAt: storedAt.toISOString(),
    });
  });

  it('should skip departed stored member when uncached', async () => {
    settings.setChannel(guildId, channelId);
    seed(guildId, { leftAt: storedAt.toISOString() });
    const guild = fakeGuild(guildId, 'Test Guild', { hasMember: false });

    await handleUserUpdate(
      fakeUser({ username: 'old_user' }),
      fakeUser({ username: 'new_user' }),
      fakeClient([guild]),
      deps(),
    );

    expect(send).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)?.username).toBe('old_user');
  });

  it('should skip disabled guild', async () => {
    settings.setChannel(guildId, channelId);
    settings.setEnabled(guildId, false);
    seed(guildId);
    const guild = fakeGuild(guildId, 'Test Guild');

    await handleUserUpdate(
      fakeUser({ username: 'old_user' }),
      fakeUser({ username: 'new_user' }),
      fakeClient([guild]),
      deps(),
    );

    expect(send).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)).toMatchObject({
      username: 'old_user',
      lastSeenAt: storedAt.toISOString(),
    });
  });

  it('should skip disabled guild before fetch', async () => {
    settings.setChannel(guildId, channelId);
    settings.setEnabled(guildId, false);
    seed(guildId);
    const guild = fakeGuild(guildId, 'Test Guild', { hasMember: false });
    const fetch = vi.mocked(guild.members.fetch);

    await handleUserUpdate(
      fakeUser({ username: 'old_user' }),
      fakeUser({ username: 'new_user' }),
      fakeClient([guild]),
      deps(),
    );

    expect(fetch).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)).toMatchObject({
      username: 'old_user',
      lastSeenAt: storedAt.toISOString(),
    });
  });

  it('should skip unchanged user', async () => {
    settings.setChannel(guildId, channelId);
    seed(guildId);
    const guild = fakeGuild(guildId, 'Test Guild');

    await handleUserUpdate(fakeUser(), fakeUser(), fakeClient([guild]), deps());

    expect(send).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)).toMatchObject({
      username: 'old_user',
      lastSeenAt: storedAt.toISOString(),
    });
  });

  it('should skip bot when bot logging off', async () => {
    settings.setChannel(guildId, channelId);
    seed(guildId);
    const guild = fakeGuild(guildId, 'Test Guild');

    await handleUserUpdate(
      fakeUser({ username: 'old_user' }),
      fakeUser({ username: 'new_user', bot: true }),
      fakeClient([guild]),
      deps(),
    );

    expect(send).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)).toMatchObject({
      username: 'new_user',
      lastSeenAt: expect.any(String),
    });
    expect(members.get(guildId, userId)?.lastSeenAt).not.toBe(storedAt.toISOString());
  });

  it('should skip null previous user', async () => {
    settings.setChannel(guildId, channelId);
    seed(guildId);
    const guild = fakeGuild(guildId, 'Test Guild');

    await handleUserUpdate(null, fakeUser({ username: 'new_user' }), fakeClient([guild]), deps());

    expect(send).not.toHaveBeenCalled();
    expect(members.get(guildId, userId)?.username).toBe('old_user');
  });

  it('should continue after send failure', async () => {
    settings.setChannel(guildId, channelId);
    settings.setChannel(otherGuildId, channelId);
    seed(guildId);
    seed(otherGuildId);
    const guild = fakeGuild(guildId, 'Test Guild');
    const other = fakeGuild(otherGuildId, 'Other Guild');
    send.mockRejectedValueOnce(new Error('boom'));

    await expect(
      handleUserUpdate(
        fakeUser({ username: 'old_user' }),
        fakeUser({ username: 'new_user' }),
        fakeClient([guild, other]),
        deps(),
      ),
    ).resolves.toBeUndefined();

    expect(send).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error), guildId, userId }),
      'Failed to send profile log',
    );
    expect(members.get(guildId, userId)?.username).toBe('new_user');
    expect(members.get(otherGuildId, userId)?.username).toBe('new_user');
  });
});
