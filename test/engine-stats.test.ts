import assert from 'node:assert/strict'
import test from 'node:test'

import { createArrivalMeter, createLatencyTracker, createValueMeter } from '#lib/engine/stats'

test('createArrivalMeter returns finite fps 0 when arrivals share the same timestamp (newest === oldest)', () => {
  const meter = createArrivalMeter()
  meter.mark(1000)
  let snap = meter.snapshot(1000)
  assert.equal(snap.fps, 0)
  assert.equal(snap.samples, 1)

  meter.mark(1000)
  meter.mark(1000)
  snap = meter.snapshot(1000)
  assert.equal(snap.samples, 3)
  assert.equal(snap.total, 3)
  assert.equal(snap.gaps, 0)
  assert.equal(snap.p50, 0)
  assert.equal(snap.p99, 0)
  assert.equal(snap.max, 0)
  assert.equal(snap.fps, 0)
  assert.ok(Number.isFinite(snap.fps))
  assert.equal(JSON.parse(JSON.stringify(snap)).fps, 0)
})

test('createArrivalMeter computes rate, percentiles, gaps and window eviction', () => {
  const meter = createArrivalMeter({ windowMs: 1000, gapMs: 25, capacity: 8 })
  meter.mark(100)
  meter.mark(110)
  meter.mark(120)
  meter.mark(160) // 40 ms gap (> 25)

  const snap = meter.snapshot(200)
  assert.equal(snap.samples, 4)
  assert.equal(snap.total, 4)
  assert.equal(snap.gaps, 1)
  assert.equal(snap.p50, 10)
  assert.equal(snap.p95, 40)
  assert.equal(snap.p99, 40)
  assert.equal(snap.max, 40)
  assert.equal(snap.fps, 3 / 60 * 1000)

  // Window past all arrivals reports 0 fps/samples while retaining forever counters.
  const emptyWindow = meter.snapshot(2000)
  assert.equal(emptyWindow.fps, 0)
  assert.equal(emptyWindow.samples, 0)
  assert.equal(emptyWindow.gaps, 1)
  assert.equal(emptyWindow.total, 4)

  meter.reset()
  const resetSnap = meter.snapshot(2000)
  assert.deepEqual(resetSnap, { fps: 0, p50: 0, p95: 0, p99: 0, max: 0, samples: 0, gaps: 0, total: 0 })
})

test('createLatencyTracker tracks latency p50/p95/max and output interval jitter', () => {
  const tracker = createLatencyTracker(16)
  for (let i = 0; i < 20; i++) {
    tracker.recordLatency(i === 19 ? 25 : 4)
    tracker.recordOutput(1000 + i * (i === 19 ? 20 : 10))
  }
  const snap = tracker.snapshot(1220)
  assert.equal(snap.samples, 16)
  assert.equal(snap.latencyP50Ms, 4)
  assert.equal(snap.latencyP95Ms, 25)
  assert.equal(snap.latencyMaxMs, 25)
  assert.ok(snap.jitterMs > 0)
  assert.ok(snap.outputFps > 0)

  tracker.reset()
  assert.deepEqual(tracker.snapshot(1220), {
    latencyP50Ms: 0,
    latencyP95Ms: 0,
    latencyMaxMs: 0,
    jitterMs: 0,
    outputFps: 0,
    samples: 0
  })
})

test('createArrivalMeter and createValueMeter reject invalid options', () => {
  assert.throws(() => createArrivalMeter({ windowMs: 0 }), RangeError)
  assert.throws(() => createArrivalMeter({ gapMs: -1 }), RangeError)
  assert.throws(() => createArrivalMeter({ capacity: 1 }), RangeError)
  assert.throws(() => createValueMeter(0), RangeError)
  assert.throws(() => createValueMeter(1.5), RangeError)
})
