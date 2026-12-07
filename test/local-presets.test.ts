import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { DEFAULT_ENGINE_CONFIG, MATRIX_ENGINE_CONFIG, type EngineConfig } from '#lib/engine/config'
import {
  PRESET_SCHEMA_VERSION,
  deleteLocalPreset,
  readLocalPresets,
  upsertLocalPreset
} from '#lib/local-presets'
import {
  exportPresetsToJson,
  importPresetsFromJson,
  importPresetsIntoStorage,
  migratePresetPayload
} from '#lib/local-presets-io'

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

test('lib/local-presets.ts stays completely free of Zod so root bundle stays small', () => {
  const src = readFileSync(new URL('../lib/local-presets.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /from\s+['"]zod['"]|require\(['"]zod['"]\)/)
  assert.equal(PRESET_SCHEMA_VERSION, 2)
})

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

test('migratePresetPayload migrates v0, v1 (with optional crop), and v2, and rejects invalid versions', () => {
  // v0 bare EngineConfig & explicit version: 0 flat config
  const v0 = migratePresetPayload(DEFAULT_ENGINE_CONFIG)
  assert.equal(v0.version, 2)
  assert.deepEqual(v0.config.layout, DEFAULT_ENGINE_CONFIG.layout)

  const v0Flat = migratePresetPayload({ version: 0, ...DEFAULT_ENGINE_CONFIG })
  assert.equal(v0Flat.version, 2)
  assert.deepEqual(v0Flat.config.layout, DEFAULT_ENGINE_CONFIG.layout)

  const wideTempLow = migratePresetPayload({
    version: 2,
    config: { ...DEFAULT_ENGINE_CONFIG, adjustment: { temperature: 1500 } }
  })
  assert.equal(wideTempLow.config.adjustment?.temperature, 1500)
  const wideTempHigh = migratePresetPayload({
    version: 2,
    config: { ...DEFAULT_ENGINE_CONFIG, adjustment: { temperature: 25000 } }
  })
  assert.equal(wideTempHigh.config.adjustment?.temperature, 25000)

  // v1 with schemaVersion: 1 and top-level crop
  const v1 = migratePresetPayload({
    schemaVersion: 1,
    crop: { xMin: 0.1, xMax: 0.9, yMin: 0.15, yMax: 0.85 },
    config: MATRIX_ENGINE_CONFIG
  })
  assert.equal(v1.version, 2)
  assert.deepEqual(v1.config.crop, { xMin: 0.1, xMax: 0.9, yMin: 0.15, yMax: 0.85 })

  // v2 with smoothing.colorSpace and crop
  const withOklab: EngineConfig = {
    ...DEFAULT_ENGINE_CONFIG,
    smoothing: { mode: 'asymmetric', colorSpace: 'oklab' },
    crop: { xMin: 0, xMax: 0.5, yMin: 0, yMax: 1 }
  }
  const v2 = migratePresetPayload({ version: 2, config: withOklab })
  assert.equal(v2.version, 2)
  assert.equal(v2.config.smoothing?.colorSpace, 'oklab')
  assert.deepEqual(v2.config.crop, { xMin: 0, xMax: 0.5, yMin: 0, yMax: 1 })

  // Future version and non-object rejected
  assert.throws(() => migratePresetPayload({ version: 3, config: DEFAULT_ENGINE_CONFIG }), /v3|sürüm/i)
  assert.throws(() => migratePresetPayload(null), /nesnesi/i)
  assert.throws(() => migratePresetPayload({ version: 2, config: { layout: { kind: 'classic' } } }), /Geçersiz/i)
})

test('exportPresetsToJson and importPresetsFromJson round-trip profiles with crop and reject bad payloads', () => {
  installStorage()
  const cropConfig: EngineConfig = {
    ...DEFAULT_ENGINE_CONFIG,
    crop: { xMin: 0.05, xMax: 0.95, yMin: 0.1, yMax: 0.9 },
    smoothing: { mode: 'linear', settlingMs: 120, colorSpace: 'oklab' }
  }
  upsertLocalPreset({
    id: 'ultrawide',
    name: 'Geniş Ekran',
    payload: { schemaVersion: 1, config: cropConfig }
  })

  const json = exportPresetsToJson(readLocalPresets())
  const parsed = JSON.parse(json) as { version: number; presets: Array<{ name: string; config: EngineConfig }> }
  assert.equal(parsed.version, 2)
  assert.equal(parsed.presets.length, 1)
  assert.deepEqual(parsed.presets[0]?.config.crop, cropConfig.crop)
  assert.equal(parsed.presets[0]?.config.smoothing?.colorSpace, 'oklab')

  const imported = importPresetsFromJson(json)
  assert.equal(imported.length, 1)
  assert.equal(imported[0]?.name, 'Geniş Ekran')
  assert.deepEqual(imported[0]?.config.crop, cropConfig.crop)

  // Single bare EngineConfig import gets fallback name
  const single = importPresetsFromJson(JSON.stringify(DEFAULT_ENGINE_CONFIG))
  assert.equal(single.length, 1)
  assert.equal(single[0]?.name, 'İçe aktarılan profil')

  // Rejects empty presets array, invalid JSON, and version > 2
  assert.throws(() => importPresetsFromJson('{bad json'), /JSON/i)
  assert.throws(() => importPresetsFromJson(JSON.stringify({ version: 2, exportedAt: '2026-01-01', presets: [] })), /en az bir/i)
  assert.throws(() => importPresetsFromJson(JSON.stringify({ version: 99, exportedAt: '2026-01-01', presets: [{ name: 'A', version: 2, config: DEFAULT_ENGINE_CONFIG }] })), /v99/i)
})

test('importPresetsIntoStorage disambiguates colliding batch slugs and enforces 50-preset cap atomically', () => {
  installStorage()
  const batchDoc = JSON.stringify({
    version: 2,
    exportedAt: '2026-01-01T00:00:00.000Z',
    presets: [
      { name: 'Oyun Odası', version: 2, config: DEFAULT_ENGINE_CONFIG },
      { name: 'Oyun Odasi', version: 2, config: MATRIX_ENGINE_CONFIG }
    ]
  })
  const res = importPresetsIntoStorage(batchDoc)
  assert.equal(res.importedCount, 2)
  assert.equal(res.presets.length, 2)
  assert.equal(res.presets[0]?.id, 'oyun-odasi')
  assert.equal(res.presets[1]?.id, 'oyun-odasi-2')

  // Fill to 49 profiles, then importing 2 new profiles must fail atomically without modifying storage
  for (let i = 0; i < 47; i++) {
    upsertLocalPreset({ id: `fill-${i}`, name: `Fill ${i}`, payload: { version: 2, config: DEFAULT_ENGINE_CONFIG } })
  }
  assert.equal(readLocalPresets().length, 49)

  const overflowDoc = JSON.stringify({
    version: 2,
    exportedAt: '2026-01-01T00:00:00.000Z',
    presets: [
      { id: 'new-1', name: 'New 1', version: 2, config: DEFAULT_ENGINE_CONFIG },
      { id: 'new-2', name: 'New 2', version: 2, config: DEFAULT_ENGINE_CONFIG }
    ]
  })
  assert.throws(() => importPresetsIntoStorage(overflowDoc), /50/)
  assert.equal(readLocalPresets().length, 49)
})
