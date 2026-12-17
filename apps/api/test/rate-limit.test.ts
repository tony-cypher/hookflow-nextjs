import { createHmac, randomUUID } from 'node:crypto';
import { eq, events } from '@hookflow/db';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeEach, expect, test, vi } from 'vitest';
import { HttpError } from '../src/errors.ts';
import { createRateLimiter, limits, type RateLimiter } from '../src/rate-limit.ts';
import { app, createProject, database, ingestUrl, useApi, webUrl } from './support.ts';

// Needs Redis: run `pnpm services:up` first.
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
const redis = new Redis(redisUrl);
afterAll(() => redis.disconnect());

const onError = vi.fn();
const createLimiter = () => createRateLimiter(redis, onError, `test-${randomUUID()}`);
let limiter: RateLimiter;
beforeEach(() => {
  // The start of an hour, so that no test runs across the end of a window.
  const hour = 60 * 60 * 1000;
  vi.useFakeTimers({ toFake: ['Date'], now: Math.floor(Date.now() / hour) * hour });
  limiter = createLimiter();
});
afterEach(() => void vi.useRealTimers());

useApi({ behindProxy: true, limiter: { check: (...args) => limiter.check(...args) } });

/** Behind the proxy, the last address is the one the proxy saw. The rest can be made up. */
const post = (path: string, payload: object, address = '203.0.113.1') =>
  app.inject({
    method: 'POST',
    url: `/api/auth/${path}`,
    headers: { origin: webUrl, 'x-forwarded-for': `${randomUUID()}, ${address}` },
    payload,
  });

test('refuses requests over the limit and says when to come back', async () => {
  const { max, seconds } = limits.credentials;
  for (let i = 0; i < max; i++) await limiter.check('credentials', 'a');
  const refused = await limiter.check('credentials', 'a').catch((error: unknown) => error);
  expect(refused).toBeInstanceOf(HttpError);
  expect(refused).toMatchObject({ statusCode: 429 });
  const wait = Number((refused as HttpError).headers['retry-after']);
  expect(wait).toBeGreaterThan(0);
  expect(wait).toBeLessThanOrEqual(seconds);
  await limiter.check('credentials', 'b'); // Others are not affected.
  await limiter.check('apiKey', 'a');
});

test('limits nothing while Redis is down', async () => {
  const broken = new Redis('redis://127.0.0.1:1', {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  broken.on('error', () => {});
  await createRateLimiter(broken, onError).check('credentials', 'a', 1000);
  expect(onError).toHaveBeenCalledOnce();
});

test('slows down password guessing per visitor, whatever address they claim', async () => {
  const guess = (address?: string) =>
    post('sign-in/email', { email: 'ada@example.com', password: randomUUID() }, address);
  for (let i = 0; i < limits.credentials.max; i++) expect((await guess()).statusCode).toBe(401);
  const refused = await guess();
  expect(refused.statusCode).toBe(429);
  expect(refused.headers).toHaveProperty('retry-after');
  expect((await post('sign-in/email/', {})).statusCode).toBe(429); // Same path, spelled differently.
  expect((await guess('203.0.113.2')).statusCode).toBe(401);
});

test('nobody can flood an inbox, even from many addresses', async () => {
  const ask = (i: number, email: string) =>
    post('request-password-reset', { email, redirectTo: '/reset-password' }, `203.0.113.${i}`);
  for (let i = 0; i < limits.emailsByRecipient.max; i++) {
    expect((await ask(i, 'ada@example.com')).statusCode).toBe(200);
  }
  expect((await ask(99, ' ADA@example.com')).statusCode).toBe(429);
  expect((await ask(99, 'bob@example.com')).statusCode).toBe(200);
});

test('webhooks count only when genuine, and are refused before anything is saved', async () => {
  const { owner, organizationUrl, project } = await createProject();
  const source = await owner.post<{ id: string; url: string }>(
    `${organizationUrl}/projects/${project.id}/sources`,
    { provider: 'generic', name: 'App', signatureHeader: 'x-signature' },
  );
  await owner.send('PATCH', `${organizationUrl}/sources/${source.id}`, {
    signingSecret: 'secret-1',
  });
  const send = (payload: string, key: string) =>
    app.inject({
      method: 'POST',
      url: source.url.replace(ingestUrl, ''),
      headers: { 'x-signature': createHmac('sha256', key).update(payload).digest('hex') },
      payload,
    });

  const check = vi.fn<RateLimiter['check']>(() => Promise.resolve());
  limiter = { check };
  expect((await send('one', 'forged')).statusCode).toBe(401);
  expect(check).not.toHaveBeenCalled();
  expect((await send('one', 'secret-1')).statusCode).toBe(200);
  expect(check.mock.calls).toEqual([
    ['ingest', source.id],
    ['ingestBytes', organizationUrl.split('/').at(-1), 3],
  ]);

  check.mockRejectedValue(new HttpError(429, 'Too many requests'));
  expect((await send('two', 'secret-1')).statusCode).toBe(429);
  const isFromSource = eq(events.sourceId, source.id);
  expect(await database.ownerDb.$count(events, isFromSource)).toBe(1);
});
