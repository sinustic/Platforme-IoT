import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export function newWebhookSecret(): string {
  return `whsec_${randomBytes(24).toString('base64url')}`;
}

/**
 * Signature d'un envoi : HMAC-SHA256 de `<horodatage>.<corps>` avec le
 * secret du webhook, en hexadécimal. Le destinataire la recalcule et refuse
 * un horodatage trop ancien (rejeu).
 */
export function sign(secret: string, timestamp: number, body: string): string {
  return createHmac('sha256', secret)
    .update(`${timestamp}.${body}`)
    .digest('hex');
}

export function verify(
  secret: string,
  timestamp: number,
  body: string,
  signature: string,
): boolean {
  const expected = Buffer.from(`sha256=${sign(secret, timestamp, body)}`);
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Délai avant la tentative suivante, après `attempts` échecs ; null = abandon. */
export const RETRY_DELAYS_S = [30, 120, 600, 3600, 6 * 3600];
export function nextDelayMs(attempts: number): number | null {
  const s = RETRY_DELAYS_S[attempts - 1];
  return s === undefined ? null : s * 1000;
}
