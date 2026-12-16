import { randomUUID } from 'node:crypto';
import { Queue, QueueEvents, type Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createSystemWorker } from '../src/worker.ts';

// Needs Redis: run `pnpm services:up` first.
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
const queueName = `test-${randomUUID()}`;

let connection: Redis;
let queue: Queue;
let events: QueueEvents;
let worker: Worker;

beforeAll(async () => {
  const probe = new Redis(redisUrl, { lazyConnect: true, retryStrategy: () => null });
  probe.on('error', () => {});
  await probe.connect();
  probe.disconnect();

  connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
  queue = new Queue(queueName, { connection });
  events = new QueueEvents(queueName, { connection });
  await events.waitUntilReady();
  worker = createSystemWorker(connection, queueName);
});

afterAll(async () => {
  await worker?.close();
  await events?.close();
  await queue?.obliterate({ force: true });
  await queue?.close();
  connection?.disconnect();
});

test('a queued job is picked up and completed', async () => {
  const job = await queue.add('ping', {});
  await expect(job.waitUntilFinished(events, 5_000)).resolves.toBe('pong');
});

test('an unknown job fails instead of being silently dropped', async () => {
  const job = await queue.add('nope', {});
  await expect(job.waitUntilFinished(events, 5_000)).rejects.toThrow('Unknown job: nope');
});
