import { setTimeout as sleep } from 'node:timers/promises';
import { loadConfig } from '@hookflow/config';
import { describeError } from '@hookflow/config/describe-error';
import { createSecretBox } from '@hookflow/config/secret-box';
import { createOwnerDb } from '@hookflow/db';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import { cleanUp } from './clean-up.ts';
import { deliver } from './deliver.ts';
import { createPublisher, createWorker } from './queue.ts';
import { publishDue } from './relay.ts';
import { createSender } from './send.ts';

const IDLE_MS = 500;
const BUSY_MS = 50;
/** Longer than most requests, so freed slots are refilled quickly while there is a backlog. */
const STAY_BUSY_MS = 2_000;
const AFTER_ERROR_MS = 5_000;
const CLEAN_UP_EVERY_MS = 60 * 60 * 1000;

const config = loadConfig([
  'DATABASE_URL',
  'REDIS_URL',
  'ENCRYPTION_KEY',
  'ALLOW_PRIVATE_DESTINATIONS',
  'EVENT_RETENTION_DAYS',
  'LOG_LEVEL',
]);
const log = pino({ level: config.LOG_LEVEL, serializers: { err: describeError } });
const db = createOwnerDb(config.DATABASE_URL);
const sender = createSender({ allowPrivate: config.ALLOW_PRIVATE_DESTINATIONS });
const secretBox = createSecretBox(config.ENCRYPTION_KEY);

// BullMQ needs unlimited retries here, so workers wait out a Redis outage instead of crashing.
const workerRedis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
// Publishing has to fail fast, because it holds a database transaction open.
const publisherRedis = new Redis(config.REDIS_URL, {
  enableOfflineQueue: false,
  maxRetriesPerRequest: 1,
});

const worker = createWorker(workerRedis, async (job) => {
  const outcome = await deliver({ db, secretBox, send: sender.send }, job);
  log.info({ deliveryId: job.deliveryId, outcome }, 'Delivery attempt finished');
});
const { queue, publish } = createPublisher(publisherRedis);

worker.on('ready', () => log.info('Worker ready'));
worker.on('failed', (job, err) =>
  log.error({ err, deliveryId: job?.data.deliveryId }, 'Delivery attempt could not be recorded'),
);
const logConnectionProblem = (err: Error) => log.warn({ err }, 'Queue connection problem');
worker.on('error', logConnectionProblem);
queue.on('error', logConnectionProblem);
workerRedis.on('error', logConnectionProblem);
publisherRedis.on('error', logConnectionProblem);
if (config.ALLOW_PRIVATE_DESTINATIONS) {
  log.warn('Deliveries may reach private addresses. Do not use this setting in production.');
}

const stop = new AbortController();

async function relay() {
  let lastPublished = -Infinity;
  while (!stop.signal.aborted) {
    let pause = IDLE_MS;
    try {
      if ((await publishDue(db, publish)) > 0) lastPublished = performance.now();
      if (performance.now() - lastPublished < STAY_BUSY_MS) pause = BUSY_MS;
    } catch (err) {
      pause = AFTER_ERROR_MS;
      log.error({ err }, 'Could not queue deliveries. Trying again.');
    }
    await sleep(pause, undefined, { signal: stop.signal }).catch(() => {});
  }
}
const relaying = relay();

async function cleanUpRegularly() {
  while (!stop.signal.aborted) {
    try {
      const deletedEvents = await cleanUp(db, config.EVENT_RETENTION_DAYS);
      log.info({ deletedEvents }, 'Deleted old data');
    } catch (err) {
      log.error({ err }, 'Could not delete old data. Trying again in an hour.');
    }
    await sleep(CLEAN_UP_EVERY_MS, undefined, { signal: stop.signal }).catch(() => {});
  }
}
const cleaning = cleanUpRegularly();

async function shutdown() {
  log.info('Finishing active deliveries before shutdown');
  stop.abort();
  await Promise.all([relaying, cleaning]);
  await worker.close();
  await queue.close();
  await sender.close();
  workerRedis.disconnect();
  publisherRedis.disconnect();
  await db.$client.end();
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void shutdown());
}
