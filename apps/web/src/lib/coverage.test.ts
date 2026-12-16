import { describe, expect, it } from 'vitest'
import { formatDb, LEVELS, levelCounts, levelOf, type CoverageCell } from './coverage'

const cell = (rssi: number | null, snr: number | null): CoverageCell => ({
  row: 0,
  col: 0,
  bounds: { south: 0, west: 0, north: 0.001, east: 0.001 },
  center: { latitude: 0, longitude: 0 },
  samples: 1,
  gateways: 1,
  bestGateway: null,
  rssi: { best: rssi, median: rssi },
  snr: { best: snr, median: snr },
  lastAt: '2026-12-15T10:00:00Z',
})

describe('classes de couverture', () => {
  it('range le RSSI par paliers de 10 dB', () => {
    expect(levelOf(-85, 'rssi')!.label).toBe('≥ -90 dBm')
    expect(levelOf(-90, 'rssi')!.label).toBe('≥ -90 dBm')
    expect(levelOf(-90.1, 'rssi')!.label).toBe('-90 à -100')
    expect(levelOf(-119.9, 'rssi')!.label).toBe('-110 à -120')
    expect(levelOf(-125, 'rssi')!.label).toBe('< -120 dBm')
    expect(levelOf(null, 'rssi')).toBeNull()
  })

  it('range le SNR par paliers de 5 dB', () => {
    expect(levelOf(7, 'snr')!.label).toBe('≥ 5 dB')
    expect(levelOf(0, 'snr')!.label).toBe('0 à 5')
    expect(levelOf(-12, 'snr')!.label).toBe('< -10 dB')
  })

  it('compte les mailles par classe', () => {
    const cells = [cell(-80, 8), cell(-85, 6), cell(-115, -7), cell(null, null)]
    expect(levelCounts(cells, 'rssi')).toEqual([2, 0, 0, 1, 0])
    expect(levelCounts(cells, 'snr')).toEqual([2, 0, 0, 1, 0])
    expect(LEVELS.rssi).toHaveLength(5)
  })

  it('écrit les niveaux en français', () => {
    expect(formatDb(-112.5, 'dBm')).toMatch(/^[-−]112,5 dBm$/)
    expect(formatDb(null, 'dB')).toBe('—')
  })
})
