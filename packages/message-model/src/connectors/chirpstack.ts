import { InvalidPayloadError } from '../errors.ts'
import { flattenMeasurements } from '../measurements.ts'
import type { LorawanGatewayReception, NormalizedMessage } from '../message.ts'

/**
 * Événement « up » de ChirpStack v4 (intégration MQTT ou HTTP, encodage JSON).
 * Seuls les champs utilisés par la plateforme sont typés.
 * Topic MQTT : `application/{applicationId}/device/{devEui}/event/up`.
 */
export interface ChirpstackUplinkEvent {
  deduplicationId?: string
  time?: string
  deviceInfo?: {
    tenantId?: string
    applicationId?: string
    deviceProfileName?: string
    deviceName?: string
    devEui?: string
  }
  dr?: number
  fCnt?: number
  fPort?: number
  data?: string
  object?: Record<string, unknown>
  rxInfo?: Array<{ gatewayId?: string; rssi?: number; snr?: number }>
  txInfo?: {
    frequency?: number
    modulation?: { lora?: { spreadingFactor?: number; bandwidth?: number } }
  }
}

export const CHIRPSTACK_SOURCE = 'chirpstack'

/**
 * Convertit un événement « up » ChirpStack en message normalisé.
 * @param receivedAt instant de réception par la plateforme (injecté pour les tests)
 */
export function fromChirpstackUplink(
  input: unknown,
  receivedAt: Date = new Date()
): NormalizedMessage {
  if (input === null || typeof input !== 'object') {
    throw new InvalidPayloadError('événement ChirpStack absent ou non objet')
  }
  const event = input as ChirpstackUplinkEvent

  const devEui = event.deviceInfo?.devEui?.toLowerCase()
  if (!devEui || !/^[0-9a-f]{16}$/.test(devEui)) {
    throw new InvalidPayloadError('deviceInfo.devEui manquant ou mal formé')
  }
  if (!event.deduplicationId) {
    throw new InvalidPayloadError('deduplicationId manquant')
  }

  const observed = event.time ? new Date(event.time) : receivedAt
  if (Number.isNaN(observed.getTime())) {
    throw new InvalidPayloadError(`horodatage invalide : ${event.time}`)
  }

  const gateways: LorawanGatewayReception[] = (event.rxInfo ?? [])
    .filter((rx) => typeof rx.gatewayId === 'string')
    .map((rx) => ({ gatewayId: rx.gatewayId as string, rssi: rx.rssi, snr: rx.snr }))

  return {
    id: `${CHIRPSTACK_SOURCE}:${event.deduplicationId}`,
    device: { source: CHIRPSTACK_SOURCE, externalId: devEui },
    observedAt: observed.toISOString(),
    receivedAt: receivedAt.toISOString(),
    measurements: flattenMeasurements(event.object),
    rawPayload: event.data,
    transport: {
      protocol: 'lorawan',
      devEui,
      fCnt: event.fCnt,
      fPort: event.fPort,
      dataRate: event.dr,
      spreadingFactor: event.txInfo?.modulation?.lora?.spreadingFactor,
      frequencyHz: event.txInfo?.frequency,
      gateways,
    },
  }
}
