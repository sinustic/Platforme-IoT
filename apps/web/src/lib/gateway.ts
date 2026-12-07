import type { GatewayState } from './types'

export const GATEWAY_STATE_LABEL: Record<GatewayState, string> = {
  ONLINE: 'En ligne',
  OFFLINE: 'Hors ligne',
  NEVER_SEEN: 'Jamais vue',
}

/** Durée écoulée lisible : « 4 min », « 2 h 05 », « 3 j 4 h ». */
export function formatDuration(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000))
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h} h ${String(min % 60).padStart(2, '0')}`
  const d = Math.floor(h / 24)
  return h % 24 ? `${d} j ${h % 24} h` : `${d} j`
}

/** Libellé d'un facteur d'étalement LoRa. */
export const sfLabel = (sf: number | null) => (sf === null ? 'Inconnu' : `SF${sf}`)

/** Niveaux moyens d'une passerelle ou d'un objet, au format attendu par l'indicateur de signal. */
export const gatewaySignal = (s: { rssi: number | null; snr: number | null }) => ({
  protocol: 'lorawan',
  rssi: s.rssi,
  snr: s.snr,
  gateways: null,
  spreadingFactor: null,
})
