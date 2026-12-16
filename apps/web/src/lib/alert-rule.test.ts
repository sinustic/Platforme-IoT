import { describe, expect, it } from 'vitest'
import { describeRepeat, describeRule, formatMinutes } from './alert-rule'
import type { AlertRule } from './types'

const base: AlertRule = {
  id: 'r',
  tenantId: 't',
  deviceId: null,
  device: null,
  name: 'Règle',
  kind: 'THRESHOLD',
  severity: 'WARNING',
  measurement: 'temperature',
  operator: 'gt',
  threshold: 8,
  thresholdHigh: null,
  windowMinutes: null,
  stateValue: null,
  durationMinutes: null,
  hysteresis: null,
  silenceMinutes: null,
  smsTo: [],
  emailTo: [],
  repeatMinutes: null,
  maxRepeats: 3,
  escalateSmsTo: [],
  lastTestAt: null,
  lastTestOk: null,
  enabled: true,
}

describe('description des règles', () => {
  it('écrit des durées courtes', () => {
    expect(formatMinutes(30)).toBe('30 min')
    expect(formatMinutes(90)).toBe('1 h 30')
    expect(formatMinutes(1440)).toBe('1 j')
  })

  it('décrit seuils, plages, vitesses, états et silences', () => {
    expect(describeRule(base)).toBe('temperature supérieure à 8')
    expect(
      describeRule({
        ...base,
        operator: 'outside',
        threshold: 2,
        thresholdHigh: 8,
        durationMinutes: 30,
        hysteresis: 0.5,
      }),
    ).toBe('temperature hors de la plage 2 à 8, pendant 30 min (marge de retour 0,5)')
    expect(
      describeRule({
        ...base,
        kind: 'RATE',
        measurement: 'niveau_cm',
        threshold: 20,
        windowMinutes: 60,
      }),
    ).toBe('niveau cm monte de plus de 20 par heure (sur 1 h)')
    expect(describeRule({ ...base, kind: 'STATE', measurement: 'fumee', stateValue: 'true' })).toBe(
      'fumee : allumé',
    )
    expect(describeRule({ ...base, kind: 'SILENCE', silenceMinutes: 360 })).toBe(
      'Aucun message depuis 6 h',
    )
  })

  it('décrit les relances', () => {
    expect(describeRepeat(base)).toBeNull()
    expect(describeRepeat({ ...base, repeatMinutes: 15, maxRepeats: 2 })).toBe(
      'Relance toutes les 15 min, 2 fois au plus',
    )
  })
})
