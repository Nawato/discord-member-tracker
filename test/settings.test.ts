import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type Category,
  categories,
  createSettingsRepo,
  type GuildSettings,
  type SettingsRepo,
} from '../src/db/repositories/settings.js';
import { openTestDb } from './helpers/db.js';

const guildId = 'guild-1';

const categoryFields = {
  joins: 'logJoins',
  leaves: 'logLeaves',
  profile: 'logProfile',
  roles: 'logRoles',
  moderation: 'logModeration',
  invites: 'logInvites',
  boosts: 'logBoosts',
} as const satisfies Record<Category, keyof GuildSettings>;

const defaults: GuildSettings = {
  guildId,
  logChannelId: null,
  enabled: true,
  logBots: false,
  logJoins: true,
  logLeaves: true,
  logProfile: true,
  logRoles: true,
  logModeration: true,
  logInvites: true,
  logBoosts: true,
  retentionDays: 90,
};

function readUpdatedAt(db: DatabaseSync, id: string): string | undefined {
  const value = db
    .prepare('SELECT updated_at FROM guild_settings WHERE guild_id = ?')
    .get(id)?.updated_at;
  return typeof value === 'string' ? value : undefined;
}

describe('settings', () => {
  let db: DatabaseSync;
  let repo: SettingsRepo;

  beforeEach(() => {
    db = openTestDb();
    repo = createSettingsRepo(db);
  });

  afterEach(() => {
    vi.useRealTimers();
    db.close();
  });

  it('should create defaults', () => {
    expect(repo.get(guildId)).toEqual(defaults);

    const row = db.prepare('SELECT COUNT(*) AS count FROM guild_settings').get();
    expect(row?.count).toBe(1);
  });

  it('should list guild ids', () => {
    expect(repo.listGuildIds()).toEqual([]);

    repo.get('guild-b');
    repo.setChannel('guild-a', 'channel-1');

    expect(repo.listGuildIds()).toEqual(['guild-a', 'guild-b']);
  });

  it('should set and clear channel', () => {
    repo.setChannel(guildId, 'channel-1');
    expect(repo.get(guildId).logChannelId).toBe('channel-1');

    repo.setChannel(guildId, null);
    expect(repo.get(guildId).logChannelId).toBeNull();
  });

  it('should toggle enabled', () => {
    repo.setEnabled(guildId, false);
    expect(repo.get(guildId).enabled).toBe(false);

    repo.setEnabled(guildId, true);
    expect(repo.get(guildId).enabled).toBe(true);
  });

  it('should toggle bots', () => {
    repo.setBots(guildId, true);
    expect(repo.get(guildId).logBots).toBe(true);

    repo.setBots(guildId, false);
    expect(repo.get(guildId).logBots).toBe(false);
  });

  it('should toggle every category', () => {
    for (const category of categories) {
      repo.setCategory(guildId, category, false);
      expect(repo.get(guildId)[categoryFields[category]]).toBe(false);
    }

    for (const category of categories) {
      repo.setCategory(guildId, category, true);
      expect(repo.get(guildId)[categoryFields[category]]).toBe(true);
    }
  });

  it('should set retention', () => {
    repo.setRetention(guildId, 30);
    expect(repo.get(guildId).retentionDays).toBe(30);
  });

  it('should persist across repositories', () => {
    repo.setChannel(guildId, 'channel-1');
    repo.setEnabled(guildId, false);
    repo.setRetention(guildId, 7);

    const reopened = createSettingsRepo(db);
    expect(reopened.get(guildId)).toEqual({
      ...defaults,
      logChannelId: 'channel-1',
      enabled: false,
      retentionDays: 7,
    });
  });

  it('should update updated_at', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

    repo.get(guildId);
    const before = readUpdatedAt(db, guildId);
    expect(before).toBe('2026-01-01T00:00:00.000Z');

    vi.setSystemTime(new Date('2026-01-01T00:00:01.000Z'));
    repo.setEnabled(guildId, false);

    expect(readUpdatedAt(db, guildId)).toBe('2026-01-01T00:00:01.000Z');
    expect(readUpdatedAt(db, guildId)).not.toBe(before);
  });
});
