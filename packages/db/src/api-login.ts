import { sql } from 'drizzle-orm';
import pg from 'pg';
import type { Db } from './client.ts';

/**
 * Creates or updates the API's own database login. It has no rights except to act as
 * hookflow_app. So even SQL injection in the API could not switch off row-level security, which
 * it could with the owner's login.
 */
export async function createApiLogin(db: Db, password: string): Promise<void> {
  const { rowCount } = await db.execute(sql`select 1 from pg_roles where rolname = 'hookflow_api'`);
  if (!rowCount) await db.execute(sql`create role hookflow_api login noinherit`);
  await db.execute(sql`grant hookflow_app to hookflow_api with inherit false, set true`);
  const literal = sql.raw(pg.escapeLiteral(password));
  await db.execute(sql`alter role hookflow_api password ${literal}`);
}
