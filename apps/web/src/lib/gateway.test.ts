import { describe, expect, it } from 'vitest'
import { formatDuration, sfLabel } from './gateway'

describe('formatDuration', () => {
  it('arrondit à la minute et passe aux heures puis aux jours', () => {
    expect(formatDuration(10_000)).toBe('1 min')
    expect(formatDuration(47 * 60_000)).toBe('47 min')
    expect(formatDuration(125 * 60_000)).toBe('2 h 05')
    expect(formatDuration(50 * 3600_000)).toBe('2 j 2 h')
  })
  it('nomme les facteurs d’étalement', () => {
    expect(sfLabel(7)).toBe('SF7')
    expect(sfLabel(null)).toBe('Inconnu')
  })
})
