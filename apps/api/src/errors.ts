import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';

/** An answer chosen on purpose. Its message is shown to the caller. */
export class HttpError extends Error {
  statusCode: number;
  headers: Record<string, string>;

  constructor(statusCode: number, message: string, headers: Record<string, string> = {}) {
    super(message);
    this.statusCode = statusCode;
    this.headers = headers;
  }
}

export function handleError(
  error: FastifyError | HttpError | ZodError,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  if (error instanceof ZodError) {
    const fields = error.issues.map(({ path, message }) => ({ field: path.join('.'), message }));
    return reply.code(400).send({ error: 'Invalid request', fields });
  }
  const statusCode = error.statusCode ?? 500;
  if (error instanceof HttpError) {
    return reply.code(statusCode).headers(error.headers).send({ error: error.message });
  }
  if (statusCode < 500) return reply.code(statusCode).send({ error: error.message });

  // Database errors contain query parameters, so the details go to the log only.
  request.log.error({ err: error }, 'Request failed');
  return reply.code(500).send({ error: 'Something went wrong' });
}

/** True when a query failed because the named constraint rejected it. */
export function violates(error: unknown, constraint: string): boolean {
  const cause = error instanceof Error ? error.cause : undefined;
  return typeof cause === 'object' && cause !== null && 'constraint' in cause
    ? cause.constraint === constraint
    : false;
}
