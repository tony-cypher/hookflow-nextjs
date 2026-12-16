import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

export interface SecretBox {
  /** `owner` is needed again to decrypt, so a value copied to another tenant is useless. */
  encrypt(secret: string, owner: string): string;
  decrypt(encrypted: string, owner: string): string;
}

export function createSecretBox(key: Buffer): SecretBox {
  return {
    encrypt(secret, owner) {
      const iv = randomBytes(IV_LENGTH);
      const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH });
      cipher.setAAD(Buffer.from(owner));
      const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
      return `v1.${Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64')}`;
    },
    decrypt(encrypted, owner) {
      const [version, payload] = encrypted.split('.');
      if (version !== 'v1' || !payload) throw new Error('Unknown secret format');
      const bytes = Buffer.from(payload, 'base64');
      const iv = bytes.subarray(0, IV_LENGTH);
      const tag = bytes.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH);
      const data = bytes.subarray(IV_LENGTH + TAG_LENGTH);
      const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH });
      decipher.setAAD(Buffer.from(owner));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    },
  };
}

/** A new secret in the Standard Webhooks format: https://www.standardwebhooks.com */
export const generateSigningSecret = () => `whsec_${randomBytes(32).toString('base64')}`;
