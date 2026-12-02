import 'dotenv/config';

import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  type Dirent,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const retentionDays = 7;
const dayMs = 24 * 60 * 60 * 1000;
const backupName = /^tracker-\d{4}-\d{2}-\d{2}\.sqlite$/;
const sidecars = ['-wal', '-shm', '-journal'] as const;

function assertSource(path: string): void {
  try {
    if (statSync(path).isFile()) {
      return;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }

  throw new Error(`Database not found: ${path}`);
}

function removeSidecars(path: string): void {
  for (const suffix of sidecars) {
    rmSync(`${path}${suffix}`, { force: true });
  }
}

function removeFile(path: string): void {
  removeSidecars(path);
  rmSync(path, { force: true });
}

function syncFile(path: string): void {
  const fd = openSync(path, 'r+');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function ensureBackupDir(path: string): void {
  // A bare filename uses the working directory; do not inspect or tighten it.
  if (path === '.') {
    return;
  }

  try {
    const info = statSync(path);
    if (!info.isDirectory()) {
      throw new Error(`Backup path is not a directory: ${path}`);
    }
    if ((info.mode & 0o077) !== 0) {
      console.warn(
        `Warning: backup directory ${path} is accessible by group or others; ` +
          'restrict it with chmod 700. Backup files remain owner-only.',
      );
    }
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }

  mkdirSync(path, { recursive: true, mode: 0o700 });
}

export async function backupDb(sourcePath: string, destPath: string): Promise<void> {
  if (resolve(sourcePath) === resolve(destPath)) {
    throw new Error('Backup path must differ from database path');
  }

  assertSource(sourcePath);

  const destDir = dirname(destPath);
  ensureBackupDir(destDir);

  const tempPath = join(destDir, `.${basename(destPath)}.${process.pid}.${randomUUID()}.tmp`);
  const previousUmask = process.umask(0o077);

  try {
    const source = new DatabaseSync(sourcePath);

    try {
      source.exec('PRAGMA busy_timeout = 5000');
      await backup(source, tempPath);

      syncFile(tempPath);
      chmodSync(tempPath, 0o600);

      // Sidecars belong to any backup being replaced, not to the new file.
      removeSidecars(destPath);
      renameSync(tempPath, destPath);
    } catch (error) {
      removeFile(tempPath);
      throw error;
    } finally {
      source.close();
    }
  } finally {
    process.umask(previousUmask);
  }
}

export function pruneBackups(dir: string, now: Date = new Date()): string[] {
  let entries: Dirent[];

  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }

  const cutoff = now.getTime() - retentionDays * dayMs;
  const removed: string[] = [];

  for (const entry of entries) {
    if (!entry.isFile() || !backupName.test(entry.name)) {
      continue;
    }

    const path = join(dir, entry.name);
    if (statSync(path).mtimeMs < cutoff) {
      rmSync(path, { force: true });
      removed.push(path);
    }
  }

  return removed;
}

async function main(): Promise<void> {
  const databasePath = process.env.DATABASE_PATH?.trim() || './data/tracker.db';
  const backupDir = process.env.BACKUP_DIR?.trim() || 'backups';
  const date = new Date().toISOString().slice(0, 10);
  const destPath = join(backupDir, `tracker-${date}.sqlite`);

  await backupDb(databasePath, destPath);
  const removed = pruneBackups(backupDir);

  console.log(`Backup written: ${destPath}`);
  if (removed.length > 0) {
    console.log(`Pruned ${removed.length} backup(s) older than ${retentionDays} days`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);

  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
