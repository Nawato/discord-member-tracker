import type { DatabaseSync } from 'node:sqlite';
import { EmbedBuilder, type Guild, type GuildBan } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { createEventRepo, type EventRepo } from '../src/db/repositories/events.js';
import { createMembersRepo, type MemberRepo } from '../src/db/repositories/members.js';
import { createSettingsRepo, type SettingsRepo } from '../src/db/repositories/settings.js';
import type { TrackerDeps } from '../src/events/join.js';
import { handleBan, handleUnban } from '../src/events/moderation.js';
import type { AuditKind, AuditMatch } from '../src/lib/audit.js';
import type { Logger } from '../src/lib/logger.js';
import { banKey } from '../src/lib/recent.js';
import { openTestDb } from './helpers/db.js';

const guildId = 'guild-1';
const userId = 'user-1';
const channelId = 'channel-1';
const avatarUrl = 'https://cdn.example/avatar.png';
const occurredAt = new Date('2026-01-01T00:00:00.000Z');

type AuditFn = NonNullable<TrackerDeps['audit']>;

function fakeGuild(): Guild {
  return { id: guildId, name: 'Test Guild', memberCount: 42 } as unknown as Guild;
}

function fakeBan(guild: Guild, reason: string | null = null, bot = false): GuildBan {
  return {
    guild,
    user: {
      id: userId,
      username: 'bad_user',
      bot,
      displayAvatarURL: vi.fn(() => avatarUrl),
    },
    reason,
  } as unknown as GuildBan;
}

function auditMatch(overrides: Partial<AuditMatch> = {}): AuditMatch {
  return {
    executorId: 'mod-1',
    executorName: 'moderator',
    reason: 'rule break',
    createdAt: occurredAt,
    ...overrides,
  };
}

function auditFor(matches: Partial<Record<AuditKind, AuditMatch>>): Mock<AuditFn> {
  const audit = vi.fn<AuditFn>();
  audit.mockImplementation(async (_guild, kind) => matches[kind] ?? null);
  return audit;
}

function field(embed: EmbedBuilder | undefined, name: string) {
  return embed?.data.fields?.find((entry) => entry.name === name);
}

describe('moderation', () => {
  let db: DatabaseSync;
  let settings: SettingsRepo;
  let members: MemberRepo;
  let events: EventRepo;
  let send: Mock<TrackerDeps['send']>;
  let error: ReturnType<typeof vi.fn>;
  let logger: Logger;
  let guild: Guild;
  let recentBans: Map<string, number>;

  beforeEach(() => {
    db = openTestDb();
    settings = createSettingsRepo(db);
    members = createMembersRepo(db);
    events = createEventRepo(db);
    send = vi.fn<TrackerDeps['send']>();
    error = vi.fn();
    logger = { error } as unknown as Logger;
    guild = fakeGuild();
    recentBans = new Map();
  });

  afterEach(() => {
    db.close();
  });

  function deps(overrides: Partial<TrackerDeps> = {}): TrackerDeps {
    return { settings, members, send, logger, recentBans, ...overrides };
  }

  function seed(): void {
    members.upsert({
      guildId,
      userId,
      joinedAt: occurredAt.toISOString(),
      leftAt: null,
      username: 'bad_user',
      globalName: null,
      displayName: 'Bad User',
      avatarUrl,
      isBot: false,
      lastSeenAt: occurredAt.toISOString(),
    });
  }

  it('should record untracked ban without channel', async () => {
    const audit = auditFor({ ban: auditMatch({ reason: 'raid' }) });

    await handleBan(fakeBan(guild, 'fallback'), deps({ events, audit }));

    expect(send).not.toHaveBeenCalled();
    expect(events.list(guildId, userId, 10, 0)).toMatchObject([
      {
        type: 'ban',
        occurredAt: occurredAt.toISOString(),
        actorId: 'mod-1',
        details: { reason: 'raid' },
      },
    ]);
    expect(recentBans.get(banKey(guildId, userId))).toEqual(expect.any(Number));
  });

  it('should record ban event', async () => {
    settings.setChannel(guildId, channelId);
    seed();
    const audit = auditFor({ ban: auditMatch({ reason: 'raid' }) });

    await handleBan(fakeBan(guild, 'fallback'), deps({ events, audit }));

    expect(events.list(guildId, userId, 10, 0)).toMatchObject([
      {
        type: 'ban',
        actorId: 'mod-1',
        details: { reason: 'raid' },
      },
    ]);
  });

  it('should record unban event', async () => {
    settings.setChannel(guildId, channelId);
    seed();
    const audit = auditFor({ unban: auditMatch({ reason: 'appeal' }) });

    await handleUnban(fakeBan(guild), deps({ events, audit }));

    expect(events.list(guildId, userId, 10, 0)).toMatchObject([
      {
        type: 'unban',
        occurredAt: occurredAt.toISOString(),
        actorId: 'mod-1',
        details: { reason: 'appeal' },
      },
    ]);
  });

  it('should record untracked unban without channel', async () => {
    const audit = auditFor({ unban: auditMatch({ reason: 'appeal' }) });

    await handleUnban(fakeBan(guild, 'original ban'), deps({ events, audit }));

    expect(send).not.toHaveBeenCalled();
    expect(events.list(guildId, userId, 10, 0)).toMatchObject([
      {
        type: 'unban',
        occurredAt: occurredAt.toISOString(),
        actorId: 'mod-1',
        details: { reason: 'appeal' },
      },
    ]);
  });

  it('should log ban with moderator and reason', async () => {
    settings.setChannel(guildId, channelId);
    const audit = auditFor({ ban: auditMatch({ reason: 'raid' }) });
    const ban = fakeBan(guild, 'fallback');

    await handleBan(ban, deps({ audit }));

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(guild, channelId, expect.any(EmbedBuilder));
    const embed = send.mock.calls[0]?.[2];
    expect(embed?.data.title).toBe('Member banned');
    expect(field(embed, 'Moderator')?.value).toBe('<@mod-1> (moderator)');
    expect(field(embed, 'Reason')?.value).toBe('raid');
    expect(embed?.data.thumbnail?.url).toBe(avatarUrl);
    expect(embed?.data.timestamp).toBe(occurredAt.toISOString());
    expect(ban.user.displayAvatarURL).toHaveBeenCalledWith({ extension: 'png', size: 128 });
    expect(audit).toHaveBeenCalledWith(guild, 'ban', userId, expect.any(Number), {
      fresh: true,
    });
    expect(recentBans.get(banKey(guildId, userId))).toEqual(expect.any(Number));
  });

  it('should fall back to ban reason', async () => {
    settings.setChannel(guildId, channelId);
    const audit = auditFor({ ban: auditMatch({ reason: null }) });
    const ban = fakeBan(guild, 'fallback');

    await handleBan(ban, deps({ audit }));

    expect(field(send.mock.calls[0]?.[2], 'Reason')?.value).toBe('fallback');
  });

  it('should log unban with moderator and reason', async () => {
    settings.setChannel(guildId, channelId);
    const audit = auditFor({ unban: auditMatch({ reason: 'appeal' }) });
    recentBans.set(banKey(guildId, userId), Date.now());

    await handleUnban(fakeBan(guild), deps({ audit }));

    expect(send).toHaveBeenCalledTimes(1);
    const embed = send.mock.calls[0]?.[2];
    expect(embed?.data.title).toBe('Member unbanned');
    expect(field(embed, 'Moderator')?.value).toBe('<@mod-1> (moderator)');
    expect(field(embed, 'Reason')?.value).toBe('appeal');
    expect(audit).toHaveBeenCalledWith(guild, 'unban', userId, expect.any(Number), {
      fresh: true,
    });
    expect(recentBans.size).toBe(0);
  });

  it('should clear recent ban on unban', async () => {
    settings.setChannel(guildId, channelId);
    settings.setCategory(guildId, 'moderation', false);
    recentBans.set(banKey(guildId, userId), Date.now());
    recentBans.set(banKey('guild-2', userId), Date.now());

    await handleUnban(fakeBan(guild), deps());

    expect(recentBans.has(banKey(guildId, userId))).toBe(false);
    expect(recentBans.has(banKey('guild-2', userId))).toBe(true);
  });

  it('should skip bot ban when bot logging off', async () => {
    settings.setChannel(guildId, channelId);
    const audit = auditFor({ ban: auditMatch() });

    await handleBan(fakeBan(guild, null, true), deps({ audit }));

    expect(send).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
    expect(recentBans.size).toBe(0);
  });

  it('should skip bot unban when bot logging off', async () => {
    settings.setChannel(guildId, channelId);
    const audit = auditFor({ unban: auditMatch() });

    await handleUnban(fakeBan(guild, null, true), deps({ audit }));

    expect(send).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
    expect(recentBans.size).toBe(0);
  });

  it('should log bot ban when bot logging on', async () => {
    settings.setChannel(guildId, channelId);
    settings.setBots(guildId, true);
    const audit = auditFor({ ban: auditMatch() });

    await handleBan(fakeBan(guild, null, true), deps({ audit }));

    expect(send).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it('should skip disabled guild', async () => {
    settings.setChannel(guildId, channelId);
    settings.setEnabled(guildId, false);
    const audit = auditFor({ ban: auditMatch() });

    await handleBan(fakeBan(guild), deps({ audit }));

    expect(send).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
    expect(recentBans.size).toBe(0);
  });

  it('should mark recent ban without channel', async () => {
    await handleBan(fakeBan(guild), deps());

    expect(send).not.toHaveBeenCalled();
    expect(recentBans.get(banKey(guildId, userId))).toEqual(expect.any(Number));
  });

  it('should skip unban when moderation off', async () => {
    settings.setChannel(guildId, channelId);
    settings.setCategory(guildId, 'moderation', false);
    const audit = auditFor({ unban: auditMatch() });

    await handleUnban(fakeBan(guild), deps({ audit }));

    expect(send).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it('should log ban send failure', async () => {
    settings.setChannel(guildId, channelId);
    send.mockRejectedValue(new Error('boom'));

    await expect(handleBan(fakeBan(guild), deps())).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error), guildId, userId }),
      'Failed to send ban log',
    );
    expect(recentBans.get(banKey(guildId, userId))).toEqual(expect.any(Number));
  });

  it('should log unban send failure', async () => {
    settings.setChannel(guildId, channelId);
    send.mockRejectedValue(new Error('boom'));

    await expect(handleUnban(fakeBan(guild), deps())).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error), guildId, userId }),
      'Failed to send unban log',
    );
  });
});
