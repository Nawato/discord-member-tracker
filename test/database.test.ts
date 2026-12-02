import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb } from '../src/db/database.js';
import { migrate } from '../src/db/migrations.js';

const execFileAsync = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const fixture = join(root, 'test/fixtures/migrate.ts');

function migrateInChild(path: string): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(process.execPath, ['--import', 'tsx', fixture, path], { cwd: root });
}

describe('migrations', () => {
  let db: DatabaseSync;

  beforeEach(() => {
    db = openDb(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('should create schema and set version', () => {
    const latest = migrate(db);
    expect(latest).toBeGreaterThan(0);

    const version = db.prepare('PRAGMA user_version').get();
    expect(version?.user_version).toBe(latest);

    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all();
    expect(tables.map((row) => row.name)).toEqual(['guild_settings', 'member_events', 'members']);
  });

  it('should be idempotent', () => {
    const latest = migrate(db);

    expect(migrate(db)).toBe(latest);
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(latest);
  });

  it('should create lookup index', () => {
    migrate(db);

    const columns = db
      .prepare("PRAGMA index_xinfo('member_events_lookup')")
      .all()
      .filter((row) => row.name !== null);

    expect(columns.map((row) => row.name)).toEqual(['guild_id', 'user_id', 'occurred_at']);
    expect(columns.at(-1)?.desc).toBe(1);
  });

  it('should cascade event delete with member delete', () => {
    migrate(db);

    db.prepare('INSERT INTO members (guild_id, user_id) VALUES (?, ?)').run('guild-1', 'user-1');
    db.prepare(
      `INSERT INTO member_events (guild_id, user_id, type, occurred_at, details_json)
       VALUES (?, ?, ?, ?, ?)`,
    ).run('guild-1', 'user-1', 'join', '2026-01-01T00:00:00.000Z', '{}');

    db.prepare('DELETE FROM members WHERE guild_id = ? AND user_id = ?').run('guild-1', 'user-1');

    expect(db.prepare('SELECT COUNT(*) AS count FROM member_events').get()?.count).toBe(0);
  });

  it('should reject newer schema version', () => {
    const latest = migrate(db);
    db.exec(`PRAGMA user_version = ${latest + 1}`);

    expect(() => migrate(db)).toThrow(`newer than supported version ${latest}`);
  });

  it('should roll back partial schema', () => {
    db.exec('CREATE TABLE member_events (id INTEGER PRIMARY KEY)');

    expect(() => migrate(db)).toThrow();

    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(0);
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('guild_settings', 'members')",
      )
      .all();
    expect(tables).toEqual([]);
    expect(db.isTransaction).toBe(false);
  });

  it('should migrate concurrently', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'discord-member-tracker-'));
    const path = join(dir, 'tracker.sqlite');

    try {
      await Promise.all([migrateInChild(path), migrateInChild(path)]);

      const db = openDb(path);
      try {
        const version = db.prepare('PRAGMA user_version').get()?.user_version;
        const latest = migrate(db);
        expect(version).toBe(latest);
      } finally {
        db.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 10_000);
});

describe('openDb', () => {
  it('should create missing parent directory for a file database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'discord-member-tracker-'));

    try {
      const path = join(dir, 'nested', 'tracker.sqlite');
      const db = openDb(path);
      db.close();

      expect(existsSync(path)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === 'win32')('should restrict database permissions', () => {
    const dir = mkdtempSync(join(tmpdir(), 'discord-member-tracker-'));

    try {
      const path = join(dir, 'nested', 'tracker.sqlite');
      const db = openDb(path);
      db.close();

      const dirMode = statSync(dirname(path)).mode;
      const fileMode = statSync(path).mode;

      expect(dirMode & 0o077).toBe(0);
      expect(fileMode & 0o077).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === 'win32')('should restrict sidecar permissions', () => {
    const dir = mkdtempSync(join(tmpdir(), 'discord-member-tracker-'));

    try {
      const path = join(dir, 'tracker.sqlite');
      const walPath = `${path}-wal`;
      const shmPath = `${path}-shm`;

      writeFileSync(walPath, '');
      writeFileSync(shmPath, '');
      chmodSync(walPath, 0o644);
      chmodSync(shmPath, 0o644);

      const db = openDb(path);
      try {
        expect(statSync(walPath).mode & 0o077).toBe(0);
        expect(statSync(shmPath).mode & 0o077).toBe(0);
      } finally {
        db.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
