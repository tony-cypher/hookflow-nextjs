import { createHmac, randomUUID } from 'node:crypto';
import { deliveries, destinations, eq, events, outbox, sources } from '@hookflow/db';
import { expect, test } from 'vitest';
import {
  app,
  Browser,
  createProject,
  database,
  ingestUrl,
  log,
  secretBox,
  useApi,
  type Created,
} from './support.ts';

useApi();

const secret = 'whsec_ingest_test';

interface Source extends Created {
  url: string;
}

async function createSource(body: object = { provider: 'stripe', name: 'Stripe' }) {
  const { owner, organizationUrl, project } = await createProject();
  const projectUrl = `${organizationUrl}/projects/${project.id}`;
  const source = await owner.post<Source>(`${projectUrl}/sources`, body);
  const sourceUrl = `${organizationUrl}/sources/${source.id}`;
  const patch = (changes: object) => owner.send('PATCH', sourceUrl, changes);
  await patch({ signingSecret: secret });
  const addDestination = (url = 'https://app.example.com/hooks') =>
    owner.send('POST', `${sourceUrl}/destinations`, { name: 'App', url });
  return { owner, organizationUrl, projectUrl, source, sourceUrl, patch, addDestination };
}

const path = (source: Source) => source.url.replace(ingestUrl, '');

function sendStripe(source: Source, payload: string | Buffer, key = secret) {
  const time = Math.floor(Date.now() / 1000);
  const v1 = createHmac('sha256', key).update(`${time}.`).update(payload).digest('hex');
  return app.inject({
    method: 'POST',
    url: path(source),
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'stripe-signature': `t=${time},v1=${v1}`,
      authorization: 'Bearer do-not-store',
    },
    payload,
  });
}

const stripeEvent = (id = `evt_${randomUUID()}`) =>
  JSON.stringify({ id, type: 'charge.succeeded', data: { amount: 1.5 } }, null, 2);

async function savedEvents(source: Source) {
  const rows = await database.ownerDb.select().from(events).where(eq(events.sourceId, source.id));
  return rows.map((row) => ({
    ...row,
    encrypted: row.body,
    body: secretBox.decryptBytes(row.body, row.organizationId),
  }));
}

test('saves a signed webhook exactly as it arrived', async () => {
  const { source } = await createSource();
  const payload = stripeEvent('evt_1');
  expect((await sendStripe(source, payload)).statusCode).toBe(200);

  const [event, ...others] = await savedEvents(source);
  expect(others).toEqual([]);
  expect(event).toMatchObject({ idempotencyKey: 'id:evt_1', eventType: 'charge.succeeded' });
  expect(event?.body.toString()).toBe(payload);
  expect(event?.encrypted.toString('latin1')).not.toContain('charge.succeeded');
  expect(event?.headers).toHaveProperty('stripe-signature');
  expect(event?.headers).not.toHaveProperty('authorization');
});

test('queues one delivery for each active destination', async () => {
  const { owner, organizationUrl, source, addDestination } = await createSource();
  await addDestination();
  const paused = (await addDestination()).json<Created>();
  await addDestination();
  await owner.send('PATCH', `${organizationUrl}/destinations/${paused.id}`, { enabled: false });

  const { id } = (await sendStripe(source, stripeEvent())).json<Created>();
  const queued = await database.ownerDb
    .select({ destinationId: deliveries.destinationId, publishedAt: outbox.publishedAt })
    .from(deliveries)
    .innerJoin(outbox, eq(outbox.deliveryId, deliveries.id))
    .where(eq(deliveries.eventId, id));
  expect(queued).toHaveLength(2);
  expect(queued.map((row) => row.destinationId)).not.toContain(paused.id);
  expect(queued.every((row) => row.publishedAt === null)).toBe(true);
});

test('saves an event once, even when copies arrive at the same moment', async () => {
  const { source, addDestination } = await createSource();
  await addDestination();
  const payload = stripeEvent();
  const responses = await Promise.all(Array.from({ length: 8 }, () => sendStripe(source, payload)));
  expect(responses.map(({ statusCode }) => statusCode)).toEqual(Array(8).fill(200));
  expect(responses.filter((response) => 'id' in response.json<object>())).toHaveLength(1);
  const [event, ...others] = await savedEvents(source);
  expect(others).toEqual([]);
  const queued = await database.ownerDb
    .select()
    .from(deliveries)
    .where(eq(deliveries.eventId, event?.id ?? ''));
  expect(queued).toHaveLength(1);
});

test('saves nothing without a valid signature', async () => {
  const { source } = await createSource();
  const unsigned = await app.inject({ method: 'POST', url: path(source), payload: { id: 'evt' } });
  expect(unsigned.statusCode).toBe(401);
  expect((await sendStripe(source, stripeEvent(), 'whsec_wrong')).statusCode).toBe(401);
  expect(await savedEvents(source)).toEqual([]);
});

test('rejects everything until a signing secret is added', async () => {
  const { owner, projectUrl } = await createSource();
  const source = await owner.post<Source>(`${projectUrl}/sources`, {
    provider: 'stripe',
    name: 'New',
  });
  expect((await sendStripe(source, stripeEvent(), '')).statusCode).toBe(401);
});

test('a paused source asks the provider to try again later', async () => {
  const { source, patch } = await createSource();
  await patch({ enabled: false });
  expect((await sendStripe(source, stripeEvent())).statusCode).toBe(503);
  await patch({ enabled: true });
  expect((await sendStripe(source, stripeEvent())).statusCode).toBe(200);
});

test('rejects unknown addresses and oversized bodies', async () => {
  const { source } = await createSource();
  expect((await sendStripe({ ...source, url: '/in/unknown' }, '{}')).statusCode).toBe(404);
  expect((await sendStripe(source, Buffer.alloc(1024 * 1024 + 1, 'a'))).statusCode).toBe(413);
});

test('accepts Paystack webhooks and treats an identical body as a retry', async () => {
  const { source } = await createSource({ provider: 'paystack', name: 'Paystack' });
  const send = (payload: string) => {
    const time = Math.floor(Date.now() / 1000);
    const hash = createHmac('sha512', secret).update(`${time}.${payload}`).digest('hex');
    const headers = { 'paystack-signature': `t=${time},v1=whk_1:${hash}` };
    return app.inject({ method: 'POST', url: path(source), headers, payload });
  };
  const payload = '{"event":"charge.success","data":{"id":1}}';
  expect((await send(payload)).json()).toHaveProperty('id');
  expect((await send(payload)).json()).toEqual({ duplicate: true });
  expect((await send(payload.replace('1}', '2}'))).json()).toHaveProperty('id');
  expect((await savedEvents(source)).map(({ eventType }) => eventType)).toEqual([
    'charge.success',
    'charge.success',
  ]);
});

test('generic sources use the headers the customer chose, and accept any format', async () => {
  const { source } = await createSource({
    provider: 'generic',
    name: 'GitHub',
    signatureHeader: 'X-Hub-Signature-256',
    eventIdHeader: 'X-GitHub-Delivery',
  });
  const send = (id: string, payload: Buffer) => {
    const hash = createHmac('sha256', secret).update(payload).digest('hex');
    const headers = {
      'content-type': 'application/octet-stream',
      'x-hub-signature-256': `sha256=${hash}`,
      'x-github-delivery': id,
    };
    return app.inject({ method: 'POST', url: path(source), headers, payload });
  };
  const binary = Buffer.from([0, 255, 10]);
  expect((await send('a', binary)).json()).toHaveProperty('id');
  expect((await send('b', binary)).json()).toHaveProperty('id');
  expect((await send('b', binary)).json()).toEqual({ duplicate: true });
  expect((await savedEvents(source))[0]?.body.equals(binary)).toBe(true);
});

test('the signing secret is encrypted and never shown or logged', async () => {
  const { owner, sourceUrl, source } = await createSource();
  expect((await owner.send('GET', sourceUrl)).json()).toMatchObject({ hasSigningSecret: true });
  expect((await owner.send('GET', sourceUrl)).body).not.toContain(secret);
  const [row] = await database.ownerDb.select().from(sources).where(eq(sources.id, source.id));
  expect(row?.signingSecret).toMatch(/^v1\./);
  await sendStripe(source, stripeEvent());
  expect(log.join('')).not.toContain(secret);
  expect(log.join('')).not.toContain(path(source));
});

test('only people who manage sources can see a destination signing secret', async () => {
  const { owner, organizationUrl, sourceUrl, addDestination } = await createSource();
  const created = await addDestination();
  const { id } = created.json<Created>();
  const secretUrl = `${organizationUrl}/destinations/${id}/signing-secret`;

  const { signingSecret } = (await owner.send('GET', secretUrl)).json<{ signingSecret: string }>();
  expect(signingSecret).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
  const [row] = await database.ownerDb.select().from(destinations).where(eq(destinations.id, id));
  expect(row?.signingSecret).toMatch(/^v1\./);
  expect(created.body + (await owner.send('GET', sourceUrl)).body).not.toContain('whsec_');

  const member = await new Browser().signUp();
  await owner.addMember(organizationUrl, member, 'member');
  expect((await member.send('GET', secretUrl)).statusCode).toBe(403);
  const stranger = await new Browser().signUp();
  const ownUrl = await stranger.createOrganization();
  expect((await stranger.send('GET', secretUrl)).statusCode).toBe(404);
  const viaOwnUrl = `${ownUrl}/destinations/${id}/signing-secret`;
  expect((await stranger.send('GET', viaOwnUrl)).statusCode).toBe(404);
});

test('after replacing a source secret, the old one works for a day or until it is removed', async () => {
  const { owner, sourceUrl, source, patch } = await createSource();
  const statusWith = async (key: string) =>
    (await sendStripe(source, stripeEvent(), key)).statusCode;
  const { oldSecretWorksUntil } = (await patch({ signingSecret: 'whsec_replacement' })).json<{
    oldSecretWorksUntil: string;
  }>();
  expect((Date.parse(oldSecretWorksUntil) - Date.now()) / 3_600_000).toBeCloseTo(24, 1);
  expect(await statusWith('whsec_replacement')).toBe(200);
  expect(await statusWith(secret)).toBe(200);

  const setExpiry = (date: Date) =>
    database.ownerDb
      .update(sources)
      .set({ previousSecretExpiresAt: date })
      .where(eq(sources.id, source.id));
  await setExpiry(new Date(Date.now() - 1000));
  expect(await statusWith(secret)).toBe(401);
  expect((await owner.send('GET', sourceUrl)).json()).toMatchObject({ oldSecretWorksUntil: null });

  await setExpiry(new Date(Date.now() + 60_000));
  expect(await statusWith(secret)).toBe(200);
  // Correcting a typo in the new secret keeps the one the provider still uses.
  await patch({ signingSecret: 'whsec_corrected' });
  expect(await statusWith(secret)).toBe(200);
  expect(await statusWith('whsec_replacement')).toBe(401);
  expect((await owner.send('DELETE', `${sourceUrl}/old-secret`)).statusCode).toBe(204);
  expect(await statusWith(secret)).toBe(401);
  expect(await statusWith('whsec_corrected')).toBe(200);
});

test('replacing a destination secret keeps the old one until it is removed', async () => {
  const { owner, organizationUrl, addDestination } = await createSource();
  const { id } = (await addDestination()).json<Created>();
  const url = `${organizationUrl}/destinations/${id}`;
  const shown = async () =>
    (await owner.send('GET', `${url}/signing-secret`)).json<{ signingSecret: string }>()
      .signingSecret;
  const stored = async () => {
    const [row] = await database.ownerDb.select().from(destinations).where(eq(destinations.id, id));
    const { organizationId = '', previousSigningSecret } = row ?? {};
    return previousSigningSecret && secretBox.decrypt(previousSigningSecret, organizationId);
  };
  const before = await shown();
  const response = await owner.send('POST', `${url}/replace-secret`);
  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({ oldSecretWorksUntil: expect.any(String) as string });
  expect(await shown()).not.toBe(before);
  expect(await stored()).toBe(before);
  // A second click must not end the secret that is still in use.
  expect((await owner.send('POST', `${url}/replace-secret`)).statusCode).toBe(409);
  expect(await stored()).toBe(before);
  await owner.send('DELETE', `${url}/old-secret`);
  expect(await stored()).toBeNull();
  expect((await owner.send('POST', `${url}/replace-secret`)).statusCode).toBe(200);
});

test('refuses a payment provider secret key', async () => {
  const { patch } = await createSource({ provider: 'paystack', name: 'Paystack' });
  const response = await patch({ signingSecret: 'sk_live_not_a_signing_secret' });
  expect(response.statusCode).toBe(400);
  expect(response.body).toContain('whsec_');
});

test.each([
  ['http://example.com', 400],
  ['ftp://example.com', 400],
  ['https://user:pass@example.com', 400],
  ['javascript:alert(1)', 400],
  ['http://localhost:9000/hook', 201],
  ['https://example.com/hook?x=1', 201],
])('destination %s gets %i', async (url, status) => {
  const { addDestination } = await createSource();
  expect((await addDestination(url)).statusCode).toBe(status);
});

test("other tenants and plain members cannot change a tenant's sources", async () => {
  const { owner, organizationUrl, source, sourceUrl, addDestination } = await createSource();
  const destination = (await addDestination()).json<Created>();
  const stranger = await new Browser().signUp();
  const ownUrl = await stranger.createOrganization();
  const changes = { enabled: false };
  for (const url of [
    sourceUrl,
    `${ownUrl}/sources/${source.id}`,
    `${ownUrl}/destinations/${destination.id}`,
  ]) {
    expect((await stranger.send('PATCH', url, changes)).statusCode).toBe(404);
  }
  expect((await stranger.send('GET', `${ownUrl}/sources/${source.id}`)).statusCode).toBe(404);

  const member = await new Browser().signUp();
  await owner.addMember(organizationUrl, member, 'member');
  expect((await member.send('GET', sourceUrl)).statusCode).toBe(200);
  expect((await member.send('PATCH', sourceUrl, changes)).statusCode).toBe(403);
});
