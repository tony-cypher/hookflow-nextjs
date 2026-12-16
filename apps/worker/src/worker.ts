import { Worker, type ConnectionOptions } from 'bullmq';

export const SYSTEM_QUEUE = 'system';

/**
 * Placeholder that proves the queue works end to end. The delivery worker replaces it in phase 4.
 */
export function createSystemWorker(connection: ConnectionOptions, queueName = SYSTEM_QUEUE) {
  return new Worker(
    queueName,
    (job) => {
      if (job.name !== 'ping') return Promise.reject(new Error(`Unknown job: ${job.name}`));
      return Promise.resolve('pong');
    },
    { connection },
  );
}
