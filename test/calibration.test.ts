import assert from 'node:assert/strict'
import test from 'node:test'

import {
  MONITOR_SIZE_PRESETS,
  activeLedCount,
  applyMonitorPreset,
  applyQuickStart,
  calibrationCssAt,
  estimateMonitorEdgeCounts,
  makeLedIndexStart,
  mirrorRearMount,
  nudgeStartOffset,
  renderCalibrationColors,
  reverseDirection
} from '#lib/engine/calibration'
import { REFERENCE_LAYOUT, classicLayout, type ClassicLayoutSpec } from '#lib/engine/layout'
import { DEFAULT_ENGINE_CONFIG } from '#lib/engine/config'
import { FrameParser } from '#lib/engine/protocol'
import { buildLedColorsAfxFrame } from '#lib/web-serial'

function rectEqual (
  a: { xMin: number; xMax: number; yMin: number; yMax: number },
  b: { xMin: number; xMax: number; yMin: number; yMax: number }
): void {
  const eps = 1e-9
  assert.ok(Math.abs(a.xMin - b.xMin) < eps, `xMin mismatch: ${a.xMin} vs ${b.xMin}`)
  assert.ok(Math.abs(a.xMax - b.xMax) < eps, `xMax mismatch: ${a.xMax} vs ${b.xMax}`)
  assert.ok(Math.abs(a.yMin - b.yMin) < eps, `yMin mismatch: ${a.yMin} vs ${b.yMin}`)
  assert.ok(Math.abs(a.yMax - b.yMax) < eps, `yMax mismatch: ${a.yMax} vs ${b.yMax}`)
}

test('makeLedIndexStart rotates clicked LED to wire index 0 with and without gaps/ccw', () => {
  const cw = { ...REFERENCE_LAYOUT }
  const cwBefore = classicLayout(cw)
  for (const idx of [0, 1, 17, 54, 107]) {
    const updated = makeLedIndexStart(cw, idx)
    const cwAfter = classicLayout(updated)
    rectEqual(cwAfter[0]!, cwBefore[idx]!)
  }

  const withGapCcw: ClassicLayoutSpec = {
    ...REFERENCE_LAYOUT,
    start: 'bottom-right',
    clockwise: false,
    offset: 12,
    gap: { position: 70, length: 6 }
  }
  assert.equal(activeLedCount(withGapCcw), 102)
  const beforeGap = classicLayout(withGapCcw)
  const updatedGap = makeLedIndexStart(withGapCcw, 37)
  const afterGap = classicLayout(updatedGap)
  assert.equal(afterGap.length, 102)
  rectEqual(afterGap[0]!, beforeGap[37]!)
})

test('nudgeStartOffset wraps positive and negative offsets around active LED count', () => {
  const base: ClassicLayoutSpec = { ...REFERENCE_LAYOUT, offset: 2 }
  const back5 = nudgeStartOffset(base, -5)
  assert.equal(back5.offset, 105)
  const fwd5 = nudgeStartOffset(back5, 5)
  assert.equal(fwd5.offset, 2)
})

test('reverseDirection flips clockwise while preserving the exact physical LED at index 0', () => {
  const specs: ClassicLayoutSpec[] = [
    { ...REFERENCE_LAYOUT, start: 'top-left', clockwise: true, offset: 0 },
    { ...REFERENCE_LAYOUT, start: 'bottom-right', clockwise: false, offset: 17 },
    { ...REFERENCE_LAYOUT, start: 'bottom-left', clockwise: true, offset: 8, gap: { position: 68, length: 8 } }
  ]

  for (const spec of specs) {
    const before = classicLayout(spec)
    const reversed = reverseDirection(spec)
    assert.equal(reversed.clockwise, !spec.clockwise)
    const after = classicLayout(reversed)
    rectEqual(after[0]!, before[0]!)
    // Index 1 should now step to the opposite neighbour compared to before
    if (before.length > 2) {
      rectEqual(after[1]!, before[before.length - 1]!)
    }
  }
})

test('mirrorRearMount mirrors corners, swaps left/right counts, and flips clockwise', () => {
  const asymmetric: ClassicLayoutSpec = {
    ...REFERENCE_LAYOUT,
    left: 15,
    right: 21,
    start: 'bottom-left',
    clockwise: true,
    offset: 4
  }
  const mirrored = mirrorRearMount(asymmetric)
  assert.equal(mirrored.start, 'bottom-right')
  assert.equal(mirrored.left, 21)
  assert.equal(mirrored.right, 15)
  assert.equal(mirrored.clockwise, false)
  assert.equal(mirrored.offset, 4)

  const back = mirrorRearMount(mirrored)
  assert.deepEqual(back, asymmetric)
})

test('applyQuickStart sets corners and bottom-center presets accurately', () => {
  const topLeft = applyQuickStart(REFERENCE_LAYOUT, 'top-left-ccw')
  assert.equal(topLeft.start, 'top-left')
  assert.equal(topLeft.clockwise, false)
  assert.equal(topLeft.offset, 0)

  const bottomCenterCw = applyQuickStart(REFERENCE_LAYOUT, 'bottom-center-cw')
  assert.equal(bottomCenterCw.start, 'bottom-right')
  assert.equal(bottomCenterCw.clockwise, true)
  assert.equal(bottomCenterCw.offset, Math.floor(REFERENCE_LAYOUT.bottom / 2))
  const cwRects = classicLayout(bottomCenterCw)
  // LED 0 should sit near the bottom edge center (x ~ 0.5, y > 0.85)
  const cwCenter0 = (cwRects[0]!.xMin + cwRects[0]!.xMax) * 0.5
  assert.ok(cwCenter0 > 0.45 && cwCenter0 < 0.55)
  assert.ok(cwRects[0]!.yMin > 0.85)

  const bottomCenterCcw = applyQuickStart(REFERENCE_LAYOUT, 'bottom-center-ccw')
  assert.equal(bottomCenterCcw.start, 'bottom-left')
  assert.equal(bottomCenterCcw.clockwise, false)
  assert.equal(bottomCenterCcw.offset, Math.floor(REFERENCE_LAYOUT.bottom / 2))
  const ccwRects = classicLayout(bottomCenterCcw)
  const ccwCenter0 = (ccwRects[0]!.xMin + ccwRects[0]!.xMax) * 0.5
  assert.ok(ccwCenter0 > 0.45 && ccwCenter0 < 0.55)
  assert.ok(ccwRects[0]!.yMin > 0.85)
})

test('calibration pattern generators produce expected marker, chase, edges, and single colors', () => {
  const rects = classicLayout(REFERENCE_LAYOUT)
  const count = rects.length

  // marker: LED 0 white, LED 1 green, LED 4 red, last LED blue
  const markerColors = renderCalibrationColors(rects, { mode: 'marker', singleIndex: 0, chaseStep: 0 }, 1)
  assert.equal(markerColors.length, count * 3)
  assert.ok(markerColors[0]! > 0.99 && markerColors[1]! > 0.99 && markerColors[2]! > 0.99)
  assert.equal(calibrationCssAt(0, count, rects[0], { mode: 'marker', singleIndex: 0, chaseStep: 0 }), 'rgb(255, 255, 255)')
  // LED 1 green dominant
  assert.ok(markerColors[4]! > markerColors[3]! && markerColors[4]! > markerColors[5]!)
  // LED 4 red dominant
  assert.ok(markerColors[12]! > markerColors[13]! && markerColors[12]! > markerColors[14]!)
  // Last LED blue dominant
  const lastOff = (count - 1) * 3
  assert.ok(markerColors[lastOff + 2]! > markerColors[lastOff]! && markerColors[lastOff + 2]! > markerColors[lastOff + 1]!)

  // edges: top midpoint red, right midpoint green, bottom midpoint blue, left midpoint yellow
  const topMid = Math.floor(REFERENCE_LAYOUT.top / 2)
  assert.equal(calibrationCssAt(topMid, count, rects[topMid], { mode: 'edges', singleIndex: 0, chaseStep: 0 }), 'rgb(240, 69, 69)')
  const rightMid = REFERENCE_LAYOUT.top + Math.floor(REFERENCE_LAYOUT.right / 2)
  assert.equal(calibrationCssAt(rightMid, count, rects[rightMid], { mode: 'edges', singleIndex: 0, chaseStep: 0 }), 'rgb(33, 196, 94)')
  const bottomMid = REFERENCE_LAYOUT.top + REFERENCE_LAYOUT.right + Math.floor(REFERENCE_LAYOUT.bottom / 2)
  assert.equal(calibrationCssAt(bottomMid, count, rects[bottomMid], { mode: 'edges', singleIndex: 0, chaseStep: 0 }), 'rgb(59, 130, 245)')
  const leftMid = REFERENCE_LAYOUT.top + REFERENCE_LAYOUT.right + REFERENCE_LAYOUT.bottom + Math.floor(REFERENCE_LAYOUT.left / 2)
  assert.equal(calibrationCssAt(leftMid, count, rects[leftMid], { mode: 'edges', singleIndex: 0, chaseStep: 0 }), 'rgb(250, 204, 20)')

  // chase: head index matches chaseStep
  assert.equal(calibrationCssAt(10, count, rects[10], { mode: 'chase', singleIndex: 0, chaseStep: 10 }), 'rgb(255, 255, 255)')

  // single: target index white, neighbours warm amber
  assert.equal(calibrationCssAt(5, count, rects[5], { mode: 'single', singleIndex: 5, chaseStep: 0 }), 'rgb(255, 255, 255)')
  assert.notEqual(calibrationCssAt(4, count, rects[4], { mode: 'single', singleIndex: 5, chaseStep: 0 }), 'rgb(5, 5, 8)')

  // Wire serialization produces a valid Afx packet
  const wire = buildLedColorsAfxFrame(DEFAULT_ENGINE_CONFIG, markerColors)
  const parser = new FrameParser()
  const parsed = parser.push(wire)
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0]!.kind, 'Afx')
  assert.equal(parser.stats.badChecksum, 0)
  // First LED (wire index 0) is full linear white (65535 per channel)
  const p = parsed[0]!.payload
  assert.equal(((p[0]! << 8) | p[1]!), 65535)
  assert.equal(((p[2]! << 8) | p[3]!), 65535)
  assert.equal(((p[4]! << 8) | p[5]!), 65535)
})

test('estimateMonitorEdgeCounts and applyMonitorPreset compute edge counts and clear stale gaps', () => {
  const est27 = estimateMonitorEdgeCounts(27, 16 / 9, 60)
  assert.ok(est27.top >= 32 && est27.top <= 36, `expected 27" top in 32..36, got ${est27.top}`)
  assert.ok(est27.right >= 16 && est27.right <= 21, `expected 27" side in 16..21, got ${est27.right}`)
  assert.equal(est27.total, (est27.top + est27.right) * 2)

  const est34 = estimateMonitorEdgeCounts(34, 21 / 9, 60)
  assert.ok(est34.top > est34.right * 1.8)
  assert.ok(Math.abs(est34.aspectRatio - 21 / 9) < 1e-9)

  const withGap: ClassicLayoutSpec = {
    ...REFERENCE_LAYOUT,
    offset: 12,
    gap: { position: 90, length: 10 }
  }
  const applied = applyMonitorPreset(withGap, '24-16x9', 30)
  assert.equal(applied.gap, undefined)
  assert.equal(applied.offset, 0)
  const rects = classicLayout(applied)
  assert.equal(rects.length, (applied.top + applied.right) * 2)
  assert.equal(MONITOR_SIZE_PRESETS.length, 5)
})
