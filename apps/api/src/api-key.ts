import { createHash, randomBytes } from 'node:crypto';

const PREFIX_LENGTH = 10;

/**
 * A fast hash is safe here because keys carry 256 random bits. Guessing one is infeasible,
 * unlike a password.
 */
export const hashApiKey = (key: string) => createHash('sha256').update(key).digest('hex');

export function generateApiKey() {
  const key = `hf_${randomBytes(32).toString('base64url')}`;
  return { key, prefix: key.slice(0, PREFIX_LENGTH), keyHash: hashApiKey(key) };
}
