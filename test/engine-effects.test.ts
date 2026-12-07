import assert from 'node:assert/strict'
import test, { mock } from 'node:test'

import { EFFECT_KINDS, renderEffect, type EffectKind } from '#lib/engine/effects'
import { allocLedColors } from '#lib/engine/types'

test('all effect kinds are deterministic, finite, [0, 1] bounded, and never call Math.random', () => {
  mock.method(Math, 'random', () => {
    throw new Error('Math.random must not be used in lib/engine/effects')
  })
  try {
    assert.deepEqual(EFFECT_KINDS, ['breathing', 'warm-white', 'rainbow', 'fireplace'])
    for (const kind of EFFECT_KINDS) {
      const a = allocLedColors(36)
      const b = allocLedColors(36)
      const ret = renderEffect(kind, a, 1234.5, { intensity: 0.9, speed: 1.5 })
      assert.equal(ret, a, `${kind} returns the caller-owned buffer`)
      renderEffect(kind, b, 1234.5, { intensity: 0.9, speed: 1.5 })
      assert.deepEqual(a, b, `${kind} is deterministic at identical timeMs`)
      for (let i = 0; i < a.length; i++) {
        const v = a[i]!
        assert.ok(Number.isFinite(v) && v >= 0 && v <= 1, `${kind}[${i}] = ${v} out of [0, 1]`)
      }
    }
  } finally {
    mock.restoreAll()
  }
})

test('breathing pulses smoothly over time and respects custom color and intensity', () => {
  const out = allocLedColors(10)
  renderEffect('breathing', out, 0, { color: [1, 0, 0], speed: 1, intensity: 1 })
  const minR = out[0]!
  assert.ok(minR > 0 && minR < 0.1)
  assert.equal(out[1], 0)
  assert.equal(out[2], 0)

  renderEffect('breathing', out, 2000, { color: [1, 0, 0], speed: 1, intensity: 1 })
  const maxR = out[0]!
  assert.ok(Math.abs(maxR - 1) < 1e-6)

  renderEffect('breathing', out, 2000, { color: [1, 0, 0], speed: 1, intensity: 0.5 })
  assert.ok(Math.abs(out[0]! - 0.5) < 1e-6)
})

test('warm-white uses Kelvin temperature and scales linearly with intensity', () => {
  const warm = renderEffect('warm-white', allocLedColors(4), 0, { temperature: 2200, intensity: 1 })
  assert.ok(warm[0]! > warm[1]! && warm[1]! > warm[2]!, '2200K is warmer (more red than blue)')

  const cool = renderEffect('warm-white', allocLedColors(4), 0, { temperature: 6600, intensity: 1 })
  assert.ok(Math.abs(cool[0]! - 1) < 1e-6 && Math.abs(cool[1]! - 1) < 1e-6 && Math.abs(cool[2]! - 1) < 1e-6)

  const dim = renderEffect('warm-white', allocLedColors(4), 0, { temperature: 6600, intensity: 0 })
  assert.ok(dim.every((v) => v === 0))
})

test('rainbow sweeps hues across LEDs and advances with time', () => {
  const t0 = renderEffect('rainbow', allocLedColors(12), 0, { speed: 1 })
  const t1 = renderEffect('rainbow', allocLedColors(12), 1000, { speed: 1 })
  assert.notDeepEqual(t0, t1)
  // Different LEDs carry different hues around the strip.
  assert.notDeepEqual(t0.slice(0, 3), t0.slice(12, 15))
})

test('fireplace produces warm non-uniform flickering flame colours across LEDs', () => {
  const t0 = renderEffect('fireplace', allocLedColors(16), 100)
  const t1 = renderEffect('fireplace', allocLedColors(16), 350)
  assert.notDeepEqual(t0, t1)
  for (let led = 0; led < 16; led++) {
    const r = t0[led * 3]!
    const g = t0[led * 3 + 1]!
    const b = t0[led * 3 + 2]!
    assert.ok(r > g && g > b, `LED ${led}: fireplace is warm (${r}, ${g}, ${b})`)
  }
})

test('renderEffect handles empty buffers and rejects invalid buffer lengths or kinds', () => {
  const empty = allocLedColors(0)
  assert.equal(renderEffect('rainbow', empty, 0), empty)
  assert.throws(() => renderEffect('breathing', new Float32Array(5), 0), RangeError)
  assert.throws(() => renderEffect('disco' as EffectKind, allocLedColors(2), 0), RangeError)
})
