import { expect, test } from 'vitest';
import { loadConfig } from '../src/index.ts';

const valid = {
  DATABASE_URL: 'postgres://user:hunter2@localhost:5433/hookflow',
  REDIS_URL: 'redis://localhost:6379',
};

test('applies defaults and converts the port to a number', () => {
  expect(loadConfig(valid)).toMatchObject({ API_PORT: 4000, LOG_LEVEL: 'info' });
  expect(loadConfig({ ...valid, API_PORT: '8080' }).API_PORT).toBe(8080);
});

test('names every bad variable without leaking its value', () => {
  const load = () => loadConfig({ DATABASE_URL: 'mysql://user:hunter2@localhost/db' });
  expect(load).toThrow(/DATABASE_URL, REDIS_URL/);
  expect(load).not.toThrow(/hunter2/);
});
