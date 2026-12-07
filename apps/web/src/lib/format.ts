import type { MeasurementValue } from './types'

const number = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 })
const dateTime = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })
const relative = new Intl.RelativeTimeFormat('fr-FR', { numeric: 'auto' })

export function formatValue(value: MeasurementValue): string {
  if (value === null) return '—'
  if (typeof value === 'number') return number.format(value)
  if (typeof value === 'boolean') return value ? 'oui' : 'non'
  return value
}

export function formatNumber(value: number, digits = 2): string {
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: digits }).format(value)
}

export function formatDateTime(iso: string): string {
  return dateTime.format(new Date(iso))
}

/** « il y a 5 minutes », « hier »… */
export function formatAgo(iso: string, now = Date.now()): string {
  const seconds = Math.round((new Date(iso).getTime() - now) / 1000)
  const abs = Math.abs(seconds)
  if (abs < 60) return 'à l’instant'
  if (abs < 3600) return relative.format(Math.round(seconds / 60), 'minute')
  if (abs < 86400) return relative.format(Math.round(seconds / 3600), 'hour')
  if (abs < 86400 * 30) return relative.format(Math.round(seconds / 86400), 'day')
  return dateTime.format(new Date(iso))
}

/** Rend lisible un nom de mesure technique : `battery.voltage` → « battery · voltage ». */
export function measurementLabel(name: string): string {
  return name.replace(/[._]/g, ' ')
}
