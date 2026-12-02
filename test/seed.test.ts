import type { DatabaseSync } from 'node:sqlite';
import { type Client, Collection, type Guild, type GuildMember } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { createMembersRepo, type MemberRepo } from '../src/db/repositories/members.js';
import { createSettingsRepo, type SettingsRepo } from '../src/db/repositories/settings.js';
import { seedGuilds } from '../src/events/seed.js';
import type { Logger } from '../src/lib/logger.js';
import { openTestDb } from './helpers/db.js';

const guildId = 'guild-1';
const otherGuildId = 'guild-2';
const channelId = 'channel-1';
const limit = 10;
const joinedAt = new Date('2025-02-03T04:05:06.000Z');

type MemberOptions = {
  id?: string;
  username?: string;
  globalName?: string | null;
  displayName?: string;
  avatar?: string | null;
  bot?: boolean;
  joinedAt?: Date | null;
};

type Fetch = Mock<() => Promise<Collection<string, GuildMember>>>;
type Cache = Collection<string, GuildMember>;

function fakeMember(guild: Guild, options: MemberOptions = {}): GuildMember {
  const id = options.id ?? 'user-1';
  const avatar = options.avatar === undefined ? 'avatar-1' : options.avatar;

  return {
    guild,
    user: {
      id,
      username: options.username ?? 'test_user',
      globalName: options.globalName === undefined ? 'Test User' : options.globalName,
      bot: options.bot ?? false,
    },
    joinedAt: options.joinedAt === undefined ? joinedAt : options.joinedAt,
    displayName: options.displayName ?? 'Test Display',
    displayAvatarURL: () => `https://cdn.example/display/${id}/${avatar ?? 'default'}.png`,
  } as unknown as GuildMember;
}

function fakeGuild(id: string, memberCount = 0): { guild: Guild; fetch: Fetch; cache: Cache } {
  const cache = new Collection<string, GuildMember>();
  const fetch = vi.fn<() => Promise<Collection<string, GuildMember>>>();
  const guild = {
    id,
    name: `Guild ${id}`,
    memberCount,
    members: { fetch, cache },
  } as unknown as Guild;

  return { guild, fetch, cache };
}

function fakeClient(guilds: Guild[]): Client {
  const cache = new Collection<string, Guild>();
  for (const guild of guilds) {
    cache.set(guild.id, guild);
  }
  return { guilds: { cache } } as unknown as Client;
}

function collectionOf(members: GuildMember[]): Collection<string, GuildMember> {
  const collection = new Collection<string, GuildMember>();
  for (const member of members) {
    collection.set(member.user.id, member);
  }
  return collection;
}

function setFetched(fetch: Fetch, cache: Cache, fetched: GuildMember[]): void {
  fetch.mockResolvedValue(collectionOf(fetched));
  for (const member of fetched) {
    cache.set(member.user.id, member);
  }
}

describe('seed', () => {
  let db: DatabaseSync;
  let settings: SettingsRepo;
  let members: MemberRepo;
  let warn: ReturnType<typeof vi.fn>;
  let error: ReturnType<typeof vi.fn>;
  let logger: Logger;

  beforeEach(() => {
    db = openTestDb();
    settings = createSettingsRepo(db);
    members = createMembersRepo(db);
    warn = vi.fn();
    error = vi.fn();
    logger = { warn, error } as unknown as Logger;
  });

  afterEach(() => {
    db.close();
  });

  it('should seed member snapshots', async () => {
    const { guild, fetch, cache } = fakeGuild(guildId, 2);
    settings.setChannel(guildId, channelId);
    const user = fakeMember(guild, {
      id: 'user-1',
      username: 'alice',
      globalName: 'Alice',
      displayName: 'Alice Display',
      avatar: 'alice',
    });
    const bot = fakeMember(guild, {
      id: 'user-2',
      username: 'bot_user',
      globalName: null,
      displayName: 'Bot Display',
      avatar: null,
      bot: true,
      joinedAt: null,
    });
    setFetched(fetch, cache, [user, bot]);

    await seedGuilds(fakeClient([guild]), settings, members, limit, logger);

    expect(fetch).toHaveBeenCalledOnce();
    expect(members.get(guildId, 'user-1')).toMatchObject({
      guildId,
      userId: 'user-1',
      joinedAt: joinedAt.toISOString(),
      leftAt: null,
      username: 'alice',
      globalName: 'Alice',
      displayName: 'Alice Display',
      avatarUrl: 'https://cdn.example/display/user-1/alice.png',
      isBot: false,
      lastSeenAt: expect.any(String),
    });
    expect(members.get(guildId, 'user-2')).toMatchObject({
      guildId,
      userId: 'user-2',
      joinedAt: null,
      leftAt: null,
      username: 'bot_user',
      globalName: null,
      displayName: 'Bot Display',
      avatarUrl: 'https://cdn.example/display/user-2/default.png',
      isBot: true,
      lastSeenAt: expect.any(String),
    });
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('should skip disabled guild', async () => {
    const { guild, fetch, cache } = fakeGuild(guildId, 1);
    settings.setChannel(guildId, channelId);
    settings.setEnabled(guildId, false);
    setFetched(fetch, cache, [fakeMember(guild)]);

    await seedGuilds(fakeClient([guild]), settings, members, limit, logger);

    expect(fetch).not.toHaveBeenCalled();
    expect(members.get(guildId, 'user-1')).toBeUndefined();
  });

  it('should skip guild without channel', async () => {
    const { guild, fetch, cache } = fakeGuild(guildId, 1);
    setFetched(fetch, cache, [fakeMember(guild)]);

    await seedGuilds(fakeClient([guild]), settings, members, limit, logger);

    expect(fetch).not.toHaveBeenCalled();
    expect(members.get(guildId, 'user-1')).toBeUndefined();
  });

  it('should skip guild over member limit', async () => {
    const { guild, fetch } = fakeGuild(guildId, limit + 1);
    settings.setChannel(guildId, channelId);

    await seedGuilds(fakeClient([guild]), settings, members, limit, logger);

    expect(fetch).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      { guildId, memberCount: limit + 1, limit },
      'Skipping member seed: guild exceeds limit',
    );
    expect(members.get(guildId, 'user-1')).toBeUndefined();
  });

  it('should skip guild over fetched limit', async () => {
    const { guild, fetch, cache } = fakeGuild(guildId, limit);
    settings.setChannel(guildId, channelId);
    const fetched = Array.from({ length: limit + 1 }, (_, index) =>
      fakeMember(guild, { id: `user-${index}` }),
    );
    setFetched(fetch, cache, fetched);

    await seedGuilds(fakeClient([guild]), settings, members, limit, logger);

    expect(fetch).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      { guildId, memberCount: limit + 1, limit },
      'Skipping member seed: guild exceeds limit',
    );
    for (const member of fetched) {
      expect(members.get(guildId, member.user.id)).toBeUndefined();
    }
  });

  it('should skip member removed during fetch', async () => {
    const { guild, fetch, cache } = fakeGuild(guildId, 2);
    settings.setChannel(guildId, channelId);
    const kept = fakeMember(guild, { id: 'user-1' });
    const left = fakeMember(guild, { id: 'user-2' });
    fetch.mockResolvedValue(collectionOf([kept, left]));
    cache.set(kept.user.id, kept);

    await seedGuilds(fakeClient([guild]), settings, members, limit, logger);

    expect(fetch).toHaveBeenCalledOnce();
    expect(members.get(guildId, kept.user.id)).toBeDefined();
    expect(members.get(guildId, left.user.id)).toBeUndefined();
    expect(error).not.toHaveBeenCalled();
  });

  it('should log fetch failure and continue', async () => {
    const { guild, fetch } = fakeGuild(guildId, 1);
    settings.setChannel(guildId, channelId);
    fetch.mockRejectedValue(new Error('fetch failed'));
    const other = fakeGuild(otherGuildId, 1);
    settings.setChannel(otherGuildId, channelId);
    const member = fakeMember(other.guild, { id: 'user-2', username: 'bob' });
    setFetched(other.fetch, other.cache, [member]);

    await seedGuilds(fakeClient([guild, other.guild]), settings, members, limit, logger);

    expect(error).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error), guildId }),
      'Failed to seed guild members',
    );
    expect(members.get(otherGuildId, 'user-2')).toMatchObject({
      username: 'bob',
      leftAt: null,
    });
  });
});
