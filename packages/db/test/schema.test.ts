import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import * as t from '../src/index.ts';
import { createTestDatabase } from '../src/testing.ts';

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: t.Db;

beforeAll(async () => {
  database = await createTestDatabase();
  db = database.ownerDb;
});

afterAll(() => database?.drop());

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
      .values({
        organizationId,
        sourceId: source.id,
        name: 'App',
        url: 'https://example.com',
        signingSecret: 'encrypted',
      })
      .returning(),
  );
  return { organizationId, project, source, destination };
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

test('allows one ingest delivery and one unfinished delivery per destination', async () => {
  const tenant = await createTenant();
  const event = await insertOne(db.insert(t.events).values(newEvent(tenant)).returning());
  const delivery = {
    organizationId: tenant.organizationId,
    eventId: event.id,
    destinationId: tenant.destination.id,
  };
  const replay = { ...delivery, trigger: 'replay' as const };
  await db.insert(t.deliveries).values({ ...delivery, status: 'dead' });
  await expect(
    db.insert(t.deliveries).values({ ...delivery, status: 'dead' }),
  ).rejects.toMatchObject(violates('deliveries_one_per_ingest_key'));

  await db.insert(t.deliveries).values([
    { ...replay, status: 'dead' },
    { ...replay, status: 'delivered' },
    { ...replay, status: 'pending' },
  ]);
  for (const status of ['pending', 'delivering', 'retrying'] as const) {
    await expect(db.insert(t.deliveries).values({ ...replay, status })).rejects.toMatchObject(
      violates('deliveries_one_unfinished_key'),
    );
  }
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
    await tx.insert(t.outbox).values({
      organizationId: tenant.organizationId,
      deliveryId: delivery.id,
      destinationId: tenant.destination.id,
    });
    throw new Error('crash before commit');
  });
  await expect(ingest).rejects.toThrow('crash before commit');

  const { rowCount } = await db.$client.query('select 1 from events where idempotency_key = $1', [
    event.idempotencyKey,
  ]);
  expect(rowCount).toBe(0);
});

test('the app role sees and changes only the current organization', async () => {
  const { appDb } = database;
  const [a, b] = [await createTenant(), await createTenant()];
  const idsFor = (organizationId: string) =>
    t.withTenant(appDb, organizationId, async (tx) =>
      (await tx.select({ id: t.projects.id }).from(t.projects)).map(({ id }) => id),
    );
  expect(await idsFor(a.organizationId)).toEqual([a.project.id]);
  expect(await idsFor(b.organizationId)).toEqual([b.project.id]);

  await t.withTenant(appDb, a.organizationId, async (tx) => {
    const changed = await tx
      .update(t.projects)
      .set({ name: 'Hijacked' })
      .where(eq(t.projects.id, b.project.id))
      .returning();
    expect(changed).toEqual([]);
  });
  await expect(
    t.withTenant(appDb, a.organizationId, (tx) =>
      tx
        .insert(t.projects)
        .values({ organizationId: b.organizationId, name: 'Planted', slug: 'planted' }),
    ),
  ).rejects.toMatchObject({ cause: { code: '42501' } });
});

test('the app role sees nothing without an organization, even on a reused connection', async () => {
  const { appDb } = database;
  const { organizationId } = await createTenant();
  await t.withTenant(appDb, organizationId, (tx) => tx.select().from(t.projects));
  expect(await appDb.select().from(t.projects)).toEqual([]);
});

test('every tenant table has row-level security', async () => {
  const { rows } = await db.execute<{ name: string }>(sql`
    select c.relname as name
    from pg_class c
    join pg_attribute a on a.attrelid = c.oid and a.attname = 'organization_id'
    where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace
      and not (c.relrowsecurity and exists (select from pg_policy p where p.polrelid = c.oid))
    order by 1`);
  // Better Auth reads these before the organization is known. See auth-schema.ts.
  expect(rows.map(({ name }) => name)).toEqual(['invitations', 'members']);
});
