import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { createAppDb, createOwnerDb } from './client.ts';
import { runMigrations } from './migrate.ts';

// Needs Postgres: run `pnpm services:up` first.
const serverUrl =
  process.env.DATABASE_URL ?? 'postgres://hookflow:hookflow@localhost:5433/hookflow';

async function onServer(statement: string) {
  const client = new pg.Client({ connectionString: serverUrl });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

/** Creates a temporary, migrated database, so tests never touch development data. */
export async function createTestDatabase() {
  const name = `hookflow_test_${randomUUID().replaceAll('-', '')}`;
  await onServer(`create database ${name}`);
  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  const ownerDb = createOwnerDb(url.href);
  const appDb = createAppDb(url.href);
  const drop = async () => {
    await Promise.all([ownerDb.$client.end(), appDb.$client.end()]);
    await onServer(`drop database if exists ${name}`);
  };
  try {
    await runMigrations(ownerDb);
  } catch (error) {
    await drop();
    throw error;
  }
  return { ownerDb, appDb, drop };
}
