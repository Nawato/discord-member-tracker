import { openDb } from '../../src/db/database.js';
import { migrate } from '../../src/db/migrations.js';

const path = process.argv[2];

if (!path) {
  throw new Error('Usage: migrate.ts <database-path>');
}

const db = openDb(path);

try {
  migrate(db);
} finally {
  db.close();
}
