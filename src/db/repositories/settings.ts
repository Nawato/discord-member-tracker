import type { DatabaseSync, StatementSync } from 'node:sqlite';

export const categories = [
  'joins',
  'leaves',
  'profile',
  'roles',
  'moderation',
  'invites',
  'boosts',
] as const;

export type Category = (typeof categories)[number];

export type GuildSettings = {
  guildId: string;
  logChannelId: string | null;
  enabled: boolean;
  logBots: boolean;
  logJoins: boolean;
  logLeaves: boolean;
  logProfile: boolean;
  logRoles: boolean;
  logModeration: boolean;
  logInvites: boolean;
  logBoosts: boolean;
  retentionDays: number;
};

export type SettingsRepo = {
  get(guildId: string): GuildSettings;
  listGuildIds(): string[];
  setChannel(guildId: string, channelId: string | null): void;
  setEnabled(guildId: string, enabled: boolean): void;
  setBots(guildId: string, enabled: boolean): void;
  setCategory(guildId: string, category: Category, enabled: boolean): void;
  setRetention(guildId: string, days: number): void;
};

type SettingsRow = {
  guild_id: string;
  log_channel_id: string | null;
  enabled: number;
  log_bots: number;
  log_joins: number;
  log_leaves: number;
  log_profile: number;
  log_roles: number;
  log_moderation: number;
  log_invites: number;
  log_boosts: number;
  retention_days: number;
};

type QueryValue = string | number | null;

const categoryColumns = {
  joins: 'log_joins',
  leaves: 'log_leaves',
  profile: 'log_profile',
  roles: 'log_roles',
  moderation: 'log_moderation',
  invites: 'log_invites',
  boosts: 'log_boosts',
} as const satisfies Record<Category, keyof SettingsRow>;

function now(): string {
  return new Date().toISOString();
}

function toSettings(row: SettingsRow): GuildSettings {
  return {
    guildId: row.guild_id,
    logChannelId: row.log_channel_id,
    enabled: row.enabled !== 0,
    logBots: row.log_bots !== 0,
    logJoins: row.log_joins !== 0,
    logLeaves: row.log_leaves !== 0,
    logProfile: row.log_profile !== 0,
    logRoles: row.log_roles !== 0,
    logModeration: row.log_moderation !== 0,
    logInvites: row.log_invites !== 0,
    logBoosts: row.log_boosts !== 0,
    retentionDays: row.retention_days,
  };
}

export function createSettingsRepo(db: DatabaseSync): SettingsRepo {
  const select = db.prepare(`
    SELECT
      guild_id,
      log_channel_id,
      enabled,
      log_bots,
      log_joins,
      log_leaves,
      log_profile,
      log_roles,
      log_moderation,
      log_invites,
      log_boosts,
      retention_days
    FROM guild_settings
    WHERE guild_id = ?
  `);
  const insert = db.prepare(`
    INSERT INTO guild_settings (guild_id, created_at, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT (guild_id) DO NOTHING
  `);
  const listIds = db.prepare(`
    SELECT guild_id
    FROM guild_settings
    ORDER BY guild_id
  `);
  const updateChannel = db.prepare(
    'UPDATE guild_settings SET log_channel_id = ?, updated_at = ? WHERE guild_id = ?',
  );
  const updateEnabled = db.prepare(
    'UPDATE guild_settings SET enabled = ?, updated_at = ? WHERE guild_id = ?',
  );
  const updateBots = db.prepare(
    'UPDATE guild_settings SET log_bots = ?, updated_at = ? WHERE guild_id = ?',
  );
  const updateRetention = db.prepare(
    'UPDATE guild_settings SET retention_days = ?, updated_at = ? WHERE guild_id = ?',
  );
  // Column names come from the fixed map above, never from caller input.
  const updateCategory = Object.fromEntries(
    categories.map((category) => [
      category,
      db.prepare(
        `UPDATE guild_settings SET ${categoryColumns[category]} = ?, updated_at = ? WHERE guild_id = ?`,
      ),
    ]),
  ) as Record<Category, StatementSync>;

  function ensure(guildId: string): string {
    const timestamp = now();
    insert.run(guildId, timestamp, timestamp);
    return timestamp;
  }

  function read(guildId: string): GuildSettings {
    const row = select.get(guildId) as SettingsRow | undefined;
    if (!row) {
      throw new Error(`Missing settings for guild ${guildId}`);
    }
    return toSettings(row);
  }

  function write(guildId: string, statement: StatementSync, value: QueryValue): void {
    const timestamp = ensure(guildId);
    statement.run(value, timestamp, guildId);
  }

  return {
    get(guildId) {
      ensure(guildId);
      return read(guildId);
    },
    listGuildIds() {
      const rows = listIds.all() as { guild_id: string }[];
      return rows.map((row) => row.guild_id);
    },
    setChannel(guildId, channelId) {
      write(guildId, updateChannel, channelId);
    },
    setEnabled(guildId, enabled) {
      write(guildId, updateEnabled, enabled ? 1 : 0);
    },
    setBots(guildId, enabled) {
      write(guildId, updateBots, enabled ? 1 : 0);
    },
    setCategory(guildId, category, enabled) {
      write(guildId, updateCategory[category], enabled ? 1 : 0);
    },
    setRetention(guildId, days) {
      write(guildId, updateRetention, days);
    },
  };
}
