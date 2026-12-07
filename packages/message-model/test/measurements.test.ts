import { test } from 'node:test'
import assert from 'node:assert/strict'
import { flattenMeasurements } from '../src/index.ts'

test('ignore les valeurs non scalaires et les nombres non finis', () => {
  assert.deepEqual(flattenMeasurements({ a: 1, b: [1], c: null, d: Number.NaN, e: 'ok' }), [
    { name: 'a', value: 1 },
    { name: 'e', value: 'ok' },
  ])
})

test('limite la profondeur des objets imbriqués', () => {
  const deep = { l1: { l2: { l3: { l4: { l5: { l6: 1 } } } } }, top: 2 }
  assert.deepEqual(flattenMeasurements(deep), [{ name: 'top', value: 2 }])
})

test('renvoie une liste vide pour une entrée non objet', () => {
  assert.deepEqual(flattenMeasurements(undefined), [])
  assert.deepEqual(flattenMeasurements('texte'), [])
})
