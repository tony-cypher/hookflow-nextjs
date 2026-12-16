import { createHmac } from 'node:crypto';
import { expect, test } from 'vitest';
import { createSecretBox } from '@hookflow/config/secret-box';
import { verifyGeneric, verifyPaystack, verifyStripe } from '../src/signature.ts';

const secret = 'whsec_test';
const body = Buffer.from('{ "amount": 1.50 }');
const now = new Date('2026-12-16T12:00:00Z');
const time = now.getTime() / 1000;

const hmac = (algorithm: string, key: string, data: string) =>
  createHmac(algorithm, key).update(data).digest('hex');
const stripe = (key = secret, at = time) => hmac('sha256', key, `${at}.${body.toString()}`);
const paystack = (key = secret) => hmac('sha512', key, `${time}.${body.toString()}`);

const checkStripe = (header?: string, changes = {}) =>
  verifyStripe({
    headers: { ...(header && { 'stripe-signature': header }) },
    body,
    secret,
    now,
    ...changes,
  });
const checkPaystack = (header: string) =>
  verifyPaystack({ headers: { 'paystack-signature': header }, body, secret, now });

test('matches a Stripe signature made by another tool', () => {
  // printf '1765886400.{"id":"evt_1"}' | openssl dgst -sha256 -hmac whsec_test
  const v1 = '353150281f808fd3ddb84b2ae7a337b0efd9d0bb0c1289b94d216594efef19e8';
  const request = {
    headers: { 'stripe-signature': `t=1765886400,v1=${v1}` },
    body: Buffer.from('{"id":"evt_1"}'),
    secret,
    now: new Date(1765886400 * 1000),
  };
  expect(verifyStripe(request)).toBe(true);
});

test('accepts genuine Stripe and Paystack signatures', () => {
  expect(checkStripe(`t=${time},v1=${stripe()},v0=ignored`)).toBe(true);
  expect(checkPaystack(`t=${time},v1=whk_3f9a1c2e:${paystack()}`)).toBe(true);
});

test('accepts either signature while a secret is being rotated', () => {
  expect(checkStripe(`t=${time},v1=${stripe('old')},v1=${stripe()}`)).toBe(true);
  expect(checkPaystack(`t=${time},v1=whk_1:${paystack('old')},v1=whk_2:${paystack()}`)).toBe(true);
});

test.each([
  ['no header', undefined],
  ['an empty header', ''],
  ['the wrong secret', `t=${time},v1=${stripe('other')}`],
  ['no timestamp', `v1=${stripe()}`],
  ['a second timestamp', `t=${time},t=${time},v1=${stripe()}`],
  ['a changed timestamp', `t=${time + 1},v1=${stripe()}`],
  ['only an outdated scheme', `t=${time},v0=${stripe()}`],
  ['a shortened signature', `t=${time},v1=${stripe().slice(0, 32)}`],
  ['a signature older than five minutes', `t=${time - 301},v1=${stripe(secret, time - 301)}`],
  ['a signature from the future', `t=${time + 301},v1=${stripe(secret, time + 301)}`],
])('refuses %s', (_name, header) => {
  expect(checkStripe(header)).toBe(false);
});

test('refuses a body that was changed, even if it means the same', () => {
  const header = `t=${time},v1=${stripe()}`;
  expect(checkStripe(header, { body: Buffer.from('{"amount":1.5}') })).toBe(false);
});

test('accepts the common ways of writing a generic signature', () => {
  const digest = createHmac('sha256', secret).update(body);
  const bytes = digest.digest();
  const check = (value: string) =>
    verifyGeneric({ headers: { 'x-signature': value }, body, secret }, 'X-Signature');
  expect(check(bytes.toString('hex'))).toBe(true);
  expect(check(`sha256=${bytes.toString('hex')}`)).toBe(true);
  expect(check(bytes.toString('base64'))).toBe(true);
  expect(check('sha256=')).toBe(false);
  expect(check('nonsense')).toBe(false);
});

test('an encrypted secret only opens for its owner and only if unchanged', () => {
  const box = createSecretBox(Buffer.alloc(32, 1));
  const encrypted = box.encrypt(secret, 'tenant-a');
  expect(encrypted).not.toContain(secret);
  expect(box.encrypt(secret, 'tenant-a')).not.toBe(encrypted);
  expect(box.decrypt(encrypted, 'tenant-a')).toBe(secret);
  expect(() => box.decrypt(encrypted, 'tenant-b')).toThrow();
  expect(() => box.decrypt(`${encrypted.slice(0, -4)}AAAA`, 'tenant-a')).toThrow();
  expect(() => createSecretBox(Buffer.alloc(32, 2)).decrypt(encrypted, 'tenant-a')).toThrow();
});
