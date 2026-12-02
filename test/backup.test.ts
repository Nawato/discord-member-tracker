import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDb } from '../src/db/database.js';
import { migrate } from '../src/db/migrations.js';
import { createMembersRepo } from '../src/db/repositories/members.js';
import { backupDb, pruneBackups } from '../src/scripts/backup.js';

const dayMs = 24 * 60 * 60 * 1000;
const now = new Date('2026-03-01T00:00:00.000Z');
const backupFile = 'tracker-2026-03-01.sqlite';

function addMember(db: DatabaseSync, userId: string): void {
  createMembersRepo(db).upsert({
    guildId: 'guild-1',
    userId,
    joinedAt: '2026-01-01T00:00:00.000Z',
    leftAt: null,
    username: userId,
    globalName: null,
    displayName: null,
    avatarUrl: null,
    isBot: false,
    lastSeenAt: '2026-01-01T00:00:00.000Z',
  });
}

describe('backup', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'discord-member-tracker-backup-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('should copy database rows while the source is open', async () => {
    const source = join(dir, 'tracker.db');
    const dest = join(dir, 'backups', backupFile);
    const db = openDb(source);

    try {
      migrate(db);
      addMember(db, 'user-1');

      await backupDb(source, dest);
    } finally {
      db.close();
    }

    const copy = openDb(dest);
    try {
      expect(createMembersRepo(copy).get('guild-1', 'user-1')).toMatchObject({
        username: 'user-1',
        joinedAt: '2026-01-01T00:00:00.000Z',
      });
    } finally {
      copy.close();
    }
  });

  it('should reject missing source', async () => {
    await expect(backupDb(join(dir, 'missing.db'), join(dir, 'backup.sqlite'))).rejects.toThrow(
      'Database not found',
    );
  });

  it('should reject the same source and destination', async () => {
    const source = join(dir, 'tracker.db');

    await expect(backupDb(source, source)).rejects.toThrow(
      'Backup path must differ from database path',
    );
    await expect(backupDb(source, join(dir, '.', 'tracker.db'))).rejects.toThrow(
      'Backup path must differ from database path',
    );
  });

  it.skipIf(process.platform === 'win32')('should restrict directory and file modes', async () => {
    const source = join(dir, 'tracker.db');
    const dest = join(dir, 'backups', backupFile);
    const db = openDb(source);

    try {
      migrate(db);
      addMember(db, 'user-1');

      await backupDb(source, dest);
    } finally {
      db.close();
    }

    expect(statSync(dirname(dest)).mode & 0o777).toBe(0o700);
    expect(statSync(dest).mode & 0o777).toBe(0o600);
  });

  it.skipIf(process.platform === 'win32')('should restore the process umask', async () => {
    const source = join(dir, 'tracker.db');
    const dest = join(dir, 'backups', backupFile);
    const db = openDb(source);
    const original = process.umask();
    process.umask(0o022);
    const umask = vi.spyOn(process, 'umask');

    try {
      migrate(db);
      addMember(db, 'user-1');

      await backupDb(source, dest);

      expect(umask).toHaveBeenCalledWith(0o077);
      expect(process.umask()).toBe(0o022);
    } finally {
      db.close();
      umask.mockRestore();
      process.umask(original);
    }
  });

  it.skipIf(process.platform === 'win32')(
    'should warn about an existing permissive backup directory',
    async () => {
      const source = join(dir, 'tracker.db');
      const backupDir = join(dir, 'backups');
      const dest = join(backupDir, backupFile);
      const db = openDb(source);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      mkdirSync(backupDir, { recursive: true });
      chmodSync(backupDir, 0o755);

      try {
        migrate(db);

        await backupDb(source, dest);

        expect(statSync(backupDir).mode & 0o777).toBe(0o755);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining(backupDir));
      } finally {
        db.close();
        warn.mockRestore();
      }
    },
  );

  it.skipIf(process.platform === 'win32')(
    'should not warn for an owner-only directory',
    async () => {
      const source = join(dir, 'tracker.db');
      const backupDir = join(dir, 'backups');
      const dest = join(backupDir, backupFile);
      const db = openDb(source);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      mkdirSync(backupDir, { recursive: true });
      chmodSync(backupDir, 0o700);

      try {
        migrate(db);

        await backupDb(source, dest);

        expect(warn).not.toHaveBeenCalled();
      } finally {
        db.close();
        warn.mockRestore();
      }
    },
  );

  it('should overwrite an existing backup and clear stale sidecars', async () => {
    const source = join(dir, 'tracker.db');
    const dest = join(dir, 'backups', backupFile);
    const db = openDb(source);

    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, 'stale backup');
    writeFileSync(`${dest}-wal`, 'stale wal');
    writeFileSync(`${dest}-shm`, 'stale shm');

    try {
      migrate(db);
      addMember(db, 'user-1');

      await backupDb(source, dest);
    } finally {
      db.close();
    }

    expect(existsSync(`${dest}-wal`)).toBe(false);
    expect(existsSync(`${dest}-shm`)).toBe(false);

    const copy = openDb(dest);
    try {
      expect(createMembersRepo(copy).get('guild-1', 'user-1')).toBeDefined();
    } finally {
      copy.close();
    }
  });

  it('should remove the temp file when the destination cannot be replaced', async () => {
    const source = join(dir, 'tracker.db');
    const dest = join(dir, 'backups', backupFile);
    const db = openDb(source);

    mkdirSync(dest, { recursive: true });

    try {
      migrate(db);
      addMember(db, 'user-1');

      await expect(backupDb(source, dest)).rejects.toThrow();
    } finally {
      db.close();
    }

    expect(statSync(dest).isDirectory()).toBe(true);
    expect(readdirSync(dirname(dest)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('should restore from a written backup', async () => {
    const source = join(dir, 'tracker.db');
    const dest = join(dir, 'backups', backupFile);
    const db = openDb(source);

    try {
      migrate(db);
      addMember(db, 'user-1');

      await backupDb(source, dest);

      addMember(db, 'user-2');
    } finally {
      db.close();
    }

    rmSync(`${source}-wal`, { force: true });
    rmSync(`${source}-shm`, { force: true });
    copyFileSync(dest, source);

    const restored = openDb(source);
    try {
      const members = createMembersRepo(restored);

      expect(members.get('guild-1', 'user-1')).toBeDefined();
      expect(members.get('guild-1', 'user-2')).toBeUndefined();
    } finally {
      restored.close();
    }
  });

  it('should keep an existing destination when the source is missing', async () => {
    const dest = join(dir, 'backups', backupFile);

    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, 'existing backup');

    await expect(backupDb(join(dir, 'missing.db'), dest)).rejects.toThrow('Database not found');

    expect(readFileSync(dest, 'utf8')).toBe('existing backup');
  });
});

describe('pruneBackups', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'discord-member-tracker-backup-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function addBackup(name: string, ageDays: number): string {
    const path = join(dir, name);
    const time = new Date(now.getTime() - ageDays * dayMs);

    writeFileSync(path, '');
    utimesSync(path, time, time);
    return path;
  }

  it('should remove backups older than retention', () => {
    const old = addBackup('tracker-2026-02-20.sqlite', 9);
    const recent = addBackup('tracker-2026-02-28.sqlite', 1);
    const unrelated = addBackup('manual-2026-02-20.sqlite', 9);

    expect(pruneBackups(dir, now)).toEqual([old]);
    expect(existsSync(old)).toBe(false);
    expect(existsSync(recent)).toBe(true);
    expect(existsSync(unrelated)).toBe(true);
  });

  it('should keep backups at the boundary', () => {
    const boundary = addBackup('tracker-2026-02-22.sqlite', 7);

    expect(pruneBackups(dir, now)).toEqual([]);
    expect(existsSync(boundary)).toBe(true);
  });

  it('should ignore a missing directory', () => {
    expect(pruneBackups(join(dir, 'missing'), now)).toEqual([]);
  });
});
