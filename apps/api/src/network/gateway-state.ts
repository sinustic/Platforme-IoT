import type { GatewayState } from '../generated/prisma/client.js';

/** Délai sans nouvelles après lequel une passerelle est hors ligne (défaut : 3 min). */
export function offlineAfterMs(): number {
  const s = Number(process.env.GATEWAY_OFFLINE_AFTER_S ?? 180);
  return (Number.isFinite(s) && s >= 60 ? s : 180) * 1000;
}

/**
 * État d'une passerelle d'après sa dernière activité. Une passerelle envoie
 * ses statistiques toutes les 30 s : au-delà du délai, elle est hors ligne.
 */
export function gatewayState(
  lastSeenAt: Date | null,
  now: Date,
  offlineAfter: number,
): GatewayState {
  if (!lastSeenAt) return 'NEVER_SEEN';
  return now.getTime() - lastSeenAt.getTime() > offlineAfter
    ? 'OFFLINE'
    : 'ONLINE';
}

/** Durée lisible en français : « 4 min », « 2 h 05 », « 3 j 4 h ». */
export function formatDuration(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ${String(min % 60).padStart(2, '0')}`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} j ${h % 24} h` : `${d} j`;
}

const hhmm = (d: Date) =>
  d.toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: process.env.DISPLAY_TIMEZONE ?? 'Africa/Porto-Novo',
  });

export function offlineText(
  gw: { id: string; name: string },
  lastSeenAt: Date,
): string {
  return `[SinusIoT] Réseau : passerelle ${gw.name} (${gw.id}) hors ligne, dernier signe à ${hhmm(lastSeenAt)}.`;
}

export function backOnlineText(
  gw: { id: string; name: string },
  downForMs: number,
): string {
  return `[SinusIoT] Réseau : passerelle ${gw.name} (${gw.id}) de nouveau en ligne après ${formatDuration(downForMs)}.`;
}
