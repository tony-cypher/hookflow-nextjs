import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';

/** An answer chosen on purpose. Its message is shown to the caller. */
export class HttpError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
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
  if (error instanceof HttpError || statusCode < 500)
    return reply.code(statusCode).send({ error: error.message });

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

interface ErrorDescription {
  type: string;
  message: string;
  stack: string;
  [detail: string]: unknown;
}

/**
 * What may be logged about an error. Failed queries carry their values in the message, and those
 * can be session tokens, webhook addresses or customer data, so only the SQL is kept.
 */
export function describeError(error: unknown): ErrorDescription {
  if (!(error instanceof Error)) {
    return { type: typeof error, message: 'A value that is not an error was thrown', stack: '' };
  }
  const isQuery = 'query' in error && 'params' in error;
  return {
    type: error.constructor.name,
    message: isQuery ? 'Database query failed' : error.message,
    ...(isQuery && { query: error.query }),
    ...('code' in error && { code: error.code }),
    ...('constraint' in error && { constraint: error.constraint }),
    // The first lines of a stack repeat the message.
    stack: (error.stack ?? '')
      .split('\n')
      .filter((line) => line.startsWith('    at '))
      .join('\n'),
    ...(error.cause !== undefined && { cause: describeError(error.cause) }),
  };
}
