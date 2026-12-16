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
