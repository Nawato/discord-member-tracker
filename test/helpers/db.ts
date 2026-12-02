import type { DatabaseSync } from 'node:sqlite';
import { openDb } from '../../src/db/database.js';
import { migrate } from '../../src/db/migrations.js';

export function openTestDb(): DatabaseSync {
  const db = openDb(':memory:');
  migrate(db);
  return db;
}
