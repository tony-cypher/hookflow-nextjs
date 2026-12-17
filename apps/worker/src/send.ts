import { createHmac } from 'node:crypto';
import { Agent, request } from 'undici';
import { assertPublicHost, BlockedAddressError, publicLookup } from './address.ts';

const MAX_RESPONSE_BYTES = 4096;

export interface Webhook {
  eventId: string;
  attempt: number;
  url: string;
  /** Two while the customer replaces their secret. */
  signingSecrets: string[];
  timeoutMs: number;
  headers: Record<string, string>;
  body: Buffer;
}

export interface Result {
  delivered: boolean;
  /** Null when no response arrived. */
  statusCode: number | null;
  error: string | null;
  responseBody: string | null;
  startedAt: Date;
  durationMs: number;
}

export type Send = (webhook: Webhook) => Promise<Result>;

/** Creates the function that makes one delivery attempt. It never throws. */
export function createSender({ allowPrivate }: { allowPrivate: boolean }) {
  const agent = new Agent({ connect: allowPrivate ? {} : { lookup: publicLookup } });

  const send: Send = async (webhook) => {
    const startedAt = new Date();
    const start = performance.now();
    const finish = (result: Pick<Result, 'statusCode' | 'error' | 'responseBody'>): Result => ({
      ...result,
      delivered: result.statusCode !== null && result.statusCode >= 200 && result.statusCode < 300,
      startedAt,
      durationMs: Math.round(performance.now() - start),
    });
    try {
      const url = new URL(webhook.url);
      if (!allowPrivate) assertPublicHost(url);
      // Redirects are not followed. They count as a failure, like any answer outside 200-299.
      const response = await request(url, {
        method: 'POST',
        dispatcher: agent,
        headers: buildHeaders(webhook, startedAt),
        body: webhook.body,
        signal: AbortSignal.timeout(webhook.timeoutMs),
      });
      const responseBody = await readStart(response.body);
      return finish({ statusCode: response.statusCode, error: null, responseBody });
    } catch (error) {
      const message = explain(error, webhook.timeoutMs);
      return finish({ statusCode: null, error: message, responseBody: null });
    }
  };

  return { send, close: () => agent.close() };
}

/** Headers about the sender's own connection, and names HookFlow uses itself. */
const REPLACED_HEADERS = /^(accept|accept-encoding|user-agent|webhook-.*|x-hookflow-.*)$/;

function buildHeaders(webhook: Webhook, now: Date): Record<string, string> {
  const timestamp = Math.floor(now.getTime() / 1000).toString();
  return {
    ...Object.fromEntries(
      Object.entries(webhook.headers).filter(([name]) => !REPLACED_HEADERS.test(name)),
    ),
    'user-agent': 'HookFlow/1.0',
    // Stays the same on every attempt, so the receiver can spot duplicates.
    'webhook-id': webhook.eventId,
    'webhook-timestamp': timestamp,
    'webhook-signature': sign(webhook, timestamp),
    'x-hookflow-attempt': webhook.attempt.toString(),
  };
}

/** https://www.standardwebhooks.com, so receivers can check it with an existing library. */
function sign({ eventId, signingSecrets, body }: Webhook, timestamp: string): string {
  return signingSecrets
    .map((secret) => {
      const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
      const hmac = createHmac('sha256', key).update(`${eventId}.${timestamp}.`).update(body);
      return `v1,${hmac.digest('base64')}`;
    })
    .join(' ');
}

/** The first part of the response, to help with debugging. The status already decided the result. */
async function readStart(body: AsyncIterable<Buffer>): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of body) {
      chunks.push(chunk);
      size += chunk.length;
      if (size >= MAX_RESPONSE_BYTES) break;
    }
  } catch {
    // The connection broke or timed out partway. Keep what arrived.
  }
  // Postgres cannot store null characters in text.
  return Buffer.concat(chunks)
    .subarray(0, MAX_RESPONSE_BYTES)
    .toString('utf8')
    .replaceAll('\0', '�');
}

const EXPLANATIONS: Record<string, string> = {
  ECONNREFUSED: 'Connection refused',
  ECONNRESET: 'Connection closed before a response',
  UND_ERR_SOCKET: 'Connection closed before a response',
  UND_ERR_CONNECT_TIMEOUT: 'Could not connect in time',
  ENOTFOUND: 'Domain not found',
  EAI_AGAIN: 'Domain lookup failed',
};

function explain(error: unknown, timeoutMs: number): string {
  if (error instanceof BlockedAddressError) return 'This address is not on the public internet';
  if (error instanceof Error && error.name === 'TimeoutError') {
    return `No response within ${timeoutMs / 1000} seconds`;
  }
  const code =
    error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : '';
  if (/CERT|SELF_SIGNED|TLS|SSL/.test(code)) return `TLS certificate problem (${code})`;
  return EXPLANATIONS[code] ?? `Request failed${code && ` (${code})`}`;
}
