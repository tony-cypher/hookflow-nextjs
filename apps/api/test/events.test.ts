import { randomUUID } from 'node:crypto';
import { deliveries, deliveryAttempts, destinations, eq, events, outbox, sql } from '@hookflow/db';
import { expect, test } from 'vitest';
import { Browser, createProject, database, secretBox, useApi, type Created } from './support.ts';

useApi();

type Status = (typeof deliveries.$inferSelect)['status'];

interface ListedEvent {
  id: string;
  eventType: string;
  deliveries: { destination: string; status: Status }[];
}
interface EventList {
  events: ListedEvent[];
  nextBefore: string | null;
  failedDeliveries: { total: number; replayable: number };
}

async function createPipeline() {
  const { owner, organizationUrl, project } = await createProject();
  const organizationId = organizationUrl.split('/').at(-1) ?? '';
  const projectUrl = `${organizationUrl}/projects/${project.id}`;
  const source = await owner.post<Created>(`${projectUrl}/sources`, {
    provider: 'stripe',
    name: 'Stripe',
  });
  const addDestination = (name = 'App') =>
    owner.post<Created>(`${organizationUrl}/sources/${source.id}/destinations`, {
      name,
      url: 'https://app.example.com/hooks',
    });

  async function addEvent(
    eventType = 'charge',
    body: Buffer = Buffer.from('{}'),
    eventId: string = randomUUID(),
  ) {
    const [event] = await database.ownerDb
      .insert(events)
      .values({
        organizationId,
        sourceId: source.id,
        idempotencyKey: `id:${eventId}`,
        eventType,
        headers: { 'content-type': 'application/json' },
        body: secretBox.encryptBytes(body, organizationId),
      })
      .returning();
    return event?.id ?? '';
  }

  /** A delivery in this state, as the worker leaves it. */
  async function addDelivery(eventId: string, destinationId: string, status: Status) {
    const isFinished = status === 'dead' || status === 'delivered';
    const [delivery] = await database.ownerDb
      .insert(deliveries)
      .values({ organizationId, eventId, destinationId, status, attemptCount: 1 })
      .returning();
    const deliveryId = delivery?.id ?? '';
    await database.ownerDb.insert(deliveryAttempts).values({
      organizationId,
      deliveryId,
      attemptNumber: 1,
      statusCode: status === 'delivered' ? 200 : 500,
      responseBody: 'answer',
      durationMs: 12,
      startedAt: new Date(),
    });
    if (!isFinished) {
      await database.ownerDb.insert(outbox).values({
        organizationId,
        deliveryId,
        destinationId,
        availableAt: sql`now() + interval '1 hour'`,
      });
    }
    return deliveryId;
  }

  const list = async (query = '') =>
    (await owner.send('GET', `${projectUrl}/events${query}`)).json<EventList>();
  const replay = (eventId: string, destinationId: string, as = owner) =>
    as.send('POST', `${organizationUrl}/events/${eventId}/replay`, { destinationId });
  const replayFailed = (as = owner) => as.send('POST', `${projectUrl}/replay-failed`);
  return {
    owner,
    organizationUrl,
    projectUrl,
    source,
    addDestination,
    addEvent,
    addDelivery,
    list,
    replay,
    replayFailed,
  };
}

const deliveriesOf = (eventId: string) =>
  database.ownerDb
    .select({
      trigger: deliveries.trigger,
      status: deliveries.status,
      availableAt: outbox.availableAt,
    })
    .from(deliveries)
    .leftJoin(outbox, eq(outbox.deliveryId, deliveries.id))
    .where(eq(deliveries.eventId, eventId))
    .orderBy(deliveries.id);

test('filters events by the newest state of their deliveries', async () => {
  const p = await createPipeline();
  const { id: destination } = await p.addDestination();
  const made: Record<string, string> = {};
  for (const status of ['dead', 'retrying', 'delivered'] as const) {
    made[status] = await p.addEvent();
    await p.addDelivery(made[status], destination, status);
  }
  made.unsent = await p.addEvent();
  // Failed first, then replayed successfully: no longer a failure.
  made.recovered = await p.addEvent();
  await p.addDelivery(made.recovered, destination, 'dead');
  await p.replay(made.recovered, destination);
  await database.ownerDb
    .update(deliveries)
    .set({ status: 'delivered' })
    .where(sql`${deliveries.eventId} = ${made.recovered} and ${deliveries.trigger} = 'replay'`);

  const ids = async (status: string) =>
    (await p.list(`?status=${status}`)).events.map((event) => event.id);
  expect(await ids('failed')).toEqual([made.dead]);
  expect(await ids('active')).toEqual([made.retrying]);
  expect(await ids('delivered')).toEqual([made.recovered, made.delivered]);
  expect(await ids('unsent')).toEqual([made.unsent]);

  const all = await p.list();
  expect(all.failedDeliveries).toEqual({ total: 1, replayable: 1 });
  expect(all.events).toHaveLength(5);
  expect(all.events[0]?.deliveries).toMatchObject([{ destination: 'App', status: 'delivered' }]);
});

test('finds events by type, HookFlow ID and provider ID', async () => {
  const p = await createPipeline();
  const refund = await p.addEvent('refund.processed', undefined, 'evt_42');
  await p.addEvent('100%_done');
  const types = async (q: string) =>
    (await p.list(`?q=${encodeURIComponent(q)}`)).events.map((event) => event.eventType);
  expect(await types('REFUND')).toEqual(['refund.processed']);
  expect(await types(refund)).toEqual(['refund.processed']);
  expect(await types('evt_42')).toEqual(['refund.processed']);
  expect(await types('%_')).toEqual(['100%_done']); // Not treated as wildcards.
  expect(await types("' or 1=1 --")).toEqual([]);
});

test('pages through events without gaps or repeats', async () => {
  const p = await createPipeline();
  const made: string[] = [];
  for (let i = 0; i < 5; i++) made.unshift(await p.addEvent());
  const seen: string[] = [];
  let before: string | null = null;
  do {
    const page = await p.list(`?limit=2${before ? `&before=${before}` : ''}`);
    seen.push(...page.events.map((event) => event.id));
    before = page.nextBefore;
  } while (before);
  expect(seen).toEqual(made);
});

test('shows an event with its body, headers and every attempt', async () => {
  const p = await createPipeline();
  const { id: destination } = await p.addDestination();
  await p.addDestination('Unused');
  const body = '{"amount": 1.50, "name": "Adé"}';
  const id = await p.addEvent('charge', Buffer.from(body));
  await p.addDelivery(id, destination, 'dead');
  const response = await p.owner.send('GET', `${p.organizationUrl}/events/${id}`);
  expect(response.json()).toMatchObject({
    id,
    body,
    bodyBytes: Buffer.byteLength(body),
    headers: { 'content-type': 'application/json' },
    source: { name: 'Stripe' },
    destinations: [
      {
        name: 'App',
        deliveries: [
          {
            status: 'dead',
            attempts: [{ attemptNumber: 1, statusCode: 500, responseBody: 'answer' }],
          },
        ],
      },
      { name: 'Unused', deliveries: [] },
    ],
  });
});

test('shortens large bodies and does not garble binary ones', async () => {
  const p = await createPipeline();
  const show = async (body: Buffer) => {
    const id = await p.addEvent('big', body);
    const response = await p.owner.send('GET', `${p.organizationUrl}/events/${id}`);
    return response.json<{ body: string | null; bodyBytes: number }>();
  };
  const large = await show(Buffer.from('a' + 'é'.repeat(50_000))); // Cut in the middle of an é.
  expect(large.bodyBytes).toBe(100_001);
  expect(large.body).toBe('a' + 'é'.repeat(32_767));
  expect(await show(Buffer.from([0xff, 0xfe, 0x00]))).toMatchObject({ body: null, bodyBytes: 3 });
});

test('replay adds a new delivery and keeps the failed one', async () => {
  const p = await createPipeline();
  const { id: destination } = await p.addDestination();
  const id = await p.addEvent();
  await p.addDelivery(id, destination, 'dead');
  expect((await p.replay(id, destination)).statusCode).toBe(202);
  expect(await deliveriesOf(id)).toMatchObject([
    { trigger: 'ingest', status: 'dead', availableAt: null },
    { trigger: 'replay', status: 'pending', availableAt: expect.any(Date) as Date },
  ]);
});

test('pressing replay many times at once sends the event once', async () => {
  const p = await createPipeline();
  const { id: destination } = await p.addDestination();
  const id = await p.addEvent();
  await p.addDelivery(id, destination, 'dead');
  await Promise.all([
    ...Array.from({ length: 6 }, () => p.replay(id, destination)),
    ...Array.from({ length: 3 }, () => p.replayFailed()),
  ]);
  expect(await deliveriesOf(id)).toHaveLength(2);
});

test('replay during a planned retry sends it now, unless a worker already has it', async () => {
  const p = await createPipeline();
  const { id: destination } = await p.addDestination();
  const id = await p.addEvent();
  const deliveryId = await p.addDelivery(id, destination, 'retrying');
  expect((await p.replay(id, destination)).statusCode).toBe(202);
  const [delivery, ...others] = await deliveriesOf(id);
  expect(others).toEqual([]);
  expect(delivery?.status).toBe('pending');
  expect(delivery?.availableAt?.getTime()).toBeLessThanOrEqual(Date.now() + 1000);

  await database.ownerDb
    .update(outbox)
    .set({ leaseId: randomUUID(), publishedAt: new Date() })
    .where(eq(outbox.deliveryId, deliveryId));
  expect((await p.replay(id, destination)).statusCode).toBe(409);
});

test('an event that was never sent can be sent to a destination added later', async () => {
  const p = await createPipeline();
  const id = await p.addEvent();
  const { id: destination } = await p.addDestination();
  expect((await p.replay(id, destination)).statusCode).toBe(202);
  expect(await deliveriesOf(id)).toMatchObject([{ trigger: 'replay', status: 'pending' }]);
});

test('replaying all failures skips paused destinations and other projects', async () => {
  const p = await createPipeline();
  const other = await createPipeline();
  const active = await p.addDestination();
  const paused = await p.addDestination('Paused');
  const id = await p.addEvent();
  await p.addDelivery(id, active.id, 'dead');
  await p.addDelivery(id, paused.id, 'dead');
  await database.ownerDb
    .update(destinations)
    .set({ enabled: false })
    .where(eq(destinations.id, paused.id));
  const otherEvent = await other.addEvent();
  await other.addDelivery(otherEvent, (await other.addDestination()).id, 'dead');

  expect((await p.list()).failedDeliveries).toEqual({ total: 2, replayable: 1 });
  expect((await p.replayFailed()).json()).toEqual({ queued: 1 });
  expect((await p.replayFailed()).json()).toEqual({ queued: 0 });
  expect((await p.list()).failedDeliveries).toEqual({ total: 1, replayable: 0 });
  expect(await deliveriesOf(otherEvent)).toHaveLength(1);
  expect((await p.replay(id, paused.id)).statusCode).toBe(409);
});

test('other tenants see nothing, and plain members can look but not replay', async () => {
  const p = await createPipeline();
  const { id: destination } = await p.addDestination();
  const id = await p.addEvent();
  await p.addDelivery(id, destination, 'dead');

  const stranger = await createPipeline();
  const theirs = stranger.organizationUrl;
  const strangersDestination = await stranger.addDestination();
  const projectId = p.projectUrl.split('/').at(-1);
  const asStranger = (method: 'GET' | 'POST', url: string, body?: object) =>
    stranger.owner.send(method, url, body);
  expect((await asStranger('GET', `${p.projectUrl}/events`)).statusCode).toBe(404);
  expect((await asStranger('GET', `${theirs}/events/${id}`)).statusCode).toBe(404);
  const viaOwn = await asStranger('GET', `${theirs}/projects/${projectId}/events`);
  expect(viaOwn.json()).toMatchObject({ events: [], failedDeliveries: { total: 0 } });
  const viaOwnReplay = await asStranger('POST', `${theirs}/projects/${projectId}/replay-failed`);
  expect(viaOwnReplay.json()).toEqual({ queued: 0 });
  for (const destinationId of [destination, strangersDestination.id]) {
    const response = await asStranger('POST', `${theirs}/events/${id}/replay`, { destinationId });
    expect(response.statusCode).toBe(404);
  }
  expect((await p.replay(id, strangersDestination.id)).statusCode).toBe(404);

  const member = await new Browser().signUp();
  await p.owner.addMember(p.organizationUrl, member, 'member');
  expect((await member.send('GET', `${p.organizationUrl}/events/${id}`)).statusCode).toBe(200);
  expect((await p.replay(id, destination, member)).statusCode).toBe(403);
  expect((await p.replayFailed(member)).statusCode).toBe(403);
  expect(await deliveriesOf(id)).toHaveLength(1);
});
