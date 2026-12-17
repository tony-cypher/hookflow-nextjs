import { randomUUID } from 'node:crypto';
import { createSecretBox, generateSigningSecret } from '@hookflow/config/secret-box';
import {
  asc,
  deliveries,
  deliveryAttempts,
  destinations,
  eq,
  events,
  organizations,
  outbox,
  projects,
  sources,
  sql,
  type Db,
} from '@hookflow/db';
import { createTestDatabase } from '@hookflow/db/testing';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { cleanUp } from '../src/clean-up.ts';
import { deliver } from '../src/deliver.ts';
import { createPublisher, createWorker } from '../src/queue.ts';
import { defaultLimits, publishDue, type Job, type Limits } from '../src/relay.ts';
import { createSender, type Result, type Send } from '../src/send.ts';
import { startReceiver } from './support.ts';

// Needs Postgres and Redis: run `pnpm services:up` first.
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
const secretBox = createSecretBox(Buffer.alloc(32, 7));

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Db;

beforeAll(async () => {
  database = await createTestDatabase();
  db = database.ownerDb;
});
afterAll(() => database?.drop());
beforeEach(() => db.delete(organizations));

const first = <T>([row]: T[]): T => {
  if (!row) throw new Error('Expected a row');
  return row;
};

async function createOrganization() {
  const organizationId = first(
    await db.insert(organizations).values({ name: 'Acme', slug: randomUUID() }).returning(),
  ).id;
  const projectId = first(
    await db.insert(projects).values({ organizationId, name: 'Shop', slug: 'shop' }).returning(),
  ).id;
  return { organizationId, projectId };
}

type Organization = Awaited<ReturnType<typeof createOrganization>>;

/** A destination with `count` events waiting to be delivered to it. */
async function queueEvents(
  count = 1,
  options: Partial<typeof destinations.$inferInsert> = {},
  organization?: Organization,
) {
  const { organizationId, projectId } = organization ?? (await createOrganization());
  const ingestToken = randomUUID();
  const source = first(
    await db
      .insert(sources)
      .values({ organizationId, projectId, name: 'S', provider: 'stripe', ingestToken })
      .returning(),
  );
  const destination = first(
    await db
      .insert(destinations)
      .values({
        organizationId,
        sourceId: source.id,
        name: 'App',
        url: 'https://app.example.com',
        signingSecret: secretBox.encrypt(generateSigningSecret(), organizationId),
        ...options,
      })
      .returning(),
  );
  const ids = Array.from({ length: count }, () => ({
    organizationId,
    sourceId: source.id,
    idempotencyKey: randomUUID(),
    headers: {},
    body: secretBox.encryptBytes(Buffer.from('{"n": 1}'), organizationId),
  }));
  const saved = await db.insert(events).values(ids).returning();
  const created = await db
    .insert(deliveries)
    .values(saved.map(({ id }) => ({ organizationId, eventId: id, destinationId: destination.id })))
    .returning();
  await db.insert(outbox).values(
    created.map(({ id }) => ({
      organizationId,
      deliveryId: id,
      destinationId: destination.id,
    })),
  );
  return { organizationId, destinationId: destination.id, deliveryId: first(created).id };
}

/** Runs the scheduler once and returns what it handed out. */
async function lease(limits: Partial<Limits> = {}): Promise<Job[]> {
  const jobs: Job[] = [];
  await publishDue(db, (batch) => Promise.resolve(jobs.push(...batch)), {
    ...defaultLimits,
    ...limits,
  });
  return jobs;
}

const answer = (statusCode: number | null): Result => ({
  delivered: statusCode === 200,
  statusCode,
  error: statusCode === null ? 'Connection refused' : null,
  responseBody: null,
  startedAt: new Date(),
  durationMs: 5,
});
const respondWith = (statusCode: number | null): Send =>
  vi.fn<Send>(() => Promise.resolve(answer(statusCode)));
const run = (job: Job, send: Send) => deliver({ db, secretBox, send }, job);

const makeDue = () => db.update(outbox).set({ availableAt: sql`now()` });
const expireLeases = () => db.update(outbox).set({ publishedAt: sql`now() - interval '1 hour'` });

async function stateOf(deliveryId: string) {
  const delivery = first(await db.select().from(deliveries).where(eq(deliveries.id, deliveryId)));
  const attempts = await db
    .select()
    .from(deliveryAttempts)
    .where(eq(deliveryAttempts.deliveryId, deliveryId))
    .orderBy(asc(deliveryAttempts.attemptNumber));
  const waiting = await db.select().from(outbox).where(eq(outbox.deliveryId, deliveryId));
  return { ...delivery, attempts, waiting };
}

test('a successful delivery is finished after one attempt', async () => {
  const { deliveryId } = await queueEvents();
  const job = first(await lease());
  expect(await lease()).toEqual([]); // Handed out once.
  expect(await run(job, respondWith(200))).toBe('delivered');
  expect(await stateOf(deliveryId)).toMatchObject({
    status: 'delivered',
    attemptCount: 1,
    attempts: [{ attemptNumber: 1, statusCode: 200 }],
    waiting: [],
  });
  expect(await run(job, respondWith(200))).toBe('skipped'); // Redis may hand out a job twice.
});

test('a failed delivery waits, retries, and ends as dead after the last attempt', async () => {
  const { deliveryId } = await queueEvents(1, { maxAttempts: 2 });
  expect(await run(first(await lease()), respondWith(500))).toBe('retrying');
  const retrying = await stateOf(deliveryId);
  expect(retrying).toMatchObject({ status: 'retrying', waiting: [{ leaseId: null }] });
  const wait = Number(retrying.nextAttemptAt) - Date.now();
  expect(wait).toBeGreaterThan(20_000);
  expect(wait).toBeLessThan(37_000);
  expect(await lease()).toEqual([]); // Not due yet.

  await makeDue();
  expect(await run(first(await lease()), respondWith(null))).toBe('dead');
  expect(await stateOf(deliveryId)).toMatchObject({
    status: 'dead',
    nextAttemptAt: null,
    attempts: [{ statusCode: 500 }, { statusCode: null, error: 'Connection refused' }],
    waiting: [],
  });
});

test('after a crash the delivery is sent again, and the lost attempt counts', async () => {
  const { deliveryId } = await queueEvents(1, { maxAttempts: 2 });
  // The worker dies while the request is under way.
  await run(first(await lease()), () => Promise.reject(new Error('crash'))).catch(() => {});
  expect(await lease()).toEqual([]);
  await expireLeases();
  expect(await run(first(await lease()), respondWith(200))).toBe('delivered');
  expect(await stateOf(deliveryId)).toMatchObject({
    attempts: [
      { attemptNumber: 1, error: 'HookFlow stopped before the result was known' },
      { attemptNumber: 2, statusCode: 200 },
    ],
  });
});

test('a delivery that crashes the worker every time is not repeated forever', async () => {
  const { deliveryId } = await queueEvents(1, { maxAttempts: 1 });
  await run(first(await lease()), () => Promise.reject(new Error('crash'))).catch(() => {});
  await expireLeases();
  const send = respondWith(200);
  expect(await run(first(await lease()), send)).toBe('dead');
  expect(send).not.toHaveBeenCalled();
  expect(await stateOf(deliveryId)).toMatchObject({ status: 'dead', waiting: [] });
});

test('a worker that lost its lease cannot overwrite the newer result', async () => {
  const { deliveryId } = await queueEvents();
  const slow = run(first(await lease()), async () => {
    await expireLeases();
    expect(await run(first(await lease()), respondWith(200))).toBe('delivered');
    return answer(500);
  });
  expect(await slow).toBe('skipped');
  expect(await stateOf(deliveryId)).toMatchObject({ status: 'delivered', attemptCount: 2 });
});

test('a wrong encryption key does not use up attempts', async () => {
  const { deliveryId } = await queueEvents();
  const job = first(await lease());
  const wrongBox = createSecretBox(Buffer.alloc(32, 8));
  const send = respondWith(200);
  await expect(deliver({ db, secretBox: wrongBox, send }, job)).rejects.toThrow();
  expect(await stateOf(deliveryId)).toMatchObject({ status: 'pending', attemptCount: 0 });
});

test('when Redis is down, deliveries stay due', async () => {
  await queueEvents(3);
  await expect(publishDue(db, () => Promise.reject(new Error('Redis down')))).rejects.toThrow(
    'Redis down',
  );
  expect(await lease()).toHaveLength(3);
});

test('a worker can start before the scheduler has finished', async () => {
  await queueEvents();
  let outcome: string | undefined;
  await publishDue(db, async ([job]) => {
    outcome = job && (await run(job, respondWith(200)));
  });
  expect(outcome).toBe('delivered');
});

test('schedulers running at the same time never hand out a delivery twice', async () => {
  await queueEvents(30);
  const jobs = (
    await Promise.all(Array.from({ length: 8 }, () => lease({ perDestination: 30 })))
  ).flat();
  expect(jobs).toHaveLength(30);
  expect(new Set(jobs.map((job) => job.deliveryId)).size).toBe(30);
});

test('a busy destination cannot take all the workers', async () => {
  const limits = { perDestination: 5, perOrganization: 8, total: 12 };
  const busy = await createOrganization();
  for (let i = 0; i < 3; i++) await queueEvents(20, {}, busy);
  const small = await queueEvents(2);

  const jobs = await lease(limits);
  const counts = await db
    .select({ destinationId: outbox.destinationId, organizationId: outbox.organizationId })
    .from(outbox)
    .where(sql`${outbox.leaseId} is not null`);
  expect(jobs.map((job) => job.deliveryId)).toContain(small.deliveryId);
  expect(counts.filter((row) => row.organizationId === small.organizationId)).toHaveLength(2);
  expect(counts.filter((row) => row.organizationId === busy.organizationId)).toHaveLength(8);
  for (const { destinationId } of counts) {
    expect(counts.filter((row) => row.destinationId === destinationId).length).toBeLessThanOrEqual(
      5,
    );
  }
  expect(await lease(limits)).toEqual([]); // The busy ones have reached their limits.
});

test('a paused destination keeps its deliveries until it is resumed', async () => {
  const { destinationId } = await queueEvents(2, { enabled: false });
  expect(await lease()).toEqual([]);
  await db.update(destinations).set({ enabled: true }).where(eq(destinations.id, destinationId));
  expect(await lease()).toHaveLength(2);
});

test('signs with the old secret too until it expires', async () => {
  const { destinationId, organizationId } = await queueEvents(2);
  const usedSecrets = async (works: boolean) => {
    const interval = sql.raw(`now() ${works ? '+' : '-'} interval '1 minute'`);
    await db.update(destinations).set({
      previousSigningSecret: secretBox.encrypt('whsec_old', organizationId),
      previousSecretExpiresAt: sql`${interval}`,
    });
    let secrets: string[] = [];
    await run(first(await lease({ perDestination: 1 })), (webhook) => {
      secrets = webhook.signingSecrets;
      return Promise.resolve(answer(200));
    });
    return secrets;
  };
  expect(await usedSecrets(true)).toEqual([expect.stringMatching(/^whsec_.{44}$/), 'whsec_old']);
  expect(await usedSecrets(false)).toHaveLength(1);
  await cleanUp(db, 30);
  expect(
    await db.select().from(destinations).where(eq(destinations.id, destinationId)),
  ).toMatchObject([{ previousSigningSecret: null, previousSecretExpiresAt: null }]);
});

test('deletes events after the retention period, with everything that belongs to them', async () => {
  const { deliveryId } = await queueEvents(5);
  await run(first(await lease({ perDestination: 1 })), respondWith(500));
  const [old] = await db.select().from(deliveries).where(eq(deliveries.id, deliveryId));
  // The age is part of the ID.
  const { rowCount } = await db.execute(sql`
    insert into events (id, organization_id, source_id, idempotency_key, headers, body)
    select uuidv7('-31 days'::interval), organization_id, source_id, gen_random_uuid(), '{}', ''
    from events, generate_series(1, 5)`);
  expect(rowCount).toBe(25);
  await db.execute(sql`
    insert into deliveries (organization_id, event_id, destination_id, status)
    select organization_id, id, ${old?.destinationId}, 'dead' from events
    where id < uuidv7('-30 days'::interval)`);

  expect(await cleanUp(db, 30, 10)).toBe(25); // In batches of ten.
  expect(await db.$count(events)).toBe(5);
  expect(await db.$count(deliveries)).toBe(5);
  expect(await db.$count(deliveryAttempts)).toBe(1);
  expect(await cleanUp(db, 30)).toBe(0);
});

test('delivers through Redis and HTTP, including a retry', async () => {
  let failures = 1;
  const { url, received } = await startReceiver((response) =>
    response.writeHead(failures-- > 0 ? 500 : 200).end(),
  );
  const { deliveryId } = await queueEvents(1, { url });
  const queueName = `test-${randomUUID()}`;
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
  const { queue, publish } = createPublisher(connection, queueName);
  const sender = createSender({ allowPrivate: true });
  const worker = createWorker(connection, (job) => run(job, sender.send), { queueName });
  try {
    await publishDue(db, publish);
    await vi.waitFor(
      async () => expect(await stateOf(deliveryId)).toMatchObject({ status: 'retrying' }),
      { timeout: 10_000 },
    );
    await makeDue();
    await publishDue(db, publish);
    await vi.waitFor(
      async () =>
        expect(await stateOf(deliveryId)).toMatchObject({ status: 'delivered', attemptCount: 2 }),
      { timeout: 10_000 },
    );
    const [one, two] = received.map(({ headers }) => headers['webhook-id']);
    expect(one).toBe(two);
    expect(received[0]?.body.toString()).toBe('{"n": 1}');
  } finally {
    await worker.close();
    await queue.obliterate({ force: true });
    await queue.close();
    await sender.close();
    connection.disconnect();
  }
}, 30_000);
