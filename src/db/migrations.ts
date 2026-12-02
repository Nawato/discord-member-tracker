import type { DatabaseSync } from 'node:sqlite';

type Migration = (db: DatabaseSync) => void;

const migrations: readonly Migration[] = [
  (db) => {
    db.exec(`
      CREATE TABLE guild_settings (
        guild_id TEXT PRIMARY KEY,
        log_channel_id TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        log_bots INTEGER NOT NULL DEFAULT 0,
        log_joins INTEGER NOT NULL DEFAULT 1,
        log_leaves INTEGER NOT NULL DEFAULT 1,
        log_profile INTEGER NOT NULL DEFAULT 1,
        log_roles INTEGER NOT NULL DEFAULT 1,
        log_moderation INTEGER NOT NULL DEFAULT 1,
        log_invites INTEGER NOT NULL DEFAULT 1,
        log_boosts INTEGER NOT NULL DEFAULT 1,
        retention_days INTEGER NOT NULL DEFAULT 90,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE members (
        guild_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        joined_at TEXT,
        left_at TEXT,
        username TEXT,
        global_name TEXT,
        display_name TEXT,
        avatar_url TEXT,
        is_bot INTEGER NOT NULL DEFAULT 0,
        last_seen_at TEXT,
        PRIMARY KEY (guild_id, user_id)
      );

      CREATE TABLE member_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        type TEXT NOT NULL,
        occurred_at TEXT NOT NULL,
        actor_id TEXT,
        details_json TEXT NOT NULL,
        FOREIGN KEY (guild_id, user_id) REFERENCES members(guild_id, user_id) ON DELETE CASCADE
      );

      CREATE INDEX member_events_lookup
        ON member_events (guild_id, user_id, occurred_at DESC);
    `);
  },
];

function readVersion(db: DatabaseSync): number {
  const row = db.prepare('PRAGMA user_version').get();
  if (!row || typeof row.user_version !== 'number') {
    throw new Error('Could not read database schema version');
  }
  return row.user_version;
}

function assertSupported(version: number, latest: number): void {
  if (version > latest) {
    throw new Error(`Database schema version ${version} is newer than supported version ${latest}`);
  }
}

export function migrate(db: DatabaseSync): number {
  const current = readVersion(db);
  const latest = migrations.length;
  assertSupported(current, latest);

  for (const [index, up] of migrations.entries()) {
    const version = index + 1;
    if (version <= current) {
      continue;
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      const locked = readVersion(db);
      assertSupported(locked, latest);

      if (locked < version) {
        up(db);
        db.exec(`PRAGMA user_version = ${version}`);
      }

      db.exec('COMMIT');
    } catch (error) {
      if (db.isTransaction) {
        db.exec('ROLLBACK');
      }
      throw error;
    }
  }

  return latest;
}
