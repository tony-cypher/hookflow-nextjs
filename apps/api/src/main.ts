import { loadConfig } from '@hookflow/config';
import { createAppDb } from '@hookflow/db';
import { Redis } from 'ioredis';
import { buildApp } from './app.ts';
import { createAuth } from './auth.ts';
import { createMailer } from './email.ts';
import { createSecretBox } from '@hookflow/config/secret-box';

const config = loadConfig([
  'DATABASE_URL',
  'REDIS_URL',
  'API_HOST',
  'API_PORT',
  'LOG_LEVEL',
  'WEB_URL',
  'INGEST_URL',
  'AUTH_SECRET',
  'ENCRYPTION_KEY',
  'SMTP_URL',
  'EMAIL_FROM',
]);
const webUrl = new URL(config.WEB_URL).origin;
const db = createAppDb(config.DATABASE_URL);
// Fail fast instead of queueing commands in memory while Redis is down.
const redis = new Redis(config.REDIS_URL, { enableOfflineQueue: false, maxRetriesPerRequest: 1 });
const auth = createAuth({
  db,
  webUrl,
  secret: config.AUTH_SECRET,
  sendEmail: createMailer(config.SMTP_URL, config.EMAIL_FROM),
});

const app = buildApp({
  db,
  auth,
  webUrl,
  ingestUrl: new URL(config.INGEST_URL).origin,
  secretBox: createSecretBox(config.ENCRYPTION_KEY),
  logLevel: config.LOG_LEVEL,
  checks: {
    postgres: () => db.execute('select 1'),
    redis: () => redis.ping(),
  },
});

redis.on('error', (error: Error) => app.log.warn({ err: error }, 'Redis connection problem'));

app.addHook('onClose', async () => {
  redis.disconnect();
  await db.$client.end();
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close());
}

await app.listen({ port: config.API_PORT, host: config.API_HOST });
