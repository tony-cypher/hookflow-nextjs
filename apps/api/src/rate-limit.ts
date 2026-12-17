import { createHash } from 'node:crypto';
import type { Redis } from 'ioredis';
import { HttpError } from './errors.ts';

export interface Limit {
  max: number;
  seconds: number;
}

const MINUTE = 60;
const HOUR = 60 * MINUTE;

export const limits = {
  /** Webhooks for one source. */
  ingest: { max: 3000, seconds: MINUTE },
  /** Bytes received for one organization, so nobody can fill the disk. */
  ingestBytes: { max: 200 * 1024 * 1024, seconds: 24 * HOUR },
  /** Dashboard requests by one user. */
  user: { max: 600, seconds: MINUTE },
  apiKey: { max: 300, seconds: MINUTE },
  /** Password guesses from one address. */
  credentials: { max: 10, seconds: MINUTE },
  /** Anyone can request emails, so limit who asks and who receives. */
  emailsBySender: { max: 20, seconds: HOUR },
  emailsByRecipient: { max: 5, seconds: HOUR },
  invitations: { max: 30, seconds: HOUR },
} satisfies Record<string, Limit>;

export interface RateLimiter {
  /** Throws a 429 once `key` has used up the limit. */
  check(name: keyof typeof limits, key: string, cost?: number): Promise<void>;
}

/**
 * Counts requests in fixed windows. Redis keeps the counts, so they hold across API processes.
 * Without Redis nothing is limited: losing webhooks would be worse than a burst of requests.
 */
export function createRateLimiter(
  redis: Redis,
  onError: (error: unknown) => void,
  prefix = 'limit',
): RateLimiter {
  return {
    async check(name, key, cost = 1) {
      const { max, seconds } = limits[name];
      const now = Date.now() / 1000;
      const window = Math.floor(now / seconds);
      // Keys can be email addresses, so they are not stored readably.
      const hash = createHash('sha256').update(key).digest('base64url');
      let used: number;
      try {
        const redisKey = `${prefix}:${name}:${hash}:${window}`;
        const results = await redis.multi().incrby(redisKey, cost).expire(redisKey, seconds).exec();
        used = Number(results?.[0]?.[1]);
      } catch (error) {
        onError(error);
        return;
      }
      if (used > max) {
        const retryAfter = Math.ceil((window + 1) * seconds - now);
        throw new HttpError(429, 'Too many requests. Try again later.', {
          'retry-after': retryAfter.toString(),
        });
      }
    },
  };
}
