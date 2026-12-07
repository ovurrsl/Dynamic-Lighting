import assert from 'node:assert/strict'
import test from 'node:test'

import { createFrameHealth, rgbaMean } from '#lib/capture-health'

test('a dark frame held past the window is black, and a repeated bright frame is frozen', () => {
  const health = createFrameHealth({ blackMean: 8, holdMs: 1000 })
  const black = new Uint8ClampedArray(64)
  assert.equal(rgbaMean(black), 0)
  assert.equal(health.observe(black, 0), null)
  assert.equal(health.observe(black, 999), null)
  assert.equal(health.observe(black, 1000), 'black')

  health.reset()
  const bright = new Uint8ClampedArray(64)
  bright.fill(200)
  assert.equal(health.observe(bright, 0), null)
  assert.equal(health.observe(bright, 500), null)
  assert.equal(health.observe(bright, 1500), 'frozen')

  const changed = new Uint8ClampedArray(bright)
  changed[0] = 10
  assert.equal(health.observe(changed, 1600), null)
})
