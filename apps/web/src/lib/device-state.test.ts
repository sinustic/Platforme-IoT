import { describe, expect, it } from 'vitest'
import { batteryOf, deviceState, freshness, signalQuality } from './device-state'
import type { Device } from './types'

const now = Date.parse('2027-01-15T12:00:00Z')
const device = (patch: Partial<Device>): Device => ({
  id: 'd',
  tenantId: 't',
  name: 'x',
  source: 'direct',
  externalId: 'x',
  enabled: true,
  latitude: null,
  longitude: null,
  lastSeenAt: null,
  isPublic: false,
  networkManaged: false,
  networkProfileId: null,
  joinEui: null,
  createdAt: '2027-01-01T00:00:00Z',
  ...patch,
})
const ago = (h: number) => new Date(now - h * 3600_000).toISOString()

describe('deviceState', () => {
  it('distingue actif, muet, jamais vu et désactivé', () => {
    expect(deviceState(device({ lastSeenAt: ago(1) }), now)).toBe('active')
    expect(deviceState(device({ lastSeenAt: ago(7) }), now)).toBe('silent')
    expect(deviceState(device({}), now)).toBe('never')
    expect(deviceState(device({ enabled: false, lastSeenAt: ago(1) }), now)).toBe('disabled')
  })

  it('vide la barre de fraîcheur jusqu’au seuil muet', () => {
    expect(freshness(device({ lastSeenAt: ago(0) }), now)).toBe(1)
    expect(freshness(device({ lastSeenAt: ago(3) }), now)).toBeCloseTo(0.5)
    expect(freshness(device({ lastSeenAt: ago(10) }), now)).toBe(0)
  })
})

describe('batteryOf', () => {
  const v = (value: number | boolean) => ({ value, time: ago(0) })
  it('lit une tension, un pourcentage ou une alerte', () => {
    expect(batteryOf({ 'battery.voltage': v(3.6) })).toEqual({ label: '3,60 V', low: false })
    expect(batteryOf({ 'battery.voltage': v(3.1), 'battery.low': v(true) })?.low).toBe(true)
    expect(batteryOf({ battery: v(15) })).toEqual({ label: '15 %', low: true })
    expect(batteryOf({ temperature: v(20) })).toBeNull()
  })
})

describe('signalQuality', () => {
  const lora = (rssi: number, snr: number) => ({
    protocol: 'lorawan',
    rssi,
    snr,
    gateways: 1,
    spreadingFactor: 9,
  })
  it('classe la réception LoRaWAN par SNR et RSSI', () => {
    expect(signalQuality(lora(-98, 7))).toBe('good')
    expect(signalQuality(lora(-112, -3))).toBe('fair')
    expect(signalQuality(lora(-118, -12))).toBe('weak')
    expect(signalQuality(null)).toBeNull()
  })
})
