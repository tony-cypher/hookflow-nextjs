import { describeError } from '@hookflow/config/describe-error';
import type { Db } from '@hookflow/db';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { Auth } from './auth.ts';
import { handleError } from './errors.ts';
import { apiKeyRoutes } from './routes/api-keys.ts';
import { authRoutes } from './routes/auth.ts';
import { eventRoutes } from './routes/events.ts';
import { healthRoutes, type ReadinessChecks } from './routes/health.ts';
import { ingestRoutes } from './routes/ingest.ts';
import { projectRoutes } from './routes/projects.ts';
import { sourceRoutes } from './routes/sources.ts';
import type { SecretBox } from '@hookflow/config/secret-box';

export interface AppOptions {
  db: Db;
  auth: Auth;
  webUrl: string;
  /** Public address that providers send webhooks to. */
  ingestUrl: string;
  secretBox: SecretBox;
  checks: ReadinessChecks;
  logLevel: string;
  logStream?: { write(line: string): void };
}

export function buildApp(options: AppOptions): FastifyInstance {
  const { db, auth, webUrl, ingestUrl, secretBox, checks, logLevel, logStream } = options;
  const app = Fastify({
    logger: {
      level: logLevel,
      ...(logStream && { stream: logStream }),
      serializers: {
        err: describeError,
        // URLs can contain secrets, such as password reset tokens, so log the route instead.
        req: (request: FastifyRequest) => ({
          method: request.method,
          route: request.routeOptions.url,
        }),
      },
    },
  });
  app.setErrorHandler(handleError);
  healthRoutes(app, checks);
  authRoutes(app, auth, webUrl);
  projectRoutes(app, { auth, db, webUrl });
  apiKeyRoutes(app, { auth, db, webUrl });
  sourceRoutes(app, { auth, db, webUrl, ingestUrl, secretBox });
  eventRoutes(app, { auth, db, webUrl });
  ingestRoutes(app, { db, secretBox });
  return app;
}
