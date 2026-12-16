import type { FastifyInstance } from 'fastify';

export type ReadinessChecks = Record<string, () => Promise<unknown>>;

export function healthRoutes(app: FastifyInstance, checks: ReadinessChecks, timeoutMs = 2_000) {
  // Liveness: the process is up. Must not touch dependencies, or an outage restarts the API.
  app.get('/health/live', () => ({ status: 'ok' }));

  // Readiness: the process can do useful work.
  app.get('/health/ready', async (request, reply) => {
    const results = await Promise.all(
      Object.entries(checks).map(async ([name, check]) => {
        try {
          await withTimeout(check(), timeoutMs);
          return [name, 'ok'] as const;
        } catch (error) {
          request.log.error({ err: error, check: name }, 'Readiness check failed');
          return [name, 'unavailable'] as const;
        }
      }),
    );
    const ready = results.every(([, status]) => status === 'ok');
    return reply
      .code(ready ? 200 : 503)
      .send({ status: ready ? 'ok' : 'unavailable', checks: Object.fromEntries(results) });
  });
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
