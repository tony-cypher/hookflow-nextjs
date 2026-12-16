import { loadConfig } from '@hookflow/config';
import { createOwnerDb } from './client.ts';
import { runMigrations } from './migrate.ts';

const db = createOwnerDb(loadConfig(['DATABASE_URL']).DATABASE_URL);
try {
  await runMigrations(db);
  console.log('Database is up to date.');
} finally {
  await db.$client.end();
}
