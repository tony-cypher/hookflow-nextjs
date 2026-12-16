import { afterEach, expect, test } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { healthRoutes, type ReadinessChecks } from '../src/routes/health.ts';

let app: FastifyInstance;
const start = (checks: ReadinessChecks) => {
  app = Fastify();
  healthRoutes(app, checks, 20);
  return app;
};

afterEach(() => app.close());

test('is ready when every dependency answers', async () => {
  const response = await start({
    postgres: () => Promise.resolve(),
    redis: () => Promise.resolve(),
  }).inject('/health/ready');
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ status: 'ok', checks: { postgres: 'ok', redis: 'ok' } });
});

test('reports which dependency failed without exposing the error', async () => {
  const response = await start({
    postgres: () => Promise.resolve(),
    redis: () => Promise.reject(new Error('redis://:secret@host refused')),
  }).inject('/health/ready');
  expect(response.statusCode).toBe(503);
  expect(response.json()).toEqual({
    status: 'unavailable',
    checks: { postgres: 'ok', redis: 'unavailable' },
  });
  expect(response.body).not.toContain('secret');
});

test('does not hang when a dependency never answers', async () => {
  const response = await start({ postgres: () => new Promise(() => {}) }).inject('/health/ready');
  expect(response.statusCode).toBe(503);
});

test('stays live while dependencies are down', async () => {
  const response = await start({
    postgres: () => Promise.reject(new Error('down')),
  }).inject('/health/live');
  expect(response.statusCode).toBe(200);
});
