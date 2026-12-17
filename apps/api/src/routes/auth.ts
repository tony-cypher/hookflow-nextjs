import { fromNodeHeaders } from 'better-auth/node';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Auth } from '../auth.ts';
import type { RateLimiter } from '../rate-limit.ts';

interface AuthContext {
  auth: Auth;
  webUrl: string;
  limiter: RateLimiter;
}

/** Hands /api/auth/* to Better Auth, which works with web-standard requests and responses. */
export function authRoutes(app: FastifyInstance, { auth, webUrl, limiter }: AuthContext) {
  app.route({
    method: ['GET', 'POST'],
    url: '/api/auth/*',
    handler: async (request, reply) => {
      if (request.method === 'POST') await limitPost(limiter, request);
      const headers = fromNodeHeaders(request.headers);
      headers.delete('content-length'); // The body is serialized again below.
      const response = await auth.handler(
        new Request(new URL(request.url, webUrl), {
          method: request.method,
          headers,
          ...(request.body ? { body: JSON.stringify(request.body) } : {}),
        }),
      );
      reply.code(response.status);
      response.headers.forEach((value, name) => void reply.header(name, value));
      return reply.send(response.body ? Buffer.from(await response.arrayBuffer()) : null);
    },
  });
}

const authParams = z.object({ '*': z.string() });
const recipientBody = z.object({ email: z.string() });

const SENDS_EMAIL = ['sign-up/email', 'request-password-reset', 'send-verification-email'];

async function limitPost(limiter: RateLimiter, { ip, params, body }: FastifyRequest) {
  const path = authParams.parse(params)['*'].replace(/\/+$/, '');
  if (path === 'sign-out') return;
  if (path === 'organization/invite-member') return limiter.check('invitations', ip);
  if (path.startsWith('organization/')) return;
  if (!SENDS_EMAIL.includes(path)) return limiter.check('credentials', ip);

  await limiter.check('emailsBySender', ip);
  const { data } = recipientBody.safeParse(body);
  if (data) await limiter.check('emailsByRecipient', data.email.trim().toLowerCase());
}
