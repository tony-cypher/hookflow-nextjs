import { createAppDb } from '@hookflow/db';
import { afterEach, expect, test, vi } from 'vitest';
import { buildApp } from '../src/app.ts';
import { createAuth } from '../src/auth.ts';
import { createSecretBox } from '@hookflow/config/secret-box';

afterEach(() => vi.restoreAllMocks());

test('a database outage answers 500 and logs no secrets', async () => {
  const written: unknown[] = [];
  for (const method of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => void written.push(...args));
  }
  const webUrl = 'http://localhost:3000';
  const db = createAppDb('postgres://nobody:secret-db-password@127.0.0.1:1/none');
  const secret = 'test-secret-that-is-long-enough-to-use';
  const app = buildApp({
    db,
    auth: createAuth({ db, webUrl, secret, sendEmail: () => Promise.resolve() }),
    webUrl,
    ingestUrl: 'https://in.hookflow.test',
    secretBox: createSecretBox(Buffer.alloc(32)),
    limiter: { check: () => Promise.resolve() },
    retentionDays: 30,
    checks: {},
    logLevel: 'info',
    logStream: { write: (line) => void written.push(line) },
  });

  const ingest = await app.inject({ method: 'POST', url: '/in/secret-token', payload: {} });
  const signIn = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    headers: { origin: webUrl },
    payload: { email: 'secret-person@example.com', password: 'secret-password' },
  });
  await app.close();

  expect([ingest.statusCode, signIn.statusCode]).toEqual([500, 500]);
  const output = written
    .map((item) => (item instanceof Error ? `${item.stack} ${JSON.stringify(item)}` : String(item)))
    .join('\n');
  expect(output).toContain('Database query failed');
  expect(output.match(/secret-[\w@.-]+/g)).toBeNull();
});
