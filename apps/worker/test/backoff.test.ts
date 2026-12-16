import { expect, test } from 'vitest';
import { retryDelay } from '../src/backoff.ts';

test('waits longer after each failure, up to 12 hours', () => {
  const minutes = [1, 2, 3, 4, 5, 6, 7, 20].map((n) => retryDelay(n, () => 0.5) / 60_000);
  expect(minutes).toEqual([0.5, 2, 8, 32, 128, 512, 720, 720]);
});

test('spreads retries by up to 20% either way', () => {
  expect(retryDelay(1, () => 0)).toBe(24_000);
  expect(retryDelay(1, () => 1)).toBe(36_000);
});
