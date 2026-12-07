/**
 * Format de message normalisé.
 *
 * Toute donnée qui entre dans la plateforme, quel que soit son protocole
 * (LoRaWAN, cellulaire, MQTT ou HTTP direct), est convertie dans ce format
 * par un connecteur. Le stockage, les alertes, l'API et les tableaux de bord
 * ne connaissent que ce format.
 */

/** Valeur d'une mesure. */
export type MeasurementValue = number | string | boolean

/** Valeur datée d'une grandeur d'un objet. */
export interface Measurement {
  /** Nom de la grandeur, en snake_case ou chemin pointé (ex. `temperature`, `battery.voltage`). */
  name: string
  value: MeasurementValue
  /** Unité, si connue à l'entrée. Sinon le profil d'objet la fournit. */
  unit?: string
}

/** Protocoles d'entrée connus. */
export const PROTOCOLS = ['lorawan', 'cellular', 'mqtt', 'http'] as const
export type Protocol = (typeof PROTOCOLS)[number]

/** Réception d'une trame LoRaWAN par une passerelle. */
export interface LorawanGatewayReception {
  gatewayId: string
  rssi?: number
  snr?: number
}

export interface LorawanTransport {
  protocol: 'lorawan'
  devEui: string
  fCnt?: number
  fPort?: number
  dataRate?: number
  spreadingFactor?: number
  frequencyHz?: number
  gateways: LorawanGatewayReception[]
}

export interface CellularTransport {
  protocol: 'cellular'
  imei?: string
  operator?: string
  rssi?: number
}

export interface DirectTransport {
  protocol: 'mqtt' | 'http'
}

/** Métadonnées propres au protocole. Optionnelles pour le reste de la chaîne. */
export type TransportMetadata = LorawanTransport | CellularTransport | DirectTransport

/** Référence d'un objet telle que la source la connaît. */
export interface DeviceRef {
  /** Identifiant du connecteur source (ex. `chirpstack`, `direct`). */
  source: string
  /** Identifiant de l'objet chez la source (ex. DevEUI, IMEI, identifiant libre). */
  externalId: string
}

export interface NormalizedMessage {
  /** Identifiant unique du message, utilisé pour éliminer les doublons. */
  id: string
  device: DeviceRef
  /** Instant de la mesure (horodatage réseau ou objet), ISO 8601 UTC. */
  observedAt: string
  /** Instant de réception par la plateforme, ISO 8601 UTC. */
  receivedAt: string
  measurements: Measurement[]
  /** Charge utile brute en base64, conservée pour un re-décodage éventuel. */
  rawPayload?: string
  transport: TransportMetadata
}
