import { Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Job } from './relay.ts';

const QUEUE_NAME = 'deliveries';

export function createPublisher(connection: Redis, queueName = QUEUE_NAME) {
  const queue = new Queue<Job>(queueName, {
    connection,
    // Postgres keeps the history and decides about retries, so Redis can forget finished jobs.
    defaultJobOptions: { attempts: 1, removeOnComplete: true, removeOnFail: true },
  });
  return {
    queue,
    publish: (jobs: Job[]) =>
      queue.addBulk(jobs.map((data) => ({ name: 'deliver', data, opts: { jobId: data.leaseId } }))),
  };
}

export const createWorker = (
  connection: Redis,
  run: (job: Job) => Promise<unknown>,
  { concurrency = 50, queueName = QUEUE_NAME } = {},
) => new Worker<Job>(queueName, (job) => run(job.data), { connection, concurrency });
