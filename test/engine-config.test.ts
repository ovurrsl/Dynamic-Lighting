import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ADJUSTMENT_DEFAULTS,
  ConfigError,
  DEFAULT_ENGINE_CONFIG,
  MATRIX_ENGINE_CONFIG,
  SMOOTHING_MODES,
  configLedCount,
  deserialiseEngineConfig,
  parseEngineConfig,
  resolveLayout,
  serialiseEngineConfig,
  type EngineConfig
} from '#lib/engine/config'
import { BORDER_MODES } from '#lib/engine/border'
import { DARK_RECT, NO_KEYSTONE, REFERENCE_LAYOUT, classicLayout, matrixLayout } from '#lib/engine/layout'
import { SAMPLE_MODES, createSampler } from '#lib/engine/sample'

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const classic = (over: Record<string, unknown> = {}): unknown =>
  ({ ...clone(DEFAULT_ENGINE_CONFIG), layout: { ...clone(DEFAULT_ENGINE_CONFIG.layout), ...over } })

/** The path a ConfigError names, so a test can assert on the field rather than the prose. */
function pathOf (run: () => unknown): string {
  try {
    run()
  } catch (error) {
    if (error instanceof ConfigError) return error.path
    throw error
  }
  throw new Error('expected a ConfigError')
}

test('the default config is the reference rig and resolves to the same rectangles as the generator', () => {
  const config = parseEngineConfig(clone(DEFAULT_ENGINE_CONFIG))
  assert.equal(configLedCount(config), 108)
  assert.deepEqual(resolveLayout(config), classicLayout(REFERENCE_LAYOUT))
  assert.equal(config.layout.kind, 'classic')
  assert.deepEqual(config.blacklist, [])
  assert.deepEqual(config.colorOrder, { order: 'rgb' })
})

test('the matrix default resolves through the matrix generator', () => {
  const config = parseEngineConfig(clone(MATRIX_ENGINE_CONFIG))
  assert.equal(configLedCount(config), 16 * 9)
  assert.equal(config.layout.kind, 'matrix')
  assert.deepEqual(resolveLayout(config), matrixLayout({ ...MATRIX_ENGINE_CONFIG.layout, kind: undefined } as never))
})

test('a gap shortens the strip and configLedCount says so before anything is built', () => {
  const config = parseEngineConfig(classic({ gap: { position: 70, length: 4 } }))
  assert.equal(configLedCount(config), 104)
  assert.equal(resolveLayout(config).length, 104)
})

test('the blacklist keeps the wire length and darkens what it names', () => {
  const config = parseEngineConfig({ ...clone(DEFAULT_ENGINE_CONFIG), blacklist: [{ start: 10, length: 2 }] })
  const rects = resolveLayout(config)
  assert.equal(rects.length, 108, 'the cable did not get shorter')
  assert.deepEqual(rects[10], DARK_RECT)
  assert.deepEqual(rects[11], DARK_RECT)
  assert.deepEqual(rects[12], classicLayout(REFERENCE_LAYOUT)[12])
})

test('every optional knob survives a round trip through JSON', () => {
  const rich: EngineConfig = parseEngineConfig(classic({
    offset: 7,
    overlap: 0.02,
    edgeGap: 0.03,
    aspectRatio: 21 / 9,
    keystone: {
      topLeft: { x: 0.01, y: 0.02 },
      topRight: { x: 0.99, y: 0.03 },
      bottomRight: { x: 0.98, y: 0.97 },
      bottomLeft: { x: 0.02, y: 0.96 }
    },
    gap: { position: 5, length: 3 }
  }))
  const back = deserialiseEngineConfig(serialiseEngineConfig(rich))
  assert.deepEqual(back, rich)
  assert.deepEqual(resolveLayout(back), resolveLayout(rich))

  const withOrder = parseEngineConfig({
    ...clone(DEFAULT_ENGINE_CONFIG),
    colorOrder: { order: 'grb', overrides: { 54: 'bgr', 55: 'bgr' } }
  })
  assert.deepEqual(deserialiseEngineConfig(serialiseEngineConfig(withOrder)), withOrder)
  assert.deepEqual(withOrder.colorOrder.overrides, { 54: 'bgr', 55: 'bgr' })
})

test('absent optional sections default rather than fail: a layout alone is a config', () => {
  const config = parseEngineConfig({ layout: clone(DEFAULT_ENGINE_CONFIG.layout) })
  assert.deepEqual(config.blacklist, [])
  assert.deepEqual(config.colorOrder, { order: 'rgb' })
})

test('a bad field is a ConfigError naming its path, not a cast that lights the wrong LEDs', () => {
  assert.equal(pathOf(() => parseEngineConfig(null)), 'config')
  assert.equal(pathOf(() => parseEngineConfig([])), 'config')
  assert.equal(pathOf(() => parseEngineConfig({})), 'config.layout')
  assert.equal(pathOf(() => parseEngineConfig({ layout: { kind: 'spiral' } })), 'layout.kind')
  assert.equal(pathOf(() => parseEngineConfig(classic({ top: 1.5 }))), 'layout.top')
  assert.equal(pathOf(() => parseEngineConfig(classic({ top: '35' }))), 'layout.top')
  assert.equal(pathOf(() => parseEngineConfig(classic({ start: 'middle' }))), 'layout.start')
  assert.equal(pathOf(() => parseEngineConfig(classic({ clockwise: 'yes' }))), 'layout.clockwise')
  assert.equal(pathOf(() => parseEngineConfig(classic({ depthTopBottom: 'deep' }))), 'layout.depthTopBottom')
  assert.equal(pathOf(() => parseEngineConfig(classic({ offset: 0.5 }))), 'layout.offset')
  assert.equal(pathOf(() => parseEngineConfig(classic({ keystone: { topLeft: { x: 0 } } }))), 'layout.keystone.topLeft.y')
  assert.equal(pathOf(() => parseEngineConfig(classic({ gap: { position: 1 } }))), 'layout.gap.length')
  assert.equal(pathOf(() => parseEngineConfig({ ...clone(DEFAULT_ENGINE_CONFIG), blacklist: 'none' })), 'blacklist')
  assert.equal(pathOf(() => parseEngineConfig({ ...clone(DEFAULT_ENGINE_CONFIG), blacklist: [{ start: 1 }] })), 'blacklist[0].length')
  assert.equal(pathOf(() => parseEngineConfig({ ...clone(DEFAULT_ENGINE_CONFIG), colorOrder: { order: 'rbz' } })), 'colorOrder.order')
  assert.equal(pathOf(() => parseEngineConfig({ ...clone(DEFAULT_ENGINE_CONFIG), colorOrder: { order: 'rgb', overrides: { x: 'bgr' } } })), 'colorOrder.overrides.x')

  const matrix = clone(MATRIX_ENGINE_CONFIG)
  assert.equal(pathOf(() => parseEngineConfig({ ...matrix, layout: { ...matrix.layout, cabling: 'woven' } })), 'layout.cabling')
  assert.equal(pathOf(() => parseEngineConfig({ ...matrix, layout: { ...matrix.layout, direction: 'diagonal' } })), 'layout.direction')
  assert.equal(pathOf(() => parseEngineConfig({ ...matrix, layout: { ...matrix.layout, columns: 0 } })), 'layout.columns')
})

test('a layout whose fields are all well typed but cannot be built is still a ConfigError, with the generator\'s own message', () => {
  // The generator owns these rules, so the message comes from it rather than
  // from a second copy here that could drift.
  const deep = pathOf(() => parseEngineConfig(classic({ depthTopBottom: 0.9 })))
  assert.equal(deep, 'layout')
  const empty = pathOf(() => parseEngineConfig(classic({ top: 0, right: 0, bottom: 0, left: 0 })))
  assert.equal(empty, 'layout')
  assert.throws(() => parseEngineConfig(classic({ depthTopBottom: 0.9 })), /depthTopBottom must be in \(0, 0\.5\]/)

  // A gap past the end of the strip, and a blacklist past the end of it.
  assert.equal(pathOf(() => parseEngineConfig(classic({ gap: { position: 100, length: 20 } }))), 'layout')
  assert.equal(pathOf(() => parseEngineConfig({ ...clone(DEFAULT_ENGINE_CONFIG), blacklist: [{ start: 200, length: 1 }] })), 'blacklist')
  // An override for a LED the layout does not have.
  assert.equal(
    pathOf(() => parseEngineConfig({ ...clone(DEFAULT_ENGINE_CONFIG), colorOrder: { order: 'rgb', overrides: { 108: 'bgr' } } })),
    'colorOrder.overrides.108'
  )
  // ... and one that a gap just took out.
  assert.equal(
    pathOf(() => parseEngineConfig({
      ...clone(DEFAULT_ENGINE_CONFIG),
      layout: { ...clone(DEFAULT_ENGINE_CONFIG.layout), gap: { position: 0, length: 10 } },
      colorOrder: { order: 'rgb', overrides: { 100: 'bgr' } }
    })),
    'colorOrder.overrides.100'
  )
})

test('bad JSON is a ConfigError, not whatever JSON.parse throws', () => {
  assert.equal(pathOf(() => deserialiseEngineConfig('{not json')), 'config')
  assert.equal(pathOf(() => deserialiseEngineConfig('null')), 'config')
  assert.equal(pathOf(() => deserialiseEngineConfig('"a string"')), 'config')
  assert.throws(() => deserialiseEngineConfig('{not json'), ConfigError)
})

test('parsing does not keep a reference to the caller\'s object', () => {
  const raw = clone(DEFAULT_ENGINE_CONFIG) as unknown as { layout: Record<string, unknown>, blacklist: unknown[] }
  const config = parseEngineConfig(raw)
  raw.layout.top = 1
  raw.blacklist.push({ start: 0, length: 1 })
  assert.equal((config.layout as { top: number }).top, 35, 'the parsed config is its own')
  assert.deepEqual(config.blacklist, [])
})

test('rejects empty and non-canonical override keys so Number("") === 0 cannot silently override LED 0', () => {
  for (const badKey of ['', ' ', '01', '-1', '-0', '+1', '1.5', '1.0', '1e2']) {
    const raw = {
      ...clone(DEFAULT_ENGINE_CONFIG),
      colorOrder: { order: 'rgb', overrides: { [badKey]: 'bgr' } }
    }
    assert.equal(pathOf(() => parseEngineConfig(raw)), `colorOrder.overrides.${badKey}`)
  }
})

test('parses keystone + depth near frame edges cleanly and rejects pinched keystone + edgeGap as ConfigError', () => {
  const clamped = parseEngineConfig(classic({
    keystone: { ...NO_KEYSTONE, topLeft: { x: 0, y: 0.94 }, topRight: { x: 1, y: 0.94 } }
  }))
  assert.doesNotThrow(() => createSampler({ layout: resolveLayout(clamped), width: 64, height: 36 }))

  assert.equal(
    pathOf(() => parseEngineConfig(classic({
      edgeGap: 0.2,
      keystone: { ...NO_KEYSTONE, topLeft: { x: 0.4, y: 0 }, topRight: { x: 0.5, y: 0 } }
    }))),
    'layout'
  )
})

test('DEFAULT_ENGINE_CONFIG parses identically without optional pipeline keys', () => {
  const parsed = parseEngineConfig(clone(DEFAULT_ENGINE_CONFIG))
  assert.deepEqual(parsed, DEFAULT_ENGINE_CONFIG)
  assert.equal('sampleMode' in parsed, false)
  assert.equal('smoothing' in parsed, false)
  assert.equal('border' in parsed, false)
  assert.equal('adjustment' in parsed, false)
  assert.equal('crop' in parsed, false)
})

test('crop and smoothing.colorSpace parse, validate, and round-trip cleanly', () => {
  const withCropAndOklab = parseEngineConfig({
    ...clone(DEFAULT_ENGINE_CONFIG),
    smoothing: { mode: 'asymmetric', colorSpace: 'oklab' },
    crop: { xMin: 0.1, xMax: 0.9, yMin: 0.15, yMax: 0.85 }
  })
  assert.equal(withCropAndOklab.smoothing?.colorSpace, 'oklab')
  assert.deepEqual(withCropAndOklab.crop, { xMin: 0.1, xMax: 0.9, yMin: 0.15, yMax: 0.85 })
  assert.deepEqual(deserialiseEngineConfig(serialiseEngineConfig(withCropAndOklab)), withCropAndOklab)

  const base = (over: Record<string, unknown>): unknown => ({ ...clone(DEFAULT_ENGINE_CONFIG), ...over })
  assert.equal(pathOf(() => parseEngineConfig(base({ smoothing: { colorSpace: 'srgb' } }))), 'smoothing.colorSpace')
  assert.equal(pathOf(() => parseEngineConfig(base({ crop: null }))), 'config.crop')
  assert.equal(pathOf(() => parseEngineConfig(base({ crop: { xMin: -0.1, xMax: 1, yMin: 0, yMax: 1 } }))), 'crop.xMin')
  assert.equal(pathOf(() => parseEngineConfig(base({ crop: { xMin: 0.5, xMax: 0.505, yMin: 0, yMax: 1 } }))), 'crop.xMax')
  assert.equal(pathOf(() => parseEngineConfig(base({ crop: { xMin: 0, xMax: 1, yMin: 0.6, yMax: 0.5 } }))), 'crop.yMax')
})

test('valid sampleMode, smoothing, border, and adjustment sections parse and round-trip cleanly', () => {
  for (const sampleMode of SAMPLE_MODES) {
    const parsed = parseEngineConfig({ ...clone(DEFAULT_ENGINE_CONFIG), sampleMode })
    assert.equal(parsed.sampleMode, sampleMode)
  }

  for (const mode of SMOOTHING_MODES) {
    // Decay averages over a window, so it needs at least 1 ms (#59).
    const settlingMs = mode === 'decay' ? 1 : 0
    const parsed = parseEngineConfig({
      ...clone(DEFAULT_ENGINE_CONFIG),
      smoothing: { mode, settlingMs, decay: 1, dither: false }
    })
    assert.deepEqual(parsed.smoothing, { mode, settlingMs, decay: 1, dither: false })
  }
  assert.throws(
    () => parseEngineConfig({ ...clone(DEFAULT_ENGINE_CONFIG), smoothing: { mode: 'decay', settlingMs: 0 } }),
    (error: unknown) => error instanceof Error && /smoothing\.settlingMs/.test(String((error as { path?: string }).path ?? error.message))
  )

  for (const mode of BORDER_MODES) {
    const parsed = parseEngineConfig({
      ...clone(DEFAULT_ENGINE_CONFIG),
      border: { enabled: true, mode, threshold: 0.5, blurRemovePx: 32 }
    })
    assert.deepEqual(parsed.border, { enabled: true, mode, threshold: 0.5, blurRemovePx: 32 })
  }

  const partial = parseEngineConfig({
    ...clone(DEFAULT_ENGINE_CONFIG),
    smoothing: { mode: 'asymmetric' },
    border: { enabled: false },
    adjustment: { temperature: 6500, backlightColored: true }
  })
  assert.deepEqual(partial.smoothing, { mode: 'asymmetric' })
  assert.equal('settlingMs' in partial.smoothing!, false)
  assert.deepEqual(partial.border, { enabled: false })
  assert.equal('blurRemovePx' in partial.border!, false)
  assert.deepEqual(partial.adjustment, { temperature: 6500, backlightColored: true })
  assert.equal('saturationGain' in partial.adjustment!, false)

  const full = parseEngineConfig({
    ...clone(DEFAULT_ENGINE_CONFIG),
    sampleMode: 'dominantAdvanced',
    smoothing: { mode: 'decay', settlingMs: 5000, decay: 50, dither: true },
    border: { enabled: true, mode: 'osd', threshold: 0, blurRemovePx: 0 },
    adjustment: {
      saturationGain: ADJUSTMENT_DEFAULTS.saturationGain,
      brightnessGain: 5,
      taper: 0.5,
      brightness: 100,
      temperature: 1000,
      backlightThreshold: 0,
      backlightColored: false
    }
  })
  assert.deepEqual(deserialiseEngineConfig(serialiseEngineConfig(full)), full)
})

test('invalid sampleMode, smoothing, border, and adjustment fields throw ConfigError at exact paths', () => {
  const base = (over: Record<string, unknown>): unknown => ({ ...clone(DEFAULT_ENGINE_CONFIG), ...over })

  assert.equal(pathOf(() => parseEngineConfig(base({ sampleMode: 'mean-squared' }))), 'sampleMode')
  assert.equal(pathOf(() => parseEngineConfig(base({ sampleMode: 1 }))), 'sampleMode')
  assert.equal(pathOf(() => parseEngineConfig(base({ sampleMode: null }))), 'sampleMode')

  assert.equal(pathOf(() => parseEngineConfig(base({ smoothing: null }))), 'config.smoothing')
  assert.equal(pathOf(() => parseEngineConfig(base({ smoothing: { mode: 'cubic' } }))), 'smoothing.mode')
  assert.equal(pathOf(() => parseEngineConfig(base({ smoothing: { settlingMs: -1 } }))), 'smoothing.settlingMs')
  assert.equal(pathOf(() => parseEngineConfig(base({ smoothing: { settlingMs: 5001 } }))), 'smoothing.settlingMs')
  assert.equal(pathOf(() => parseEngineConfig(base({ smoothing: { settlingMs: Number.NaN } }))), 'smoothing.settlingMs')
  assert.equal(pathOf(() => parseEngineConfig(base({ smoothing: { decay: 0.9 } }))), 'smoothing.decay')
  assert.equal(pathOf(() => parseEngineConfig(base({ smoothing: { decay: 51 } }))), 'smoothing.decay')
  assert.equal(pathOf(() => parseEngineConfig(base({ smoothing: { decay: Number.POSITIVE_INFINITY } }))), 'smoothing.decay')
  assert.equal(pathOf(() => parseEngineConfig(base({ smoothing: { dither: 'yes' } }))), 'smoothing.dither')

  assert.equal(pathOf(() => parseEngineConfig(base({ border: [] }))), 'config.border')
  assert.equal(pathOf(() => parseEngineConfig(base({ border: { enabled: 1 } }))), 'border.enabled')
  assert.equal(pathOf(() => parseEngineConfig(base({ border: { mode: 'cinema' } }))), 'border.mode')
  assert.equal(pathOf(() => parseEngineConfig(base({ border: { threshold: -0.01 } }))), 'border.threshold')
  assert.equal(pathOf(() => parseEngineConfig(base({ border: { threshold: 0.51 } }))), 'border.threshold')
  assert.equal(pathOf(() => parseEngineConfig(base({ border: { threshold: Number.NaN } }))), 'border.threshold')
  assert.equal(pathOf(() => parseEngineConfig(base({ border: { blurRemovePx: -1 } }))), 'border.blurRemovePx')
  assert.equal(pathOf(() => parseEngineConfig(base({ border: { blurRemovePx: 33 } }))), 'border.blurRemovePx')
  assert.equal(pathOf(() => parseEngineConfig(base({ border: { blurRemovePx: 1.5 } }))), 'border.blurRemovePx')

  assert.equal(pathOf(() => parseEngineConfig(base({ adjustment: 'auto' }))), 'config.adjustment')
  assert.equal(pathOf(() => parseEngineConfig(base({ adjustment: { saturationGain: -0.1 } }))), 'adjustment.saturationGain')
  assert.equal(pathOf(() => parseEngineConfig(base({ adjustment: { saturationGain: 5.1 } }))), 'adjustment.saturationGain')
  assert.equal(pathOf(() => parseEngineConfig(base({ adjustment: { brightnessGain: Number.NaN } }))), 'adjustment.brightnessGain')
  assert.equal(pathOf(() => parseEngineConfig(base({ adjustment: { brightnessGain: 5.1 } }))), 'adjustment.brightnessGain')
  assert.equal(pathOf(() => parseEngineConfig(base({ adjustment: { taper: 0.49 } }))), 'adjustment.taper')
  assert.equal(pathOf(() => parseEngineConfig(base({ adjustment: { taper: 3.01 } }))), 'adjustment.taper')
  assert.equal(pathOf(() => parseEngineConfig(base({ adjustment: { brightness: -1 } }))), 'adjustment.brightness')
  assert.equal(pathOf(() => parseEngineConfig(base({ adjustment: { brightness: 101 } }))), 'adjustment.brightness')
  assert.equal(pathOf(() => parseEngineConfig(base({ adjustment: { temperature: 999 } }))), 'adjustment.temperature')
  assert.equal(pathOf(() => parseEngineConfig(base({ adjustment: { temperature: 40001 } }))), 'adjustment.temperature')
  assert.equal(pathOf(() => parseEngineConfig(base({ adjustment: { backlightThreshold: -1 } }))), 'adjustment.backlightThreshold')
  assert.equal(pathOf(() => parseEngineConfig(base({ adjustment: { backlightThreshold: 101 } }))), 'adjustment.backlightThreshold')
  assert.equal(pathOf(() => parseEngineConfig(base({ adjustment: { backlightColored: 0 } }))), 'adjustment.backlightColored')
})
