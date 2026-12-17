import type { SecretBox } from '@hookflow/config/secret-box';
import {
  and,
  deliveries,
  deliveryAttempts,
  destinations,
  eq,
  events,
  outbox,
  sql,
  type Db,
} from '@hookflow/db';
import { retryDelay } from './backoff.ts';
import type { Job } from './relay.ts';
import type { Result, Send } from './send.ts';

export type Outcome = 'delivered' | 'retrying' | 'dead' | 'skipped';

export interface DeliverContext {
  db: Db;
  secretBox: SecretBox;
  send: Send;
}

/** Makes one attempt at a delivery and records the result. */
export async function deliver(context: DeliverContext, job: Job): Promise<Outcome> {
  const claim = await claimAttempt(context, job);
  if (claim === 'dead' || claim === 'skipped') return claim;

  const result = await context.send(claim);
  return recordResult(context.db, job, claim, result);
}

type Claim = Exclude<Awaited<ReturnType<typeof claimAttempt>>, string>;

const holdsLease = ({ deliveryId, leaseId }: Job) =>
  and(eq(outbox.deliveryId, deliveryId), eq(outbox.leaseId, leaseId));

/** Counts the attempt before making it, so a crash halfway cannot lead to endless attempts. */
function claimAttempt({ db, secretBox }: DeliverContext, job: Job) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        organizationId: deliveries.organizationId,
        status: deliveries.status,
        attemptCount: deliveries.attemptCount,
        lastChange: deliveries.updatedAt,
        maxAttempts: destinations.maxAttempts,
        url: destinations.url,
        signingSecret: destinations.signingSecret,
        previousSecret: sql<
          string | null
        >`case when ${destinations.previousSecretExpiresAt} > now() then ${destinations.previousSigningSecret} end`,
        timeoutMs: destinations.timeoutMs,
        eventId: events.id,
        headers: events.headers,
        body: events.body,
      })
      .from(outbox)
      .innerJoin(deliveries, eq(deliveries.id, outbox.deliveryId))
      .innerJoin(destinations, eq(destinations.id, deliveries.destinationId))
      .innerJoin(events, eq(events.id, deliveries.eventId))
      .where(holdsLease(job))
      .for('update', { of: outbox });
    if (!row) return 'skipped'; // Someone else has the delivery, or it is finished.

    const { organizationId, status, attemptCount, lastChange, maxAttempts } = row;
    // Before counting the attempt: a wrong key is HookFlow's fault and must not use up retries.
    const signingSecrets = [row.signingSecret, row.previousSecret]
      .filter((secret) => secret !== null)
      .map((secret) => secretBox.decrypt(secret, organizationId));
    const body = secretBox.decryptBytes(row.body, organizationId);
    if (status === 'delivering') {
      await tx
        .insert(deliveryAttempts)
        .values({
          organizationId,
          deliveryId: job.deliveryId,
          attemptNumber: attemptCount,
          error: 'HookFlow stopped before the result was known',
          durationMs: 0,
          startedAt: lastChange,
        })
        .onConflictDoNothing();
    }

    const isOver = attemptCount >= maxAttempts;
    const attempt = attemptCount + 1;
    await tx
      .update(deliveries)
      .set(
        isOver
          ? { status: 'dead', nextAttemptAt: null }
          : { status: 'delivering', attemptCount: attempt, nextAttemptAt: null },
      )
      .where(eq(deliveries.id, job.deliveryId));
    if (isOver) {
      await tx.delete(outbox).where(holdsLease(job));
      return 'dead';
    }
    return { ...row, signingSecrets, body, attempt };
  });
}

function recordResult(db: Db, job: Job, claim: Claim, result: Result): Promise<Outcome> {
  const { delivered, ...details } = result;
  const { organizationId, attempt, maxAttempts } = claim;
  return db.transaction(async (tx) => {
    const [held] = await tx
      .select({ attemptCount: deliveries.attemptCount })
      .from(outbox)
      .innerJoin(deliveries, eq(deliveries.id, outbox.deliveryId))
      .where(holdsLease(job))
      .for('update', { of: outbox });

    await tx
      .insert(deliveryAttempts)
      .values({ organizationId, deliveryId: job.deliveryId, attemptNumber: attempt, ...details })
      .onConflictDoNothing();
    // The lease ran out and another worker took over, so that worker decides what happens next.
    if (held?.attemptCount !== attempt) return 'skipped';

    const isThisDelivery = eq(deliveries.id, job.deliveryId);
    if (delivered || attempt >= maxAttempts) {
      const status = delivered ? 'delivered' : 'dead';
      await tx.update(deliveries).set({ status }).where(isThisDelivery);
      await tx.delete(outbox).where(holdsLease(job));
      return status;
    }
    const nextAttemptAt = new Date(Date.now() + retryDelay(attempt));
    await tx.update(deliveries).set({ status: 'retrying', nextAttemptAt }).where(isThisDelivery);
    await tx
      .update(outbox)
      .set({ availableAt: nextAttemptAt, leaseId: null, publishedAt: null })
      .where(holdsLease(job));
    return 'retrying';
  });
}
