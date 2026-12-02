import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const memoryPath = ':memory:';
const sidecars = ['-wal', '-shm', '-journal'] as const;

function chmodIfExists(path: string, mode: number): void {
  try {
    chmodSync(path, mode);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }
}

export function openDb(path: string): DatabaseSync {
  if (path !== memoryPath) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  }

  const db = new DatabaseSync(path);

  try {
    if (path !== memoryPath) {
      chmodSync(path, 0o600);
    }

    db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      PRAGMA synchronous = NORMAL;
      PRAGMA journal_mode = WAL;
    `);

    if (path !== memoryPath) {
      // Sidecars inherit the main DB file's mode; chmod covers any present at open.
      for (const suffix of sidecars) {
        chmodIfExists(`${path}${suffix}`, 0o600);
      }
    }
  } catch (error) {
    try {
      db.close();
    } catch {
      // Best-effort close; the setup error takes precedence.
    }
    throw error;
  }

  return db;
}
