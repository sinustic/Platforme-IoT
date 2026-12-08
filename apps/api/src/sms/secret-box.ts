import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';

/**
 * Chiffrement des secrets stockés en base (identifiants des fournisseurs SMS
 * des locataires) : AES-256-GCM, clé dérivée de SECRETS_KEY.
 * Format : `v1.<iv>.<tag>.<chiffré>` en base64url.
 */
function key(): Buffer {
  const secret = process.env.SECRETS_KEY ?? process.env.JWT_SECRET;
  if (!secret || secret.length < 32)
    throw new Error(
      'SECRETS_KEY (32 caractères minimum) requise pour chiffrer les secrets',
    );
  return createHash('sha256').update(`sinusiot-secrets:${secret}`).digest();
}

export function seal(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const b = (x: Buffer) => x.toString('base64url');
  return `v1.${b(iv)}.${b(cipher.getAuthTag())}.${b(data)}`;
}

export function open(sealed: string): string {
  const [v, iv, tag, data] = sealed.split('.');
  if (v !== 'v1' || !iv || !tag || data === undefined)
    throw new Error('secret chiffré illisible');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key(),
    Buffer.from(iv, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(data, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

/** Masque un secret : seuls les 4 derniers caractères restent visibles. */
export function mask(secret: string | undefined): string | null {
  if (!secret) return null;
  return secret.length <= 8 ? '••••' : `••••${secret.slice(-4)}`;
}
