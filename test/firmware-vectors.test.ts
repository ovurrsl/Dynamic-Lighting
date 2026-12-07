import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { renderCalibrationColors } from '#lib/engine/calibration'
import { DEFAULT_ENGINE_CONFIG, resolveLayout } from '#lib/engine/config'
import { DITHER16_STEP, stepTemporalDither16 } from '#lib/engine/dither'
import { REFERENCE_LAYOUT, ledCount } from '#lib/engine/layout'
import { FrameParser, frameSize } from '#lib/engine/protocol'
import { SERIAL_BAUD_RATE, buildLedColorsAfxFrame, buildSolidAfxFrame } from '#lib/web-serial'

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const SKETCH_PATH = join(ROOT, 'AmbiFluxSerialAfx', 'AmbiFluxSerialAfx.ino')

function readDefineNumber (source: string, name: string): number {
  const match = new RegExp(`^#define\\s+${name}\\s+(\\d+)`, 'm').exec(source)
  assert.ok(match !== null, `Missing #define ${name} in AmbiFluxSerialAfx.ino`)
  return Number(match[1])
}

test('AmbiFluxSerialAfx.ino constants and GRB order match host Afx protocol and engine invariants', () => {
  const sketch = readFileSync(SKETCH_PATH, 'utf8')

  const fwLedCount = readDefineNumber(sketch, 'LED_COUNT')
  const fwBaudRate = readDefineNumber(sketch, 'BAUD_RATE')
  const fwFrameBytes = readDefineNumber(sketch, 'AFX_FRAME_BYTES')
  const fwRxBuffer = readDefineNumber(sketch, 'RX_BUFFER_SIZE')
  const fwDitherStep = readDefineNumber(sketch, 'DITHER16_STEP')

  assert.equal(fwLedCount, ledCount(REFERENCE_LAYOUT))
  assert.equal(fwBaudRate, SERIAL_BAUD_RATE)
  assert.equal(fwFrameBytes, frameSize('Afx', fwLedCount))
  assert.ok(fwRxBuffer > fwFrameBytes, `RX_BUFFER_SIZE (${fwRxBuffer}) must exceed one Afx frame (${fwFrameBytes})`)
  assert.equal(fwDitherStep, DITHER16_STEP)

  // Firmware performs NEO_GRB permutation while host default order stays logical "rgb" (no double swap).
  assert.match(sketch, /\bNEO_GRB\b/)
  assert.equal(DEFAULT_ENGINE_CONFIG.colorOrder.order, 'rgb')
})

test('host stepTemporalDither16 matches firmware stepDither16 arithmetic on canonical vectors', () => {
  // Firmware invariant: exact multiples of 257 yield constant 8-bit level and 0 residual.
  for (const level of [0, 1, 100, 255]) {
    const step = stepTemporalDither16(level * 257, 0)
    assert.equal(step.out, level)
    assert.equal(step.residual, 0)
  }

  // Half-step code 128 oscillates between 0 and 1 so its time average converges near 128/65535 (~0.5 of level 1).
  let res = 0
  let sum = 0
  const samples = 200
  for (let i = 0; i < samples; i++) {
    const next = stepTemporalDither16(128, res)
    sum += next.out
    res = next.residual
    assert.ok(res >= -256 && res <= 256)
  }
  const avg = sum / samples
  assert.ok(avg > 0.45 && avg < 0.55, `Expected ~0.5 average for code 128, got ${avg}`)
})

test('canonical Afx test vectors (blackout, white, RGB primaries, calibration marker) round-trip cleanly', () => {
  const parser = new FrameParser({ maxLeds: 108 })
  const rects = resolveLayout(DEFAULT_ENGINE_CONFIG)
  assert.equal(rects.length, 108)

  const vectors = [
    buildSolidAfxFrame(DEFAULT_ENGINE_CONFIG, [0, 0, 0]),
    buildSolidAfxFrame(DEFAULT_ENGINE_CONFIG, [1, 1, 1]),
    buildSolidAfxFrame(DEFAULT_ENGINE_CONFIG, [1, 0, 0]),
    buildSolidAfxFrame(DEFAULT_ENGINE_CONFIG, [0, 1, 0]),
    buildSolidAfxFrame(DEFAULT_ENGINE_CONFIG, [0, 0, 1]),
    buildLedColorsAfxFrame(
      DEFAULT_ENGINE_CONFIG,
      renderCalibrationColors(rects, { mode: 'marker', singleIndex: 0, chaseStep: 0 }, 0.7)
    )
  ]

  let parsedCount = 0
  for (const packet of vectors) {
    assert.equal(packet.length, frameSize('Afx', 108))
    const frames = parser.push(packet)
    assert.equal(frames.length, 1)
    assert.equal(frames[0]!.kind, 'Afx')
    assert.equal(frames[0]!.count, 108)
    parsedCount++
  }

  assert.equal(parsedCount, vectors.length)
  assert.equal(parser.stats.badChecksum, 0)
  assert.equal(parser.stats.countMismatch, 0)
})
