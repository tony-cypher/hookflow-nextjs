const FIRST_DELAY_MS = 30_000;
const GROWTH = 4;
const MAX_DELAY_MS = 12 * 60 * 60 * 1000;

/**
 * How long to wait after a failed attempt: about 30 seconds, 2 minutes, 8 minutes, 32 minutes,
 * 2 hours, 9 hours, then 12 hours. The default of 8 attempts spans about a day.
 *
 * Up to 20% is added or removed at random, so that after an outage the retries do not all arrive
 * together and cause the next one.
 */
export function retryDelay(failedAttempt: number, random = Math.random): number {
  const delay = Math.min(FIRST_DELAY_MS * GROWTH ** (failedAttempt - 1), MAX_DELAY_MS);
  return Math.round(delay * (0.8 + 0.4 * random()));
}
