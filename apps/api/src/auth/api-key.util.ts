import { createHash, randomBytes } from 'node:crypto';

export const API_KEY_PREFIX = 'siot_';

/** Génère une clé API : seule son empreinte SHA-256 est stockée. */
export function generateApiKey(): {
  key: string;
  prefix: string;
  keyHash: string;
} {
  const key = API_KEY_PREFIX + randomBytes(32).toString('base64url');
  return { key, prefix: key.slice(0, 12), keyHash: hashApiKey(key) };
}

export function hashApiKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}
