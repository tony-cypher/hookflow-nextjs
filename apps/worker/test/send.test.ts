import { generateSigningSecret } from '@hookflow/config/secret-box';
import { Webhook as Verifier } from 'standardwebhooks';
import { afterAll, expect, test } from 'vitest';
import { createSender, type Webhook } from '../src/send.ts';
import { startReceiver } from './support.ts';

const trusting = createSender({ allowPrivate: true });
const strict = createSender({ allowPrivate: false });
afterAll(() => Promise.all([trusting.close(), strict.close()]));

const webhook = (url: string, changes: Partial<Webhook> = {}): Webhook => ({
  eventId: 'event-1',
  attempt: 1,
  url,
  signingSecrets: [generateSigningSecret()],
  timeoutMs: 5_000,
  headers: { 'content-type': 'application/json' },
  body: Buffer.from('{"amount": 1.50}'),
  ...changes,
});

test('sends the original bytes, signed so a standard library accepts them', async () => {
  const { url, received } = await startReceiver();
  const [current, previous] = [generateSigningSecret(), generateSigningSecret()];
  const sent = webhook(url, {
    attempt: 3,
    signingSecrets: [current, previous],
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'stripe-signature': 'kept',
      'user-agent': 'Stripe/1.0',
      'webhook-signature': 'v1,forged',
    },
  });
  expect(await trusting.send(sent)).toMatchObject({
    delivered: true,
    statusCode: 200,
    error: null,
    responseBody: 'ok',
  });

  const [request] = received;
  expect(request?.body.equals(sent.body)).toBe(true);
  expect(request?.headers).toMatchObject({
    'content-type': 'application/json; charset=utf-8',
    'stripe-signature': 'kept',
    'user-agent': 'HookFlow/1.0',
    'webhook-id': 'event-1',
    'x-hookflow-attempt': '3',
  });
  const verify = (secret: string) =>
    new Verifier(secret).verify(String(request?.body), request?.headers ?? {});
  expect(verify(current)).toEqual({ amount: 1.5 });
  expect(verify(previous)).toEqual({ amount: 1.5 }); // Both work while a secret is replaced.
  expect(() => verify(generateSigningSecret())).toThrow();
});

test.each([302, 400, 404, 500])('HTTP %i is a failure', async (status) => {
  const { url, received } = await startReceiver((response, request) =>
    response.writeHead(request.url === '/hook' ? status : 200, { location: '/other' }).end(),
  );
  expect(await trusting.send(webhook(url))).toMatchObject({ delivered: false, statusCode: status });
  expect(received).toHaveLength(1); // The redirect was not followed.
});

test('gives up on an endpoint that never answers', async () => {
  const { url } = await startReceiver(() => {});
  const result = await trusting.send(webhook(url, { timeoutMs: 200 }));
  expect(result).toMatchObject({
    delivered: false,
    statusCode: null,
    error: 'No response within 0.2 seconds',
  });
});

test('an answer that never ends is cut off, and its status still counts', async () => {
  const { url } = await startReceiver((response) => response.writeHead(200).write('partial\0'));
  const result = await trusting.send(webhook(url, { timeoutMs: 300 }));
  expect(result).toMatchObject({ delivered: true, statusCode: 200, responseBody: 'partial�' });
});

test('keeps only the start of a large answer', async () => {
  const { url } = await startReceiver((response) => response.end('x'.repeat(5_000_000)));
  expect((await trusting.send(webhook(url))).responseBody).toHaveLength(4096);
});

test('explains connection problems', async () => {
  expect((await trusting.send(webhook('http://127.0.0.1:1'))).error).toBe('Connection refused');
  const { url } = await startReceiver((response) => response.destroy());
  expect((await trusting.send(webhook(url))).error).toBe('Connection closed before a response');
});

test('never connects to a private address', async () => {
  const { port, received } = await startReceiver();
  for (const host of [
    '127.0.0.1',
    'localhost',
    '0x7f.1',
    '2130706433',
    '[::1]',
    '[::ffff:7f00:1]',
  ]) {
    const result = await strict.send(webhook(`http://${host}:${port}/hook`));
    expect([host, result.error]).toEqual([host, 'This address is not on the public internet']);
  }
  expect(received).toEqual([]);
});
