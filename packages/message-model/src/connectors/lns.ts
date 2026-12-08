import { randomUUID } from 'node:crypto'
import { InvalidPayloadError } from '../errors.ts'
import { flattenMeasurements } from '../measurements.ts'
import type { LorawanGatewayReception, NormalizedMessage } from '../message.ts'

/**
 * Format standard SinusIoT pour une trame LoRaWAN montante envoyée par un
 * serveur réseau autre que le ChirpStack de la plateforme (TTN, serveur de
 * TP, passerelle autonome avec serveur intégré).
 *
 * ```json
 * {
 *   "devEui": "a84041000181c2e1",
 *   "time": "2027-01-15T08:00:00Z",
 *   "messageId": "identifiant unique de la trame, facultatif",
 *   "fCnt": 42,
 *   "fPort": 2,
 *   "data": "AQIDBA==",
 *   "object": { "temperature": 21.5 },
 *   "rxInfo": [{ "gatewayId": "0016c001ff10a235", "rssi": -87, "snr": 7.5 }],
 *   "txInfo": { "frequency": 868100000, "spreadingFactor": 7, "dataRate": 5 }
 * }
 * ```
 *
 * `object` porte les valeurs décodées par le serveur réseau ; `data` (charge
 * utile brute en base64) est conservée telle quelle.
 */
export interface LnsUplinkPayload {
  devEui: string
  time?: string
  messageId?: string
  fCnt?: number
  fPort?: number
  data?: string
  object?: Record<string, unknown>
  rxInfo?: Array<{ gatewayId?: string; rssi?: number; snr?: number }>
  txInfo?: { frequency?: number; spreadingFactor?: number; dataRate?: number }
}

export const LNS_SOURCE = 'lns'

const num = (v: unknown, field: string): number | undefined => {
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new InvalidPayloadError(`${field} : nombre attendu`)
  }
  return v
}

export function fromLnsUplink(input: unknown, receivedAt: Date = new Date()): NormalizedMessage {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new InvalidPayloadError('trame absente ou non objet')
  }
  const p = input as Partial<LnsUplinkPayload>

  const devEui = typeof p.devEui === 'string' ? p.devEui.toLowerCase() : ''
  if (!/^[0-9a-f]{16}$/.test(devEui)) {
    throw new InvalidPayloadError('devEui manquant ou mal formé (16 caractères hexadécimaux)')
  }
  if (
    p.data !== undefined &&
    (typeof p.data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(p.data))
  ) {
    throw new InvalidPayloadError('data : base64 attendu')
  }
  if (
    p.object !== undefined &&
    (p.object === null || typeof p.object !== 'object' || Array.isArray(p.object))
  ) {
    throw new InvalidPayloadError('object : objet JSON attendu')
  }
  if (p.object === undefined && p.data === undefined) {
    throw new InvalidPayloadError('ni object (valeurs décodées) ni data (charge utile)')
  }
  if (
    p.messageId !== undefined &&
    (typeof p.messageId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(p.messageId))
  ) {
    throw new InvalidPayloadError('messageId mal formé')
  }
  const observed = p.time ? new Date(p.time) : receivedAt
  if (Number.isNaN(observed.getTime())) {
    throw new InvalidPayloadError(`horodatage invalide : ${p.time}`)
  }
  if (p.rxInfo !== undefined && !Array.isArray(p.rxInfo)) {
    throw new InvalidPayloadError('rxInfo : liste attendue')
  }
  const gateways: LorawanGatewayReception[] = (p.rxInfo ?? [])
    .filter((rx) => rx && typeof rx.gatewayId === 'string')
    .map((rx) => ({
      gatewayId: (rx.gatewayId as string).toLowerCase(),
      rssi: num(rx.rssi, 'rxInfo.rssi'),
      snr: num(rx.snr, 'rxInfo.snr'),
    }))

  // Sans messageId, le compteur de trames sert à éliminer les doublons
  // (même trame reçue deux fois) ; à défaut, chaque envoi est unique.
  const dedup =
    p.messageId ?? (p.fCnt !== undefined ? `${observed.getTime()}:${p.fCnt}` : randomUUID())

  return {
    id: `${LNS_SOURCE}:${devEui}:${dedup}`,
    device: { source: LNS_SOURCE, externalId: devEui },
    observedAt: observed.toISOString(),
    receivedAt: receivedAt.toISOString(),
    measurements: flattenMeasurements(p.object),
    rawPayload: p.data,
    transport: {
      protocol: 'lorawan',
      devEui,
      fCnt: num(p.fCnt, 'fCnt'),
      fPort: num(p.fPort, 'fPort'),
      dataRate: num(p.txInfo?.dataRate, 'txInfo.dataRate'),
      spreadingFactor: num(p.txInfo?.spreadingFactor, 'txInfo.spreadingFactor'),
      frequencyHz: num(p.txInfo?.frequency, 'txInfo.frequency'),
      gateways,
    },
  }
}
