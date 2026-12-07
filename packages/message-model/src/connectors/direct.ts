import { randomUUID } from 'node:crypto'
import { InvalidPayloadError } from '../errors.ts'
import { flattenMeasurements } from '../measurements.ts'
import type { NormalizedMessage } from '../message.ts'

/**
 * Format JSON accepté pour l'envoi direct, sans serveur réseau intermédiaire :
 * objets cellulaires (variante LTE/2G de la Nexus, NB-IoT), passerelles
 * industrielles, scripts.
 *
 * ```json
 * { "deviceId": "nexus-0042", "timestamp": "2027-01-15T08:00:00Z",
 *   "messageId": "optionnel", "measurements": { "temperature": 21.5 } }
 * ```
 */
export interface DirectJsonPayload {
  deviceId: string
  timestamp?: string
  messageId?: string
  measurements: Record<string, unknown>
}

export const DIRECT_SOURCE = 'direct'

export function fromDirectJson(
  input: unknown,
  protocol: 'mqtt' | 'http',
  receivedAt: Date = new Date()
): NormalizedMessage {
  if (input === null || typeof input !== 'object') {
    throw new InvalidPayloadError('corps JSON absent ou non objet')
  }
  const payload = input as Partial<DirectJsonPayload>

  if (typeof payload.deviceId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(payload.deviceId)) {
    throw new InvalidPayloadError('deviceId manquant ou mal formé')
  }
  const measurements = flattenMeasurements(payload.measurements)
  if (measurements.length === 0) {
    throw new InvalidPayloadError('aucune mesure exploitable')
  }

  const observed = payload.timestamp ? new Date(payload.timestamp) : receivedAt
  if (Number.isNaN(observed.getTime())) {
    throw new InvalidPayloadError(`horodatage invalide : ${payload.timestamp}`)
  }

  return {
    id: `${DIRECT_SOURCE}:${payload.deviceId}:${payload.messageId ?? randomUUID()}`,
    device: { source: DIRECT_SOURCE, externalId: payload.deviceId },
    observedAt: observed.toISOString(),
    receivedAt: receivedAt.toISOString(),
    measurements,
    transport: { protocol },
  }
}
