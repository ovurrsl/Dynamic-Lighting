import assert from 'node:assert/strict'
import test from 'node:test'

import {
  SMOOTHING_DEFAULTS,
  createSmoother,
  interpolateOklch,
  linearToOklab,
  oklabToLinear,
  oklabToOklch,
  oklchToOklab,
  type SmootherOptions
} from '#lib/engine/smooth'
import { allocLedColors, fillLedColors, type LedColors } from '#lib/engine/types'

const PERIOD = 1000 / 120
const solid = (r: number, g: number, b: number, count = 1): LedColors =>
  fillLedColors(allocLedColors(count), r, g, b)

const fixedClock = (t = 0) => ({ now: () => t })

test('default linear smoothing behavior is unchanged when colorSpace is omitted', () => {
  const omitted = createSmoother({ mode: 'asymmetric', count: 4 }, fixedClock().now)
  const explicit = createSmoother({ mode: 'asymmetric', count: 4, colorSpace: 'linear' }, fixedClock().now)
  assert.equal(omitted.colorSpace, 'linear')
  assert.equal(explicit.colorSpace, 'linear')

  const target = solid(0.2, 0.5, 0.8, 4)
  omitted.setTarget(target, 0)
  explicit.setTarget(target, 0)
  for (let t = 0; t <= 200; t += PERIOD) {
    assert.deepEqual(omitted.tick(t), explicit.tick(t))
  }
})

test('linearToOklab / oklabToLinear / oklabToOklch / oklchToOklab match Ottosson reference within 1e-5', () => {
  // Ottosson reference: pure linear red (1, 0, 0) -> L ≈ 0.627955, a ≈ 0.224863, b ≈ 0.125846.
  const redLab = linearToOklab({ r: 1, g: 0, b: 0 })
  assert.ok(Math.abs(redLab.L - 0.627955) < 1e-5, `red L=${redLab.L}`)
  assert.ok(Math.abs(redLab.a - 0.224863) < 1e-5, `red a=${redLab.a}`)
  assert.ok(Math.abs(redLab.b - 0.125846) < 1e-5, `red b=${redLab.b}`)

  const redLch = oklabToOklch(redLab)
  const redLabBack = oklchToOklab(redLch)
  assert.ok(Math.abs(redLabBack.L - redLab.L) < 1e-12)
  assert.ok(Math.abs(redLabBack.a - redLab.a) < 1e-12)
  assert.ok(Math.abs(redLabBack.b - redLab.b) < 1e-12)

  const redRgbBack = oklabToLinear(redLab)
  assert.ok(Math.abs(redRgbBack.r - 1) < 1e-5)
  assert.ok(Math.abs(redRgbBack.g) < 1e-5)
  assert.ok(Math.abs(redRgbBack.b) < 1e-5)
})

test('opt-in oklab smoothing converges accurately across linear, decay, and asymmetric modes', () => {
  const target = solid(0.2, 0.65, 0.9, 6)
  for (const mode of ['linear', 'decay', 'asymmetric'] as const) {
    const s = createSmoother({ mode, count: 6, colorSpace: 'oklab' } as SmootherOptions, fixedClock().now)
    assert.equal(s.colorSpace, 'oklab')
    s.setTarget(target, 0)
    for (let t = 0; t <= 800; t += PERIOD) s.tick(t)
    const out = s.current()
    for (let i = 0; i < out.length; i++) {
      assert.ok(
        Math.abs(out[i]! - target[i]!) < 0.015,
        `${mode} oklab channel ${i}: ${out[i]} vs ${target[i]}`
      )
    }
  }
})

test('asymmetric oklab handles negative a/b deadbands without sign bugs', () => {
  // Pure green/cyan has strongly negative OKLab `a` (~ -0.20) and `b` (~ -0.05).
  const s = createSmoother({ mode: 'asymmetric', count: 1, colorSpace: 'oklab', cutThreshold: 0.1 }, fixedClock().now)
  const cyan = solid(0, 0.6, 0.6, 1)
  s.setTarget(cyan, 0)
  const snapped = s.tick(0)!
  for (let c = 0; c < 3; c++) assert.ok(Math.abs(snapped[c]! - cyan[c]!) < 1e-5)

  // Tiny jitter (~0.002) around cyan lies inside the 1% relative deadband even on negative `a`/`b`.
  for (let i = 1; i <= 20; i++) {
    const jittered = solid(0, 0.6 + (i % 2 === 0 ? 0.002 : -0.002), 0.6, 1)
    s.setTarget(jittered, i * PERIOD)
    const frame = s.tick(i * PERIOD)!
    for (let c = 0; c < 3; c++) {
      assert.ok(Math.abs(frame[c]! - snapped[c]!) < 1e-5, `jitter tick ${i} ch ${c} drifted: ${frame[c]} vs ${snapped[c]}`)
    }
  }
})

test('asymmetric oklab decides attack vs release from perceptual lightness ΔL, not signed a/b', () => {
  // Start at dark green (0, 0.15, 0): L ≈ 0.440, a ≈ -0.119.
  // Step to bright green (0, 0.75, 0): L ≈ 0.751 (ΔL > 0 -> ATTACK 15 ms), a ≈ -0.204 (Δa < 0!).
  // If attack/release were decided per channel sign, `a` would use release (90 ms) instead of attack (15 ms).
  const s = createSmoother({
    mode: 'asymmetric',
    count: 1,
    colorSpace: 'oklab',
    outputHz: 1000,
    attackMs: 15,
    releaseMs: 300,
    cutThreshold: 10
  }, fixedClock().now)

  const darkGreen = solid(0, 0.15, 0, 1)
  s.setTarget(darkGreen, 0)
  for (let t = 0; t <= 100; t++) s.tick(t)

  const brightGreen = solid(0, 0.75, 0, 1)
  s.setTarget(brightGreen, 100)
  s.tick(115) // 15 ms = 1 * attackMs -> ~63.2% of the OKLab step!
  const midOut = s.current()
  const midLab = linearToOklab({ r: midOut[0]!, g: midOut[1]!, b: midOut[2]! })
  const darkLab = linearToOklab({ r: 0, g: 0.15, b: 0 })
  const brightLab = linearToOklab({ r: 0, g: 0.75, b: 0 })

  const fracL = (midLab.L - darkLab.L) / (brightLab.L - darkLab.L)
  const fracA = (midLab.a - darkLab.a) / (brightLab.a - darkLab.a)
  const expectedFrac = 1 - Math.exp(-15 / SMOOTHING_DEFAULTS.attackMs)
  assert.ok(Math.abs(fracL - expectedFrac) < 0.02, `fracL=${fracL} vs ${expectedFrac}`)
  assert.ok(Math.abs(fracA - expectedFrac) < 0.02, `negative Δa followed attack rate too: fracA=${fracA} vs ${expectedFrac}`)
})

test('oklab smoothing and interpolateOklch avoid spurious rainbow hues on neutral black/grey/white transitions', () => {
  const s = createSmoother({ mode: 'linear', count: 2, colorSpace: 'oklab', settlingMs: 150 }, fixedClock().now)
  const white = solid(1, 1, 1, 2)
  s.setTarget(white, 0)
  for (let t = 0; t <= 160; t += PERIOD) {
    const frame = s.tick(t)
    if (!frame) continue
    // R, G, B stay equal (achromatic) at every intermediate tick.
    const r = frame[0]!
    const g = frame[1]!
    const b = frame[2]!
    assert.ok(Math.abs(r - g) < 1e-5 && Math.abs(g - b) < 1e-5, `t=${t}: neutral drift (${r}, ${g}, ${b})`)
  }

  // interpolateOklch falls back to Cartesian OKLab when min(C_from, C_to) < 1e-4.
  const neutral = { L: 0.5, a: 0, b: 0 }
  const red = linearToOklab({ r: 1, g: 0, b: 0 })
  const mid = interpolateOklch(neutral, red, 0.5)
  assert.ok(Math.abs(mid.a - red.a * 0.5) < 1e-12)
  assert.ok(Math.abs(mid.b - red.b * 0.5) < 1e-12)
})

test('rejects invalid colorSpace option', () => {
  assert.throws(
    () => createSmoother({ mode: 'linear', count: 1, colorSpace: 'hsv' as never }, fixedClock().now),
    RangeError
  )
})
