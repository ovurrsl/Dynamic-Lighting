import assert from 'node:assert/strict'
import test from 'node:test'

import { deleteLocalPreset, readLocalPresets, upsertLocalPreset } from '#lib/local-presets'

function installStorage (): Map<string, string> {
  const store = new Map<string, string>()
  const memory: Storage = {
    get length () { return store.size },
    clear: () => store.clear(),
    getItem: (key) => store.get(key) ?? null,
    key: (index) => [...store.keys()][index] ?? null,
    removeItem: (key) => { store.delete(key) },
    setItem: (key, value) => { store.set(key, value) }
  }
  Object.defineProperty(globalThis, 'localStorage', { value: memory, configurable: true })
  return store
}

test('local presets round-trip, update in place, and delete', () => {
  installStorage()
  assert.deepEqual(readLocalPresets(), [])

  const saved = upsertLocalPreset({
    id: 'salon',
    name: 'Salon',
    payload: { schemaVersion: 1, config: { layout: { kind: 'classic' } } }
  })
  assert.equal(saved.length, 1)
  assert.equal(saved[0]?.name, 'Salon')
  assert.equal(readLocalPresets()[0]?.id, 'salon')

  const updated = upsertLocalPreset({
    id: 'salon',
    name: 'Salon gece',
    payload: { schemaVersion: 1 }
  })
  assert.equal(updated.length, 1)
  assert.equal(updated[0]?.name, 'Salon gece')

  assert.deepEqual(deleteLocalPreset('salon'), [])
  assert.deepEqual(readLocalPresets(), [])
})

test('a corrupt preset blob is treated as empty rather than throwing', () => {
  const store = installStorage()
  store.set('ambiflux.presets', '{')
  assert.deepEqual(readLocalPresets(), [])
})

test('the fiftieth new profile is refused and the existing ones stay', () => {
  installStorage()
  for (let i = 0; i < 50; i++) {
    upsertLocalPreset({ id: `p${i}`, name: `P${i}`, payload: {} })
  }
  assert.throws(
    () => upsertLocalPreset({ id: 'overflow', name: 'Overflow', payload: {} }),
    /50/
  )
  assert.equal(readLocalPresets().length, 50)
  const replaced = upsertLocalPreset({ id: 'p0', name: 'Yeniden', payload: { n: 1 } })
  assert.equal(replaced.length, 50)
  assert.equal(replaced[0]?.name, 'Yeniden')
})
