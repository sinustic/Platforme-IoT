import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fromChirpstackUplink, InvalidPayloadError } from '../src/index.ts'

const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/chirpstack-up.json', import.meta.url), 'utf8')
)
const receivedAt = new Date('2027-01-15T08:00:01.000Z')

test('convertit un événement up ChirpStack en message normalisé', () => {
  const msg = fromChirpstackUplink(fixture, receivedAt)

  assert.equal(msg.id, 'chirpstack:3f1e9c2a-7b4d-4e8f-9a21-5c6d7e8f9a0b')
  assert.deepEqual(msg.device, { source: 'chirpstack', externalId: 'a84041000181c2e1' })
  assert.equal(msg.observedAt, '2027-01-15T08:00:00.123Z')
  assert.equal(msg.receivedAt, '2027-01-15T08:00:01.000Z')
  assert.equal(msg.rawPayload, 'CxkBAgM=')
  assert.deepEqual(msg.measurements, [
    { name: 'temperature', value: 4.6 },
    { name: 'humidity', value: 61 },
    { name: 'door_open', value: false },
    { name: 'battery.voltage', value: 3.61 },
    { name: 'battery.low', value: false },
  ])
  assert.deepEqual(msg.transport, {
    protocol: 'lorawan',
    devEui: 'a84041000181c2e1',
    fCnt: 42,
    fPort: 2,
    dataRate: 5,
    spreadingFactor: 7,
    frequencyHz: 868100000,
    gateways: [
      { gatewayId: 'ac1f09fffe0b1c2d', rssi: -87, snr: 7.5 },
      { gatewayId: 'ac1f09fffe0b1c2e', rssi: -112, snr: -4.25 },
    ],
  })
})

test("utilise l'heure de réception quand ChirpStack ne fournit pas time", () => {
  const { time, ...withoutTime } = fixture
  const msg = fromChirpstackUplink(withoutTime, receivedAt)
  assert.equal(msg.observedAt, receivedAt.toISOString())
})

test('accepte une trame sans objet décodé (aucune mesure)', () => {
  const { object, ...raw } = fixture
  const msg = fromChirpstackUplink(raw, receivedAt)
  assert.deepEqual(msg.measurements, [])
  assert.equal(msg.rawPayload, 'CxkBAgM=')
})

test('rejette un DevEUI absent ou mal formé', () => {
  assert.throws(
    () => fromChirpstackUplink({ ...fixture, deviceInfo: { devEui: 'zz' } }, receivedAt),
    InvalidPayloadError
  )
  assert.throws(() => fromChirpstackUplink({ ...fixture, deviceInfo: {} }, receivedAt), InvalidPayloadError)
})

test('rejette un événement sans deduplicationId ou avec une date invalide', () => {
  const { deduplicationId, ...noId } = fixture
  assert.throws(() => fromChirpstackUplink(noId, receivedAt), InvalidPayloadError)
  assert.throws(() => fromChirpstackUplink({ ...fixture, time: 'hier' }, receivedAt), InvalidPayloadError)
  assert.throws(() => fromChirpstackUplink(null, receivedAt), InvalidPayloadError)
})
