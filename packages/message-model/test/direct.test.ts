import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fromDirectJson, InvalidPayloadError } from '../src/index.ts'

const receivedAt = new Date('2027-01-15T08:00:01.000Z')

test('convertit un envoi JSON direct (objet cellulaire)', () => {
  const msg = fromDirectJson(
    {
      deviceId: 'nexus-0042',
      timestamp: '2027-01-15T07:59:58Z',
      messageId: 'm-1',
      measurements: { water_level: 2.85, gps: { lat: 6.3654, lon: 2.4183 } },
    },
    'http',
    receivedAt
  )
  assert.equal(msg.id, 'direct:nexus-0042:m-1')
  assert.deepEqual(msg.device, { source: 'direct', externalId: 'nexus-0042' })
  assert.equal(msg.observedAt, '2027-01-15T07:59:58.000Z')
  assert.deepEqual(msg.transport, { protocol: 'http' })
  assert.deepEqual(msg.measurements, [
    { name: 'water_level', value: 2.85 },
    { name: 'gps.lat', value: 6.3654 },
    { name: 'gps.lon', value: 2.4183 },
  ])
})

test("génère un identifiant quand messageId est absent", () => {
  const a = fromDirectJson({ deviceId: 'x1', measurements: { t: 1 } }, 'mqtt', receivedAt)
  const b = fromDirectJson({ deviceId: 'x1', measurements: { t: 1 } }, 'mqtt', receivedAt)
  assert.notEqual(a.id, b.id)
  assert.equal(a.observedAt, receivedAt.toISOString())
})

test('rejette les envois invalides', () => {
  assert.throws(() => fromDirectJson({ measurements: { t: 1 } }, 'http'), InvalidPayloadError)
  assert.throws(() => fromDirectJson({ deviceId: 'a b', measurements: { t: 1 } }, 'http'), InvalidPayloadError)
  assert.throws(() => fromDirectJson({ deviceId: 'x1', measurements: {} }, 'http'), InvalidPayloadError)
  assert.throws(
    () => fromDirectJson({ deviceId: 'x1', timestamp: 'demain', measurements: { t: 1 } }, 'http'),
    InvalidPayloadError
  )
})
