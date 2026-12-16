import { loadConfig } from '@hookflow/config';
import { createDb } from '@hookflow/db';
import { Redis } from 'ioredis';
import { buildApp } from './app.ts';

const config = loadConfig();
const db = createDb(config.DATABASE_URL);
// Fail fast instead of queueing commands in memory while Redis is down.
const redis = new Redis(config.REDIS_URL, { enableOfflineQueue: false, maxRetriesPerRequest: 1 });

const app = buildApp({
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
