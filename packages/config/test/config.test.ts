import { expect, test } from 'vitest';
import { loadConfig } from '../src/index.ts';

test('applies defaults and converts the port to a number', () => {
  expect(loadConfig(['API_PORT', 'LOG_LEVEL'], {})).toEqual({ API_PORT: 4000, LOG_LEVEL: 'info' });
  expect(loadConfig(['API_PORT'], { API_PORT: '8080' })).toEqual({ API_PORT: 8080 });
});

test('names every bad variable without leaking its value', () => {
  const load = () =>
    loadConfig(['DATABASE_URL', 'REDIS_URL'], {
      DATABASE_URL: 'mysql://user:hunter2@localhost/db',
    });
  expect(load).toThrow(/DATABASE_URL, REDIS_URL/);
  expect(load).not.toThrow(/hunter2/);
});

test('only checks the variables a process asks for', () => {
  const env = { DATABASE_URL: 'postgres://user:pass@localhost/db' };
  expect(loadConfig(['DATABASE_URL'], env)).toEqual(env);
});
