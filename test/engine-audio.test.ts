import assert from 'node:assert/strict'
import test from 'node:test'

import { analyzeFftBands, renderAudioReactive } from '#lib/engine/audio'
import { allocLedColors } from '#lib/engine/types'

test('analyzeFftBands returns zero bands on silence or invalid parameters', () => {
  const silent = new Uint8Array(128)
  assert.deepEqual(analyzeFftBands(silent, 48000, 256), { bass: 0, mid: 0, treble: 0, energy: 0 })
  assert.deepEqual(analyzeFftBands(new Uint8Array(0), 48000, 256), { bass: 0, mid: 0, treble: 0, energy: 0 })
  assert.deepEqual(analyzeFftBands(silent, 0, 256), { bass: 0, mid: 0, treble: 0, energy: 0 })
  assert.deepEqual(analyzeFftBands(silent, 48000, 1), { bass: 0, mid: 0, treble: 0, energy: 0 })
})

test('analyzeFftBands separates bass (<250Hz), mid (250-2000Hz), and treble (>2000Hz)', () => {
  const sampleRate = 48000
  const fftSize = 256
  const hzPerBin = sampleRate / fftSize // 187.5 Hz/bin -> bin 0 = 93.75 Hz (bass)
  assert.equal(hzPerBin, 187.5)

  const bassOnly = new Uint8Array(128)
  bassOnly[0] = 255
  const bassBands = analyzeFftBands(bassOnly, sampleRate, fftSize)
  assert.ok(bassBands.bass > 0.99)
  assert.equal(bassBands.mid, 0)
  assert.equal(bassBands.treble, 0)
  assert.ok(bassBands.energy > 0.4)

  const midOnly = new Uint8Array(128)
  for (let i = 1; i <= 10; i++) {
    const freq = (i + 0.5) * hzPerBin
    if (freq >= 250 && freq < 2000) midOnly[i] = 255
  }
  const midBands = analyzeFftBands(midOnly, sampleRate, fftSize)
  assert.equal(midBands.bass, 0)
  assert.ok(midBands.mid > 0.99)
  assert.equal(midBands.treble, 0)

  const trebleOnly = new Uint8Array(128)
  for (let i = 0; i < 128; i++) {
    const freq = (i + 0.5) * hzPerBin
    if (freq >= 2000 && freq <= 16000) trebleOnly[i] = 255
  }
  const trebleBands = analyzeFftBands(trebleOnly, sampleRate, fftSize)
  assert.equal(trebleBands.bass, 0)
  assert.equal(trebleBands.mid, 0)
  assert.ok(trebleBands.treble > 0.99)
})

test('renderAudioReactive maps bands into [0, 1] linear RGB in place without allocation', () => {
  const out = allocLedColors(20)
  const bassOut = renderAudioReactive({ bass: 1, mid: 0, treble: 0, energy: 0.5 }, out)
  assert.equal(bassOut, out)

  for (let i = 0; i < out.length; i++) {
    assert.ok(Number.isFinite(out[i]!) && out[i]! >= 0 && out[i]! <= 1)
  }
  // Centre LEDs (around index 9-10) respond strongest to bass, edge LEDs respond less.
  const centerR = out[10 * 3]!
  const edgeR = out[0]!
  assert.ok(centerR > edgeR)

  // Treble drives the edges brighter than pure silence.
  renderAudioReactive({ bass: 0, mid: 0, treble: 1, energy: 0.2 }, out)
  assert.ok(out[2]! > out[10 * 3 + 2]!)

  // Sensitivity scales smoothly and clamps to [0, 1].
  renderAudioReactive({ bass: 0.8, mid: 0.8, treble: 0.8, energy: 0.8 }, out, { sensitivity: 4 })
  for (let i = 0; i < out.length; i++) {
    assert.ok(out[i]! >= 0 && out[i]! <= 1)
  }
})

test('renderAudioReactive rejects buffers whose length is not a multiple of 3', () => {
  assert.throws(() => renderAudioReactive({ bass: 0, mid: 0, treble: 0, energy: 0 }, new Float32Array(4)), RangeError)
})
