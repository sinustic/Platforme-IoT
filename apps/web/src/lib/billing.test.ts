import { describe, expect, it } from 'vitest'
import { currentMonth, formatFcfa, isMonthOver, monthLabel } from './billing'

describe('offres et usage', () => {
  it('écrit les montants en FCFA', () => {
    expect(formatFcfa(12600).replace(/\s/g, ' ')).toBe('12 600 FCFA')
  })

  it('nomme le mois et sait s’il est terminé', () => {
    expect(monthLabel('2026-12')).toBe('décembre 2026')
    const now = new Date('2026-12-16T10:00:00Z')
    expect(currentMonth(now)).toBe('2026-12')
    expect(isMonthOver('2026-11', now)).toBe(true)
    expect(isMonthOver('2026-12', now)).toBe(false)
  })
})
