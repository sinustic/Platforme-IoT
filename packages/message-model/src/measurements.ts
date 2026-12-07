import type { Measurement, MeasurementValue } from './message.ts'

const MAX_DEPTH = 4

function isMeasurementValue(value: unknown): value is MeasurementValue {
  return (
    (typeof value === 'number' && Number.isFinite(value)) ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  )
}

/**
 * Aplatit un objet décodé en liste de mesures.
 * `{ temperature: 21.5, battery: { voltage: 3.6 } }` donne
 * `temperature = 21.5` et `battery.voltage = 3.6`.
 * Les tableaux, les valeurs nulles et les nombres non finis sont ignorés.
 */
export function flattenMeasurements(decoded: unknown, prefix = '', depth = 0): Measurement[] {
  if (decoded === null || typeof decoded !== 'object' || Array.isArray(decoded)) return []
  if (depth > MAX_DEPTH) return []

  const out: Measurement[] = []
  for (const [key, value] of Object.entries(decoded)) {
    const name = prefix ? `${prefix}.${key}` : key
    if (isMeasurementValue(value)) {
      out.push({ name, value })
    } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      out.push(...flattenMeasurements(value, name, depth + 1))
    }
  }
  return out
}
