import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as authSchema from './auth-schema.ts';
import * as pipelineSchema from './schema.ts';

const schema = { ...authSchema, ...pipelineSchema };

function connect(databaseUrl: string, options?: string) {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 5_000,
    ...(options && { options }),
  });
  // Without a listener, an idle connection dropped by the server would crash the process.
  pool.on('error', (error) => console.error('Idle Postgres connection failed:', error.message));
  return drizzle({ client: pool, schema, casing: 'snake_case' });
}

export type Db = ReturnType<typeof connect>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * For anything that serves users. Row-level security applies to every query, so tenant tables
 * look empty outside withTenant().
 */
export const createAppDb = (databaseUrl: string): Db =>
  connect(databaseUrl, '-c role=hookflow_app');

/** Sees every tenant's data. For migrations, tests and trusted background jobs only. */
export const createOwnerDb = (databaseUrl: string): Db => connect(databaseUrl);

/** Runs queries as one organization. Check that the caller belongs to it first. */
export function withTenant<T>(
  db: Db,
  organizationId: string,
  run: (tx: Tx) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    // `true` limits the setting to this transaction, so it cannot leak to the next pool user.
    await tx.execute(sql`select set_config('app.organization_id', ${organizationId}, true)`);
    return run(tx);
  });
}
