import { loadConfig } from '@hookflow/config';
import { createDb } from './client.ts';
import { runMigrations } from './migrate.ts';

const db = createDb(loadConfig().DATABASE_URL);
try {
  await runMigrations(db);
  console.log('Database is up to date.');
} finally {
  await db.$client.end();
}
