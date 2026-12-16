import { loadConfig } from '@hookflow/config';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import { createSystemWorker } from './worker.ts';

const config = loadConfig(['REDIS_URL', 'LOG_LEVEL']);
const log = pino({ level: config.LOG_LEVEL });
// BullMQ needs unlimited retries, so workers wait out a Redis outage instead of crashing.
const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
const worker = createSystemWorker(connection);

worker.on('ready', () => log.info('Worker ready'));
worker.on('failed', (job, error) => log.error({ err: error, jobId: job?.id }, 'Job failed'));
worker.on('error', (error) => log.warn({ err: error }, 'Worker connection problem'));
connection.on('error', (error: Error) => log.warn({ err: error }, 'Redis connection problem'));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    log.info('Finishing active jobs before shutdown');
    void worker.close().then(() => connection.disconnect());
  });
}
