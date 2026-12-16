import { inArray, outbox, sql, type Db } from '@hookflow/db';

/** One delivery handed to a worker. It is only valid while the lease is. */
export interface Job {
  deliveryId: string;
  leaseId: string;
}

export interface Limits {
  /** Most deliveries in progress at once, so a slow endpoint cannot take every worker. */
  perDestination: number;
  perOrganization: number;
  total: number;
  /** Has to be longer than a job can wait in Redis plus the longest request. */
  leaseSeconds: number;
}

export const defaultLimits: Limits = {
  perDestination: 10,
  perOrganization: 50,
  total: 200,
  leaseSeconds: 300,
};

const RELAY_LOCK = 4_601_533; // Any number, as long as nothing else uses it.

/**
 * Leases the deliveries that are due and hands them to the queue. Returns how many.
 *
 * The leases are committed first, because a worker may start before this function returns. If
 * queueing fails they are given back. If even that fails, they run out by themselves.
 */
export async function publishDue(
  db: Db,
  publish: (jobs: Job[]) => Promise<unknown>,
  limits = defaultLimits,
): Promise<number> {
  const jobs = await leaseDue(db, limits);
  if (jobs.length === 0) return 0;
  try {
    await publish(jobs);
  } catch (error) {
    const leaseIds = jobs.map((job) => job.leaseId);
    await db
      .update(outbox)
      .set({ leaseId: null, publishedAt: null })
      .where(inArray(outbox.leaseId, leaseIds));
    throw error;
  }
  return jobs.length;
}

function leaseDue(db: Db, limits: Limits): Promise<Job[]> {
  return db.transaction(async (tx) => {
    // One relay at a time, otherwise two could each fill the same limit.
    const { rows: locks } = await tx.execute<{ locked: boolean }>(
      sql`select pg_try_advisory_xact_lock(${RELAY_LOCK}) as locked`,
    );
    if (!locks[0]?.locked) return [];

    // No result arrived in time: the worker crashed or Redis lost the job.
    await tx.execute(sql`
      update outbox set lease_id = null, published_at = null
      where published_at < now() - make_interval(secs => ${limits.leaseSeconds})`);

    const { rows } = await tx.execute<{ delivery_id: string; lease_id: string }>(sql`
      with busy as (
        select organization_id, destination_id, count(*) as jobs
        from outbox where published_at is not null
        group by organization_id, destination_id
      ),
      due as (
        select o.id, d.organization_id,
          coalesce(b.jobs, 0) + row_number() over (partition by d.id order by o.available_at, o.id)
            as turn
        from destinations d
        left join busy b on b.destination_id = d.id
        cross join lateral (
          select id, available_at from outbox
          where destination_id = d.id and published_at is null and available_at <= now()
          order by available_at, id
          limit greatest(${limits.perDestination} - coalesce(b.jobs, 0), 0)
        ) o
        where d.enabled
      ),
      -- Destinations take turns, and so do organizations, instead of first come, first served.
      ranked as (
        select id, turn,
          (select coalesce(sum(jobs), 0) from busy where organization_id = due.organization_id)
            + row_number() over (partition by organization_id order by turn, id)
            as organization_turn
        from due
      ),
      picked as (
        select id from ranked
        where organization_turn <= ${limits.perOrganization}
        order by organization_turn, turn, id
        limit greatest(${limits.total} - (select coalesce(sum(jobs), 0) from busy), 0)
      )
      update outbox set lease_id = gen_random_uuid(), published_at = now()
      from picked where outbox.id = picked.id
      returning delivery_id, lease_id`);

    return rows.map((row) => ({ deliveryId: row.delivery_id, leaseId: row.lease_id }));
  });
}
