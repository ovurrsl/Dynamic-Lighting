import assert from 'node:assert/strict'
import test from 'node:test'

import {
  applySubtitleHudMask,
  createFlashGuard,
  shouldAllowLetterboxBorder
} from '#lib/engine/scene'
import { allocLedColors, type LedRect, type LinearGrid } from '#lib/engine/types'

function solidGrid (width: number, height: number, v: number): LinearGrid {
  const data = new Float32Array(width * height * 3)
  data.fill(v)
  return { width, height, data }
}

test('applySubtitleHudMask attenuates isolated bottom-center white spikes while preserving side/top LEDs', () => {
  const layout: LedRect[] = [
    { xMin: 0.4, xMax: 0.6, yMin: 0.0, yMax: 0.1 }, // 0: top center
    { xMin: 0.05, xMax: 0.15, yMin: 0.85, yMax: 1.0 }, // 1: bottom left (dark)
    { xMin: 0.45, xMax: 0.55, yMin: 0.85, yMax: 1.0 }, // 2: bottom center (white subtitle spike)
    { xMin: 0.85, xMax: 0.95, yMin: 0.85, yMax: 1.0 } // 3: bottom right (dark)
  ]
  const base = new Float32Array([
    0.9, 0.2, 0.1, // top center
    0.05, 0.05, 0.05, // bottom left
    0.95, 0.95, 0.95, // bottom center spike
    0.05, 0.05, 0.05 // bottom right
  ])

  // Disabled or low score leaves colours untouched.
  const untouchedDisabled = applySubtitleHudMask(base.slice(), layout, 0.9, false)
  assert.deepEqual(untouchedDisabled, base)
  const untouchedLowScore = applySubtitleHudMask(base.slice(), layout, 0.49, true)
  assert.deepEqual(untouchedLowScore, base)

  // Enabled with score >= 0.5 dampens only LED 2 toward the dark bottom baseline.
  const masked = applySubtitleHudMask(base.slice(), layout, 0.9, true)
  assert.deepEqual(masked.slice(0, 3), base.slice(0, 3), 'top LED untouched')
  assert.deepEqual(masked.slice(3, 6), base.slice(3, 6), 'bottom-left LED untouched')
  assert.deepEqual(masked.slice(9, 12), base.slice(9, 12), 'bottom-right LED untouched')
  assert.ok(masked[6]! < 0.4 && masked[7]! < 0.4 && masked[8]! < 0.4, `subtitle spike attenuated to ${masked[6]}`)
})

test('shouldAllowLetterboxBorder blocks dark-scene crops when smart separation is enabled and score < 0.5', () => {
  assert.equal(shouldAllowLetterboxBorder(0.1, false), true)
  assert.equal(shouldAllowLetterboxBorder(0.1, true), false)
  assert.equal(shouldAllowLetterboxBorder(0.49, true), false)
  assert.equal(shouldAllowLetterboxBorder(0.5, true), true)
  assert.equal(shouldAllowLetterboxBorder(0.95, true), true)
  assert.equal(shouldAllowLetterboxBorder(Number.NaN, true), false)
})

test('createFlashGuard triggers per-frame on sudden bright flash jump and recovers smoothly', () => {
  const guard = createFlashGuard({ maxJump: 0.45, minGain: 0.4, recoveryMs: 1500 })
  assert.equal(guard.observeGrid(solidGrid(8, 8, 0.05), 0), 1)
  // Sudden jump to bright white (+0.90 > 0.45) triggers immediately on that frame.
  const flashGain = guard.observeGrid(solidGrid(8, 8, 0.95), 16)
  assert.equal(flashGain, 0.4)

  const colors = allocLedColors(2)
  colors.fill(1)
  guard.applyGain(colors)
  assert.ok(Math.abs(colors[0]! - 0.4) < 1e-6)

  // Recovers smoothly over recoveryMs without jumping back to 1 immediately.
  const midGain = guard.observeGrid(solidGrid(8, 8, 0.95), 766)
  assert.ok(midGain > 0.65 && midGain < 0.75, `mid recovery gain ${midGain}`)
  const fullGain = guard.observeGrid(solidGrid(8, 8, 0.95), 1600)
  assert.equal(fullGain, 1)

  guard.reset()
  assert.equal(guard.currentGain(), 1)
})

test('createFlashGuard triggers on rapid dark/bright strobe flips within 1 second', () => {
  const guard = createFlashGuard({ maxJump: 0.8, flipsPerSec: 3, minGain: 0.4, recoveryMs: 1500 })
  // Sub-maxJump swings (0.35 each) that flip direction rapidly.
  assert.equal(guard.observeGrid(solidGrid(4, 4, 0.1), 0), 1)
  assert.equal(guard.observeGrid(solidGrid(4, 4, 0.45), 100), 1) // up (+0.35)
  assert.equal(guard.observeGrid(solidGrid(4, 4, 0.1), 200), 1) // flip 1 (down)
  assert.equal(guard.observeGrid(solidGrid(4, 4, 0.45), 300), 1) // flip 2 (up)
  const g3 = guard.observeGrid(solidGrid(4, 4, 0.1), 400) // flip 3 (down) -> triggers!
  assert.equal(g3, 0.4)
})
