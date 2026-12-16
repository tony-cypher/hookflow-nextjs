import { createHash } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

type Provider = 'paystack' | 'stripe' | 'generic';

/** Credentials, and headers that describe the connection to HookFlow rather than the event. */
const DROPPED_HEADERS = new Set([
  'authorization',
  'connection',
  'content-length',
  'cookie',
  'expect',
  'forwarded',
  'host',
  'keep-alive',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'via',
]);

/** Works out what is stored next to a webhook's body. */
export function describeEvent(
  provider: Provider,
  eventIdHeader: string | null,
  headers: IncomingHttpHeaders,
  body: Buffer,
) {
  const payload = parseObject(body);
  const idFrom: Record<Provider, unknown> = {
    stripe: payload.id,
    // Paystack sends no event id, and its retries repeat the body.
    paystack: undefined,
    generic: eventIdHeader && headers[eventIdHeader.toLowerCase()],
  };
  const eventId = cleanText(idFrom[provider]);
  return {
    // Guessing a wrong id would silently drop an event, so without a clear one compare bodies.
    idempotencyKey: eventId
      ? `id:${eventId}`
      : `sha256:${createHash('sha256').update(body).digest('hex')}`,
    eventType: cleanText(provider === 'paystack' ? payload.event : (payload.type ?? payload.event)),
    headers: Object.fromEntries(
      Object.entries(headers)
        .filter(([name]) => !DROPPED_HEADERS.has(name) && !name.startsWith('x-forwarded-'))
        .map(([name, value]) => [name, Array.isArray(value) ? value.join(', ') : (value ?? '')]),
    ),
  };
}

/** Short printable text only. Postgres rejects some control characters. */
const cleanText = (value: unknown): string | null =>
  typeof value === 'string' && /^[\x20-\x7e]{1,255}$/.test(value) ? value : null;

function parseObject(body: Buffer): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(body.toString('utf8'));
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {}; // Not every webhook is JSON.
  }
}
