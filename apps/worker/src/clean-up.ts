import { sql, type Db } from '@hookflow/db';

const AUDIT_LOG_DAYS = 365;

/** Deletes what is no longer needed. Safe to run at any time, also in several workers at once. */
export async function cleanUp(db: Db, eventDays: number, batchSize = 1000): Promise<number> {
  await db.execute(sql`delete from sessions where expires_at < now()`);
  await db.execute(sql`delete from verifications where expires_at < now()`);
  for (const table of [sql`sources`, sql`destinations`]) {
    await db.execute(sql`
      update ${table} set previous_signing_secret = null, previous_secret_expires_at = null
      where previous_secret_expires_at < now()`);
  }
  await deleteOlderThan(db, sql`audit_logs`, AUDIT_LOG_DAYS, batchSize);
  return deleteOlderThan(db, sql`events`, eventDays, batchSize); // Takes their deliveries along.
}

/**
 * Works in batches, so it never locks many rows for long. Version 7 UUIDs start with the time, so
 * the primary key finds old rows without another index.
 */
async function deleteOlderThan(
  db: Db,
  table: ReturnType<typeof sql>,
  days: number,
  batchSize: number,
): Promise<number> {
  let total = 0;
  for (;;) {
    const { rowCount } = await db.execute(sql`
      delete from ${table} where id in (
        select id from ${table} where id < uuidv7(make_interval(days => ${-days}))
        order by id limit ${batchSize} for update skip locked
      )`);
    total += rowCount ?? 0;
    if (!rowCount || rowCount < batchSize) return total;
  }
}
