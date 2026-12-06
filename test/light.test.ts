import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildSrgbToLinearLut,
  clamp01,
  encodeAfxPayload,
  encodeLinear16,
  encodeLinear8,
  linearToSrgb,
  srgbToLinear
} from '#lib/light'

function readUint16Triples (bytes: Uint8Array): Array<[number, number, number]> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const out: Array<[number, number, number]> = []
  for (let i = 0; i < bytes.byteLength; i += 6) {
    out.push([view.getUint16(i, false), view.getUint16(i + 2, false), view.getUint16(i + 4, false)])
  }
  return out
}

test('encodeAfxPayload writes big-endian 16-bit channels and clamps/rounds out-of-range and non-finite inputs', () => {
  const bytes = encodeAfxPayload([
    { r: 0, g: 258, b: 65535 },
    { r: -10, g: 70000, b: 123.6 },
    { r: Number.NaN, g: Number.POSITIVE_INFINITY, b: Number.NEGATIVE_INFINITY },
    { r: -0.4, g: 65534.8, b: 0.4 }
  ])
  assert.equal(bytes.byteLength, 24)
  assert.deepEqual(readUint16Triples(bytes), [
    [0, 258, 65535],
    [0, 65535, 124],
    [0, 0, 0],
    [0, 65535, 0]
  ])
  assert.equal(encodeAfxPayload([]).byteLength, 0)
})

test('linearToSrgb and srgbToLinear invert each other across [0, 1]', () => {
  assert.equal(srgbToLinear(0), 0)
  assert.equal(linearToSrgb(0), 0)
  assert.ok(Math.abs(srgbToLinear(1) - 1) < 1e-12)
  assert.ok(Math.abs(linearToSrgb(1) - 1) < 1e-12)

  // Linear segment below the knee.
  assert.ok(Math.abs(linearToSrgb(0.002) - 0.002 * 12.92) < 1e-12)
  assert.ok(Math.abs(srgbToLinear(0.02) - 0.02 / 12.92) < 1e-12)

  for (let i = 0; i <= 100; i++) {
    const x = i / 100
    assert.ok(Math.abs(linearToSrgb(srgbToLinear(x)) - x) < 1e-6, `sRGB round-trip at ${x}`)
    assert.ok(Math.abs(srgbToLinear(linearToSrgb(x)) - x) < 1e-6, `linear round-trip at ${x}`)
  }
})

test('clamp01, LUT, encodeLinear16 and encodeLinear8 match expected encoding', () => {
  assert.equal(clamp01(-0.5), 0)
  assert.equal(clamp01(0.5), 0.5)
  assert.equal(clamp01(1.5), 1)

  const lut = buildSrgbToLinearLut()
  assert.equal(lut.length, 256)
  assert.equal(lut[0], 0)
  assert.equal(lut[255], 1)

  const u16 = encodeLinear16(new Float32Array([-0.5, 0.5, 1.5, Number.NaN, 0, 1]))
  assert.deepEqual(readUint16Triples(u16), [
    [0, 32768, 65535],
    [0, 0, 65535]
  ])

  const u8 = encodeLinear8(new Float32Array([-0.5, 0.5, 1.5, Number.NaN]))
  assert.deepEqual(Array.from(u8), [0, 128, 255, 0])
})
