import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

const BYTES_VERSION = 1;

/**
 * Encrypts with AES-256-GCM. `owner` is needed again to decrypt, so a value copied to another
 * tenant is useless.
 */
export interface SecretBox {
  encrypt(text: string, owner: string): string;
  decrypt(encrypted: string, owner: string): string;
  encryptBytes(bytes: Buffer, owner: string): Buffer;
  decryptBytes(encrypted: Buffer, owner: string): Buffer;
}

export function createSecretBox(key: Buffer): SecretBox {
  function seal(data: Buffer, owner: string): Buffer {
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH });
    cipher.setAAD(Buffer.from(owner));
    const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
  }

  function open(sealed: Buffer, owner: string): Buffer {
    const iv = sealed.subarray(0, IV_LENGTH);
    const tag = sealed.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH);
    const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH });
    decipher.setAAD(Buffer.from(owner));
    decipher.setAuthTag(tag);
    const data = sealed.subarray(IV_LENGTH + TAG_LENGTH);
    return Buffer.concat([decipher.update(data), decipher.final()]);
  }

  return {
    encrypt: (text, owner) => `v1.${seal(Buffer.from(text), owner).toString('base64')}`,
    decrypt(encrypted, owner) {
      const [version, payload] = encrypted.split('.');
      if (version !== 'v1' || !payload) throw new Error('Unknown secret format');
      return open(Buffer.from(payload, 'base64'), owner).toString('utf8');
    },
    encryptBytes: (bytes, owner) =>
      Buffer.concat([Buffer.from([BYTES_VERSION]), seal(bytes, owner)]),
    decryptBytes(encrypted, owner) {
      if (encrypted[0] !== BYTES_VERSION) throw new Error('Unknown data format');
      return open(encrypted.subarray(1), owner);
    },
  };
}

/** A new secret in the Standard Webhooks format: https://www.standardwebhooks.com */
export const generateSigningSecret = () => `whsec_${randomBytes(32).toString('base64')}`;
