import { loadConfig } from '@hookflow/config';
import { createSecretBox } from '@hookflow/config/secret-box';
import { createAppDb } from '@hookflow/db';
import { Redis } from 'ioredis';
import { buildApp } from './app.ts';
import { createAuth } from './auth.ts';
import { createMailer } from './email.ts';
import { createRateLimiter } from './rate-limit.ts';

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
  'BEHIND_PROXY',
  'EVENT_RETENTION_DAYS',
  'SMTP_URL',
  'EMAIL_FROM',
]);
const webUrl = new URL(config.WEB_URL).origin;
const db = createAppDb(config.DATABASE_URL);
// Fail fast instead of queueing commands in memory while Redis is down.
const redis = new Redis(config.REDIS_URL, {
  enableOfflineQueue: false,
  maxRetriesPerRequest: 1,
  commandTimeout: 1_000,
});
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
  limiter: createRateLimiter(redis, (err) =>
    app.log.warn({ err }, 'Rate limits are off, because Redis does not answer'),
  ),
  retentionDays: config.EVENT_RETENTION_DAYS,
  behindProxy: config.BEHIND_PROXY,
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
