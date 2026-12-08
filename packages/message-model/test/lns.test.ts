import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fromLnsUplink, InvalidPayloadError } from '../src/index.ts'

const receivedAt = new Date('2027-01-15T08:00:01.000Z')

test('convertit une trame au format standard', () => {
  const msg = fromLnsUplink(
    {
      devEui: 'A84041000181C2E1',
      time: '2027-01-15T07:59:59Z',
      fCnt: 42,
      fPort: 2,
      data: 'AQIDBA==',
      object: { temperature: 21.5, battery: { voltage: 3.6 } },
      rxInfo: [{ gatewayId: '0016C001FF10A235', rssi: -87, snr: 7.5 }],
      txInfo: { frequency: 868100000, spreadingFactor: 7, dataRate: 5 },
    },
    receivedAt
  )
  assert.equal(msg.id, `lns:a84041000181c2e1:${Date.parse('2027-01-15T07:59:59Z')}:42`)
  assert.deepEqual(msg.device, {
    source: 'lns',
    externalId: 'a84041000181c2e1',
  })
  assert.equal(msg.observedAt, '2027-01-15T07:59:59.000Z')
  assert.equal(msg.rawPayload, 'AQIDBA==')
  assert.deepEqual(msg.measurements, [
    { name: 'temperature', value: 21.5 },
    { name: 'battery.voltage', value: 3.6 },
  ])
  assert.deepEqual(msg.transport, {
    protocol: 'lorawan',
    devEui: 'a84041000181c2e1',
    fCnt: 42,
    fPort: 2,
    dataRate: 5,
    spreadingFactor: 7,
    frequencyHz: 868100000,
    gateways: [{ gatewayId: '0016c001ff10a235', rssi: -87, snr: 7.5 }],
  })
})

test('utilise messageId pour éliminer les doublons', () => {
  const a = fromLnsUplink({
    devEui: 'a84041000181c2e1',
    messageId: 'up-7',
    object: { t: 1 },
  })
  assert.equal(a.id, 'lns:a84041000181c2e1:up-7')
  const b = fromLnsUplink({ devEui: 'a84041000181c2e1', data: 'AA==' }, receivedAt)
  const c = fromLnsUplink({ devEui: 'a84041000181c2e1', data: 'AA==' }, receivedAt)
  assert.notEqual(b.id, c.id)
  assert.deepEqual(b.measurements, [])
})

test('rejette les trames invalides', () => {
  const bad = [
    null,
    [],
    { object: { t: 1 } },
    { devEui: 'abc', object: { t: 1 } },
    { devEui: 'a84041000181c2e1' },
    { devEui: 'a84041000181c2e1', data: 'pas du base64 !' },
    { devEui: 'a84041000181c2e1', object: [1] },
    { devEui: 'a84041000181c2e1', object: { t: 1 }, time: 'hier' },
    { devEui: 'a84041000181c2e1', object: { t: 1 }, fCnt: '3' },
    { devEui: 'a84041000181c2e1', object: { t: 1 }, rxInfo: {} },
    { devEui: 'a84041000181c2e1', object: { t: 1 }, messageId: 'a b' },
  ]
  for (const b of bad) assert.throws(() => fromLnsUplink(b), InvalidPayloadError, JSON.stringify(b))
})
