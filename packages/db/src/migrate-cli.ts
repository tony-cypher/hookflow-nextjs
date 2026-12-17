import { loadConfig } from '@hookflow/config';
import { createApiLogin } from './api-login.ts';
import { createOwnerDb } from './client.ts';
import { runMigrations } from './migrate.ts';

const config = loadConfig(['DATABASE_URL', 'API_DATABASE_PASSWORD']);
const db = createOwnerDb(config.DATABASE_URL);
try {
  await runMigrations(db);
  if (config.API_DATABASE_PASSWORD) await createApiLogin(db, config.API_DATABASE_PASSWORD);
  console.log('Database is up to date.');
} finally {
  await db.$client.end();
}
