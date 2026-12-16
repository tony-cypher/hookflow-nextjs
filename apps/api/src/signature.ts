import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

/** Older signatures are refused, so a captured request cannot be sent again later. */
const TOLERANCE_SECONDS = 300;

interface SignedRequest {
  headers: IncomingHttpHeaders;
  /** The exact bytes received. Parsing and re-serializing would break the signature. */
  body: Buffer;
  secret: string;
  now?: Date;
}

/** https://docs.stripe.com/webhooks */
export const verifyStripe = (request: SignedRequest) =>
  verifyTimestamped(request, 'stripe-signature', 'sha256');

/**
 * https://paystack.com/docs/v2/developer-tools/integration/webhooks
 *
 * The deprecated X-Paystack-Signature is not supported. It would mean storing customers'
 * Paystack secret keys, which can move money.
 */
export const verifyPaystack = (request: SignedRequest) =>
  verifyTimestamped(request, 'paystack-signature', 'sha512');

/** HMAC-SHA256 of the body in hex or base64, with an optional `sha256=` in front. */
export function verifyGeneric({ headers, body, secret }: SignedRequest, header: string): boolean {
  const received = single(headers[header.toLowerCase()])?.replace(/^sha256=/, '');
  if (!received) return false;
  const expected = createHmac('sha256', secret).update(body).digest();
  return matches(expected, received, /^[0-9a-f]{64}$/i.test(received) ? 'hex' : 'base64');
}

/** Checks a header like `t=1760270400,v1=<hex>`. Paystack writes v1 as `<key id>:<hex>`. */
function verifyTimestamped(
  { headers, body, secret, now = new Date() }: SignedRequest,
  header: string,
  algorithm: 'sha256' | 'sha512',
): boolean {
  const fields = (single(headers[header]) ?? '').split(',').map((field) => {
    const [name = '', ...value] = field.trim().split('=');
    return { name, value: value.join('=') };
  });
  const valuesOf = (wanted: string) =>
    fields.filter(({ name }) => name === wanted).map(({ value }) => value);

  const [timestamp, ...extra] = valuesOf('t');
  if (!timestamp || extra.length > 0 || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return false;

  const expected = createHmac(algorithm, secret).update(`${timestamp}.`).update(body).digest();
  // There are two signatures while the customer is rotating their secret. Either may match.
  return valuesOf('v1').some((value) =>
    matches(expected, value.slice(value.indexOf(':') + 1), 'hex'),
  );
}

function matches(expected: Buffer, received: string, encoding: 'hex' | 'base64'): boolean {
  const actual = Buffer.from(received, encoding);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const single = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
