import type { Device, DeviceOverview, MeasurementValue, Signal } from './types'

/** Au-delà de ce délai sans message, un objet est considéré muet. */
export const SILENT_AFTER_MS = 6 * 3600 * 1000

export type DeviceState = 'active' | 'silent' | 'never' | 'disabled'

export const STATE_LABEL: Record<DeviceState, string> = {
  active: 'Actif',
  silent: 'Muet',
  never: 'Jamais vu',
  disabled: 'Désactivé',
}

export function deviceState(
  device: Pick<Device, 'enabled' | 'lastSeenAt'>,
  now = Date.now(),
): DeviceState {
  if (!device.enabled) return 'disabled'
  if (!device.lastSeenAt) return 'never'
  return now - new Date(device.lastSeenAt).getTime() > SILENT_AFTER_MS ? 'silent' : 'active'
}

/** Part de fraîcheur de la dernière émission : 1 à l'instant, 0 au seuil « muet ». */
export function freshness(device: Device, now = Date.now()): number {
  if (!device.lastSeenAt) return 0
  const age = now - new Date(device.lastSeenAt).getTime()
  return Math.max(0, Math.min(1, 1 - age / SILENT_AFTER_MS))
}

export interface Battery {
  label: string
  low: boolean
}

/** Cherche une mesure de batterie parmi les noms usuels (tension, pourcentage, alerte). */
export function batteryOf(latest: DeviceOverview['latest']): Battery | null {
  const get = (re: RegExp): MeasurementValue | undefined =>
    Object.entries(latest).find(([name]) => re.test(name))?.[1].value
  const lowFlag = get(/^batt(ery)?[._]?low$/i) === true
  const percent = get(/^batt(ery)?([._]?(level|percent|pct))?$/i)
  if (typeof percent === 'number' && percent <= 100) {
    return { label: `${Math.round(percent)} %`, low: lowFlag || percent < 20 }
  }
  const voltage = get(/^batt(ery)?[._]?(voltage|volt|v)$/i)
  if (typeof voltage === 'number') {
    return { label: `${voltage.toFixed(2).replace('.', ',')} V`, low: lowFlag }
  }
  return lowFlag ? { label: 'faible', low: true } : null
}

export type SignalQuality = 'good' | 'fair' | 'weak'

/** Qualité de réception : marges usuelles en LoRaWAN (RSSI, SNR) et en cellulaire. */
export function signalQuality(signal: Signal | null): SignalQuality | null {
  if (!signal || signal.rssi === null) return null
  if (signal.protocol === 'lorawan' && signal.snr !== null) {
    if (signal.snr >= 0 && signal.rssi >= -110) return 'good'
    if (signal.snr >= -10) return 'fair'
    return 'weak'
  }
  if (signal.rssi >= -85) return 'good'
  if (signal.rssi >= -100) return 'fair'
  return 'weak'
}
