import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, expect, test } from 'vitest';
import * as t from '../src/index.ts';

// Needs Postgres: run `pnpm services:up` first. Uses a temporary database, never your dev data.
const serverUrl =
  process.env.DATABASE_URL ?? 'postgres://hookflow:hookflow@localhost:5433/hookflow';
const testDatabase = `hookflow_test_${randomUUID().replaceAll('-', '')}`;

let db: t.Db;

async function onServer(statement: string) {
  const client = new pg.Client({ connectionString: serverUrl });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

beforeAll(async () => {
  await onServer(`create database ${testDatabase}`);
  const url = new URL(serverUrl);
  url.pathname = `/${testDatabase}`;
  db = t.createDb(url.href);
  await t.runMigrations(db);
});

afterAll(async () => {
  await db?.$client.end();
  await onServer(`drop database if exists ${testDatabase}`);
});

/** Drizzle wraps Postgres errors, so the constraint name is on the cause. */
const violates = (constraint: string) => ({ cause: { constraint } });

async function insertOne<T>(query: Promise<T[]>): Promise<T> {
  const [row] = await query;
  if (!row) throw new Error('Insert returned no row');
  return row;
}

async function createTenant() {
  const slug = randomUUID();
  const org = await insertOne(
    db.insert(t.organizations).values({ name: 'Acme', slug }).returning(),
  );
  const organizationId = org.id;
  const project = await insertOne(
    db.insert(t.projects).values({ organizationId, name: 'Shop', slug: 'shop' }).returning(),
  );
  const source = await insertOne(
    db
      .insert(t.sources)
      .values({
        organizationId,
        projectId: project.id,
        name: 'Paystack',
        provider: 'paystack',
        ingestToken: randomUUID(),
      })
      .returning(),
  );
  const destination = await insertOne(
    db
      .insert(t.destinations)
      .values({ organizationId, sourceId: source.id, name: 'App', url: 'https://example.com' })
      .returning(),
  );
  return { organizationId, source, destination };
}

type Tenant = Awaited<ReturnType<typeof createTenant>>;

const newEvent = ({ organizationId, source }: Tenant, body = Buffer.from('{}')) => ({
  organizationId,
  sourceId: source.id,
  idempotencyKey: randomUUID(),
  headers: { 'content-type': 'application/json' },
  body,
});

test('running migrations again changes nothing', async () => {
  await expect(t.runMigrations(db)).resolves.toBeUndefined();
});

test('keeps the exact bytes of a webhook body', async () => {
  const body = Buffer.from([0x7b, 0x20, 0x0d, 0x0a, 0x00, 0xff, 0x7d]);
  const event = await insertOne(
    db
      .insert(t.events)
      .values(newEvent(await createTenant(), body))
      .returning(),
  );
  expect(event.body.equals(body)).toBe(true);
});

test('rejects the same event twice for one source, but allows it for another', async () => {
  const [a, b] = [await createTenant(), await createTenant()];
  const event = newEvent(a);
  await db.insert(t.events).values(event);
  await expect(db.insert(t.events).values(event)).rejects.toMatchObject(
    violates('events_source_idempotency_key'),
  );
  await db.insert(t.events).values({ ...newEvent(b), idempotencyKey: event.idempotencyKey });
});

test("rejects rows that point at another tenant's data", async () => {
  const [a, b] = [await createTenant(), await createTenant()];
  await expect(
    db.insert(t.events).values({ ...newEvent(a), sourceId: b.source.id }),
  ).rejects.toMatchObject(violates('events_source_fk'));

  const event = await insertOne(db.insert(t.events).values(newEvent(a)).returning());
  await expect(
    db.insert(t.deliveries).values({
      organizationId: a.organizationId,
      eventId: event.id,
      destinationId: b.destination.id,
    }),
  ).rejects.toMatchObject(violates('deliveries_destination_fk'));
});

test('allows one ingest delivery per destination and any number of replays', async () => {
  const tenant = await createTenant();
  const event = await insertOne(db.insert(t.events).values(newEvent(tenant)).returning());
  const delivery = {
    organizationId: tenant.organizationId,
    eventId: event.id,
    destinationId: tenant.destination.id,
  };
  await db.insert(t.deliveries).values(delivery);
  await expect(db.insert(t.deliveries).values(delivery)).rejects.toMatchObject(
    violates('deliveries_one_per_ingest_key'),
  );
  await db.insert(t.deliveries).values([
    { ...delivery, trigger: 'replay' },
    { ...delivery, trigger: 'replay' },
  ]);
});

test('saves the event, delivery and outbox row together or not at all', async () => {
  const tenant = await createTenant();
  const event = newEvent(tenant);
  const ingest = db.transaction(async (tx) => {
    const saved = await insertOne(tx.insert(t.events).values(event).returning());
    const delivery = await insertOne(
      tx
        .insert(t.deliveries)
        .values({
          organizationId: tenant.organizationId,
          eventId: saved.id,
          destinationId: tenant.destination.id,
        })
        .returning(),
    );
    await tx
      .insert(t.outbox)
      .values({ organizationId: tenant.organizationId, deliveryId: delivery.id });
    throw new Error('crash before commit');
  });
  await expect(ingest).rejects.toThrow('crash before commit');

  const { rowCount } = await db.$client.query('select 1 from events where idempotency_key = $1', [
    event.idempotencyKey,
  ]);
  expect(rowCount).toBe(0);
});
