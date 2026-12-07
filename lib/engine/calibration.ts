import {
  LAYOUT_DEFAULTS,
  classicLayout,
  ledCount,
  type ClassicLayoutSpec,
  type Corner
} from '#lib/engine/layout'
import { allocLedColors, type LedColors, type LedRect } from '#lib/engine/types'

export type CalibrationMode = 'off' | 'marker' | 'chase' | 'edges' | 'single'

export type QuickStartPreset =
  | 'top-left-cw'
  | 'top-left-ccw'
  | 'top-right-cw'
  | 'top-right-ccw'
  | 'bottom-right-cw'
  | 'bottom-right-ccw'
  | 'bottom-left-cw'
  | 'bottom-left-ccw'
  | 'bottom-center-cw'
  | 'bottom-center-ccw'

export interface CalibrationState {
  mode: CalibrationMode
  singleIndex: number
  chaseStep: number
}

export type RgbTriple = readonly [number, number, number]

function mod (v: number, n: number): number {
  if (n <= 0) return 0
  return ((v % n) + n) % n
}

function clamp01 (v: number): number {
  if (!Number.isFinite(v)) return 0
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function srgbToLinearChannel (c: number): number {
  const x = clamp01(c)
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
}

/** Active LED count along the classic strip after removing any gap. */
export function activeLedCount (spec: ClassicLayoutSpec): number {
  const gapLen = spec.gap?.length ?? 0
  return Math.max(1, ledCount(spec) - gapLen)
}

/**
 * Returns a new layout spec where the LED currently at wire index
 * `clickedWireIndex` becomes wire index `0`.
 */
export function makeLedIndexStart (
  spec: ClassicLayoutSpec,
  clickedWireIndex: number
): ClassicLayoutSpec {
  const total = activeLedCount(spec)
  const currentOffset = spec.offset ?? LAYOUT_DEFAULTS.offset
  const step = Number.isFinite(clickedWireIndex) ? Math.trunc(clickedWireIndex) : 0
  return {
    ...spec,
    offset: mod(currentOffset + step, total)
  }
}

/** Shifts `offset` by `delta` wrapped into `[0, activeLedCount(spec))`. */
export function nudgeStartOffset (
  spec: ClassicLayoutSpec,
  delta: number
): ClassicLayoutSpec {
  const total = activeLedCount(spec)
  const currentOffset = spec.offset ?? LAYOUT_DEFAULTS.offset
  const step = Number.isFinite(delta) ? Math.trunc(delta) : 0
  return {
    ...spec,
    offset: mod(currentOffset + step, total)
  }
}

function sameRect (a: LedRect, b: LedRect): boolean {
  const eps = 1e-9
  return (
    Math.abs(a.xMin - b.xMin) < eps &&
    Math.abs(a.xMax - b.xMax) < eps &&
    Math.abs(a.yMin - b.yMin) < eps &&
    Math.abs(a.yMax - b.yMax) < eps
  )
}

function rectCenter (r: LedRect): { x: number; y: number } {
  return { x: (r.xMin + r.xMax) * 0.5, y: (r.yMin + r.yMax) * 0.5 }
}

/**
 * Flips strip travel direction (`clockwise: !spec.clockwise`) while keeping the
 * exact same physical LED rectangle at wire index `0`.
 */
export function reverseDirection (spec: ClassicLayoutSpec): ClassicLayoutSpec {
  const flippedClockwise = !spec.clockwise
  const currentRects = classicLayout(spec)
  const anchorRect = currentRects[0]
  if (anchorRect === undefined) {
    return { ...spec, clockwise: flippedClockwise }
  }

  const reversedZero = classicLayout({
    ...spec,
    clockwise: flippedClockwise,
    offset: 0
  })

  let matchedIndex = reversedZero.findIndex((rect) => sameRect(rect, anchorRect))
  if (matchedIndex < 0) {
    const target = rectCenter(anchorRect)
    let bestDist = Infinity
    for (let i = 0; i < reversedZero.length; i++) {
      const candidate = reversedZero[i]
      if (candidate === undefined) continue
      const c = rectCenter(candidate)
      const dist = (c.x - target.x) ** 2 + (c.y - target.y) ** 2
      if (dist < bestDist) {
        bestDist = dist
        matchedIndex = i
      }
    }
  }

  return {
    ...spec,
    clockwise: flippedClockwise,
    offset: Math.max(0, matchedIndex)
  }
}

function mirrorCornerHorizontal (corner: Corner): Corner {
  switch (corner) {
    case 'top-left': return 'top-right'
    case 'top-right': return 'top-left'
    case 'bottom-left': return 'bottom-right'
    case 'bottom-right': return 'bottom-left'
  }
}

/**
 * Corrects a strip configured from behind the monitor into front-facing
 * orientation: mirrors left/right corners, swaps left/right LED counts, and
 * flips clockwise direction while keeping `offset`.
 */
export function mirrorRearMount (spec: ClassicLayoutSpec): ClassicLayoutSpec {
  return {
    ...spec,
    left: spec.right,
    right: spec.left,
    start: mirrorCornerHorizontal(spec.start),
    clockwise: !spec.clockwise
  }
}

/** Applies a one-click starting corner or bottom-center preset. */
export function applyQuickStart (
  spec: ClassicLayoutSpec,
  preset: QuickStartPreset
): ClassicLayoutSpec {
  switch (preset) {
    case 'top-left-cw': return { ...spec, start: 'top-left', clockwise: true, offset: 0 }
    case 'top-left-ccw': return { ...spec, start: 'top-left', clockwise: false, offset: 0 }
    case 'top-right-cw': return { ...spec, start: 'top-right', clockwise: true, offset: 0 }
    case 'top-right-ccw': return { ...spec, start: 'top-right', clockwise: false, offset: 0 }
    case 'bottom-right-cw': return { ...spec, start: 'bottom-right', clockwise: true, offset: 0 }
    case 'bottom-right-ccw': return { ...spec, start: 'bottom-right', clockwise: false, offset: 0 }
    case 'bottom-left-cw': return { ...spec, start: 'bottom-left', clockwise: true, offset: 0 }
    case 'bottom-left-ccw': return { ...spec, start: 'bottom-left', clockwise: false, offset: 0 }
    case 'bottom-center-cw':
      return {
        ...spec,
        start: 'bottom-right',
        clockwise: true,
        offset: Math.floor(spec.bottom / 2)
      }
    case 'bottom-center-ccw':
      return {
        ...spec,
        start: 'bottom-left',
        clockwise: false,
        offset: Math.floor(spec.bottom / 2)
      }
  }
}

/**
 * Generates normalized sRGB `[0..1]` color for one LED under a calibration
 * test pattern (`marker`, `chase`, `edges`, `single`).
 */
export function calibrationRgbAt (
  index: number,
  count: number,
  rect: LedRect | undefined,
  state: CalibrationState
): RgbTriple {
  if (count <= 0 || state.mode === 'off') return [0, 0, 0]
  const safeIndex = mod(index, count)

  switch (state.mode) {
    case 'marker': {
      if (safeIndex === 0) return [1, 1, 1]
      if (safeIndex >= 1 && safeIndex <= 3) return [0.13, 0.77, 0.37]
      if (safeIndex >= 4 && safeIndex <= 6) return [0.94, 0.27, 0.27]
      if (safeIndex === count - 1) return [0.23, 0.51, 0.96]
      return [0.06, 0.06, 0.08]
    }
    case 'chase': {
      const head = mod(Math.trunc(state.chaseStep), count)
      if (safeIndex === head) return [1, 1, 1]
      const dist = mod(head - safeIndex, count)
      if (dist >= 1 && dist <= 4) {
        const scale = 1 - dist * 0.2
        return [0.04 * scale, 0.71 * scale, 0.83 * scale]
      }
      return [0.03, 0.03, 0.05]
    }
    case 'edges': {
      if (rect === undefined || rect.xMax <= rect.xMin || rect.yMax <= rect.yMin) {
        return [0, 0, 0]
      }
      const cx = (rect.xMin + rect.xMax) * 0.5
      const cy = (rect.yMin + rect.yMax) * 0.5
      const dTop = cy
      const dRight = 1 - cx
      const dBottom = 1 - cy
      const dLeft = cx
      const minD = Math.min(dTop, dRight, dBottom, dLeft)
      if (minD === dTop) return [0.94, 0.27, 0.27]
      if (minD === dRight) return [0.13, 0.77, 0.37]
      if (minD === dBottom) return [0.23, 0.51, 0.96]
      return [0.98, 0.80, 0.08]
    }
    case 'single': {
      const target = mod(Math.trunc(state.singleIndex), count)
      if (safeIndex === target) return [1, 1, 1]
      if (safeIndex === mod(target - 1, count) || safeIndex === mod(target + 1, count)) {
        return [0.45, 0.30, 0.05]
      }
      return [0.02, 0.02, 0.03]
    }
  }
}

/** CSS `rgb(r, g, b)` color for one LED under a calibration test pattern. */
export function calibrationCssAt (
  index: number,
  count: number,
  rect: LedRect | undefined,
  state: CalibrationState
): string {
  const [r, g, b] = calibrationRgbAt(index, count, rect, state)
  return `rgb(${Math.round(clamp01(r) * 255)}, ${Math.round(clamp01(g) * 255)}, ${Math.round(clamp01(b) * 255)})`
}

/**
 * Renders linear `[0..1]` per-LED colors across `rects` for direct `Afx` wire
 * output during calibration.
 */
export function renderCalibrationColors (
  rects: readonly LedRect[],
  state: CalibrationState,
  brightness = 0.7
): LedColors {
  const count = rects.length
  const out = allocLedColors(count)
  const scale = clamp01(brightness)
  for (let i = 0; i < count; i++) {
    const rect = rects[i]
    if (rect === undefined || rect.xMax <= rect.xMin || rect.yMax <= rect.yMin) continue
    const [r, g, b] = calibrationRgbAt(i, count, rect, state)
    const off = i * 3
    out[off] = clamp01(srgbToLinearChannel(r) * scale)
    out[off + 1] = clamp01(srgbToLinearChannel(g) * scale)
    out[off + 2] = clamp01(srgbToLinearChannel(b) * scale)
  }
  return out
}

export type LedStripDensity = 30 | 60 | 144

export type MonitorSizePresetId = '24-16x9' | '27-16x9' | '32-16x9' | '34-21x9' | '49-32x9'

export interface MonitorSizePreset {
  readonly id: MonitorSizePresetId
  readonly label: string
  readonly diagonalInches: number
  readonly aspectRatio: number
}

export const MONITOR_SIZE_PRESETS: readonly MonitorSizePreset[] = Object.freeze([
  Object.freeze({ id: '24-16x9', label: '24" (16:9)', diagonalInches: 24, aspectRatio: 16 / 9 }),
  Object.freeze({ id: '27-16x9', label: '27" (16:9)', diagonalInches: 27, aspectRatio: 16 / 9 }),
  Object.freeze({ id: '32-16x9', label: '32" (16:9)', diagonalInches: 32, aspectRatio: 16 / 9 }),
  Object.freeze({ id: '34-21x9', label: '34" Ultrawide (21:9)', diagonalInches: 34, aspectRatio: 21 / 9 }),
  Object.freeze({ id: '49-32x9', label: '49" Süper Geniş (32:9)', diagonalInches: 49, aspectRatio: 32 / 9 })
])

export interface EstimatedEdgeCounts {
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly left: number
  readonly aspectRatio: number
  readonly total: number
}

/**
 * Estimates per-edge LED counts from monitor diagonal size, aspect ratio, and
 * strip density (`30`, `60`, or `144` LED/m), subtracting a small bezel
 * mounting setback on each side.
 */
export function estimateMonitorEdgeCounts (
  diagonalInches: number,
  aspectRatio: number,
  densityPerMeter: LedStripDensity,
  setbackCm = 2.5
): EstimatedEdgeCounts {
  const safeDiag = Number.isFinite(diagonalInches) && diagonalInches > 5 ? diagonalInches : 27
  const safeAspect = Number.isFinite(aspectRatio) && aspectRatio > 0.2 ? aspectRatio : 16 / 9
  const safeSetback = Number.isFinite(setbackCm) && setbackCm >= 0 ? setbackCm : 2.5

  const diagCm = safeDiag * 2.54
  const heightCm = diagCm / Math.hypot(safeAspect, 1)
  const widthCm = heightCm * safeAspect

  const usableW = Math.max(5, widthCm - 2 * safeSetback)
  const usableH = Math.max(5, heightCm - 2 * safeSetback)

  const horizontal = Math.max(1, Math.round((usableW / 100) * densityPerMeter))
  const vertical = Math.max(1, Math.round((usableH / 100) * densityPerMeter))

  return {
    top: horizontal,
    right: vertical,
    bottom: horizontal,
    left: vertical,
    aspectRatio: safeAspect,
    total: (horizontal + vertical) * 2
  }
}

/**
 * Applies a monitor size + strip density preset to a classic layout, resetting
 * `offset: 0` and clearing any stale `gap` whose position could exceed the new strip.
 */
export function applyMonitorPreset (
  spec: ClassicLayoutSpec,
  presetId: MonitorSizePresetId,
  densityPerMeter: LedStripDensity
): ClassicLayoutSpec {
  const preset = MONITOR_SIZE_PRESETS.find((p) => p.id === presetId) ?? MONITOR_SIZE_PRESETS[1]!
  const est = estimateMonitorEdgeCounts(preset.diagonalInches, preset.aspectRatio, densityPerMeter)
  const { gap: _removedGap, ...rest } = spec
  return {
    ...rest,
    top: est.top,
    right: est.right,
    bottom: est.bottom,
    left: est.left,
    aspectRatio: est.aspectRatio,
    offset: 0
  }
}
