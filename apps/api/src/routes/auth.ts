import { fromNodeHeaders } from 'better-auth/node';
import type { FastifyInstance } from 'fastify';
import type { Auth } from '../auth.ts';

/** Hands /api/auth/* to Better Auth, which works with web-standard requests and responses. */
export function authRoutes(app: FastifyInstance, auth: Auth, webUrl: string) {
  app.route({
    method: ['GET', 'POST'],
    url: '/api/auth/*',
    handler: async (request, reply) => {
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
