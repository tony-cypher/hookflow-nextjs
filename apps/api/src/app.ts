import { describeError } from '@hookflow/config/describe-error';
import type { SecretBox } from '@hookflow/config/secret-box';
import type { Db } from '@hookflow/db';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { Auth } from './auth.ts';
import { handleError } from './errors.ts';
import type { RateLimiter } from './rate-limit.ts';
import { apiKeyRoutes } from './routes/api-keys.ts';
import { auditLogRoutes } from './routes/audit-log.ts';
import { authRoutes } from './routes/auth.ts';
import { eventRoutes } from './routes/events.ts';
import { healthRoutes, type ReadinessChecks } from './routes/health.ts';
import { ingestRoutes } from './routes/ingest.ts';
import { projectRoutes } from './routes/projects.ts';
import { sourceRoutes } from './routes/sources.ts';

export interface AppOptions {
  db: Db;
  auth: Auth;
  webUrl: string;
  /** Public address that providers send webhooks to. */
  ingestUrl: string;
  secretBox: SecretBox;
  retentionDays: number;
  limiter: RateLimiter;
  /** True behind one reverse proxy, which passes on the visitor's address. */
  behindProxy?: boolean;
  checks: ReadinessChecks;
  logLevel: string;
  logStream?: { write(line: string): void };
}

export function buildApp(options: AppOptions): FastifyInstance {
  const { db, auth, webUrl, ingestUrl, secretBox, retentionDays } = options;
  const { limiter, checks, logLevel, logStream } = options;
  const access = { auth, db, webUrl, limiter };
  const app = Fastify({
    // Trusts one proxy only. Trusting all of them would let visitors make up their address.
    trustProxy: (_address, hop) => options.behindProxy === true && hop === 0,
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
  authRoutes(app, { auth, webUrl, limiter });
  projectRoutes(app, access);
  apiKeyRoutes(app, access);
  sourceRoutes(app, { ...access, ingestUrl, secretBox });
  eventRoutes(app, { ...access, secretBox, retentionDays });
  auditLogRoutes(app, access);
  ingestRoutes(app, { db, secretBox, limiter });
  return app;
}
