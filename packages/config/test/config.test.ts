import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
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

test('refuses to start in production with settings that are only safe locally', () => {
  const names = ['AUTH_SECRET', 'ENCRYPTION_KEY', 'ALLOW_PRIVATE_DESTINATIONS', 'WEB_URL'] as const;
  const example = parseEnv(readFileSync(new URL('../../../.env.example', import.meta.url), 'utf8'));
  const env = { ...example, ALLOW_PRIVATE_DESTINATIONS: 'true', WEB_URL: 'http://example.com' };
  expect(() => loadConfig([...names], env)).not.toThrow();
  expect(() => loadConfig([...names], { ...env, NODE_ENV: 'production' })).toThrow(
    'Not safe in production: AUTH_SECRET, ENCRYPTION_KEY, ALLOW_PRIVATE_DESTINATIONS, WEB_URL',
  );
  const safe = {
    NODE_ENV: 'production',
    AUTH_SECRET: 'x'.repeat(32),
    ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
    WEB_URL: 'https://example.com',
  };
  expect(() => loadConfig([...names], safe)).not.toThrow();
});
