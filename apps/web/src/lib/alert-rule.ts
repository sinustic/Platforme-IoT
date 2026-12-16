import { formatNumber, measurementLabel } from './format'
import type { AlertOperator, AlertRule } from './types'

export const OPERATOR_LABEL: Record<AlertOperator, string> = {
  gt: 'supérieure à',
  gte: 'supérieure ou égale à',
  lt: 'inférieure à',
  lte: 'inférieure ou égale à',
  outside: 'en dehors de la plage',
  between: 'dans la plage',
}

export const RANGE: AlertOperator[] = ['outside', 'between']

/** « 45 min », « 2 h », « 1 h 30 », « 1 j ». */
export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h < 24) return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`
  const d = Math.floor(h / 24)
  return h % 24 ? `${d} j ${h % 24} h` : `${d} j`
}

/** État tel que l'API le compare : « true »/« false » pour allumé/éteint. */
export function stateLabel(state: string): string {
  const s = state.trim().toLowerCase()
  if (['true', '1', 'on', 'oui', 'allumé', 'allume'].includes(s)) return 'allumé'
  if (['false', '0', 'off', 'non', 'éteint', 'eteint'].includes(s)) return 'éteint'
  return state
}

/** Condition d'une règle en une phrase. */
export function describeRule(r: AlertRule): string {
  if (r.kind === 'SILENCE') return `Aucun message depuis ${formatMinutes(r.silenceMinutes ?? 0)}`
  const m = measurementLabel(r.measurement ?? '')
  let text: string
  if (r.kind === 'STATE') {
    text = `${m} : ${stateLabel(r.stateValue ?? '')}`
  } else if (r.kind === 'RATE') {
    const t = r.threshold ?? 0
    const window = formatMinutes(r.windowMinutes ?? 60)
    text =
      r.operator === 'lt' || r.operator === 'lte'
        ? `${m} baisse de plus de ${formatNumber(Math.abs(t))} par heure (sur ${window})`
        : `${m} monte de plus de ${formatNumber(t)} par heure (sur ${window})`
  } else if (r.operator && RANGE.includes(r.operator)) {
    const [lo, hi] = [formatNumber(r.threshold ?? 0), formatNumber(r.thresholdHigh ?? 0)]
    text =
      r.operator === 'outside' ? `${m} hors de la plage ${lo} à ${hi}` : `${m} entre ${lo} et ${hi}`
  } else {
    text = `${m} ${OPERATOR_LABEL[r.operator ?? 'gt']} ${formatNumber(r.threshold ?? 0)}`
  }
  if (r.durationMinutes) text += `, pendant ${formatMinutes(r.durationMinutes)}`
  if (r.hysteresis) text += ` (marge de retour ${formatNumber(r.hysteresis)})`
  return text
}

/** Relances : « Relance toutes les 15 min, 3 fois ». */
export function describeRepeat(r: AlertRule): string | null {
  if (!r.repeatMinutes) return null
  return `Relance toutes les ${formatMinutes(r.repeatMinutes)}, ${r.maxRepeats} fois au plus`
}
