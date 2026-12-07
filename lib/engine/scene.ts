import type { LedColors, LedRect, LinearGrid } from '#lib/engine/types'
import { clamp01 } from '#lib/light'

/**
 * Pure scene-protection guards for P2.4+:
 * 1. Subtitle / HUD spike masking on the bottom-center edge.
 * 2. Smart letterbox / dark-scene gating so dark horror/space scenes aren't
 *    mistakenly cropped by `BorderDetector`.
 * 3. Per-frame flash / strobe eye protection that reacts within one frame on
 *    `LinearGrid` luminance jumps or rapid flips.
 */

function lumaOf (r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function isBottomEdge (rect: LedRect): boolean {
  return rect.yMin >= 0.75 && rect.xMax > rect.xMin && rect.yMax > rect.yMin
}

function isBottomCenter (rect: LedRect): boolean {
  const cx = (rect.xMin + rect.xMax) * 0.5
  return isBottomEdge(rect) && cx >= 0.25 && cx <= 0.75
}

/**
 * Attenuates isolated high-brightness bottom-center subtitle/HUD spikes toward
 * the neighbouring bottom-edge baseline when `enabled && score >= 0.5`.
 */
export function applySubtitleHudMask (
  colors: LedColors,
  layout: readonly LedRect[],
  score: number,
  enabled: boolean
): LedColors {
  if (!enabled || !Number.isFinite(score) || score < 0.5) return colors
  const count = Math.min(layout.length, Math.floor(colors.length / 3))
  if (count === 0) return colors

  // Compute baseline colour from bottom-edge LEDs outside the subtitle box.
  let sideR = 0
  let sideG = 0
  let sideB = 0
  let sideN = 0
  for (let i = 0; i < count; i++) {
    const rect = layout[i]
    if (rect === undefined || !isBottomEdge(rect) || isBottomCenter(rect)) continue
    const off = i * 3
    sideR += colors[off] ?? 0
    sideG += colors[off + 1] ?? 0
    sideB += colors[off + 2] ?? 0
    sideN++
  }

  const baseR = sideN > 0 ? sideR / sideN : 0
  const baseG = sideN > 0 ? sideG / sideN : 0
  const baseB = sideN > 0 ? sideB / sideN : 0
  const baseLuma = lumaOf(baseR, baseG, baseB)
  const strength = clamp01((score - 0.5) * 2)
  const blend = 0.55 + 0.35 * strength

  for (let i = 0; i < count; i++) {
    const rect = layout[i]
    if (rect === undefined || !isBottomCenter(rect)) continue
    const off = i * 3
    const r = colors[off] ?? 0
    const g = colors[off + 1] ?? 0
    const b = colors[off + 2] ?? 0
    const ledLuma = lumaOf(r, g, b)
    // Only dampen isolated bright spikes (e.g. white subtitles on darker bottom).
    if (ledLuma > baseLuma + 0.12 && ledLuma > 0.25) {
      colors[off] = r + (baseR - r) * blend
      colors[off + 1] = g + (baseG - g) * blend
      colors[off + 2] = b + (baseB - b) * blend
    }
  }

  return colors
}

/**
 * Returns whether `BorderDetector` should remain active for the current frame.
 * When `smartSeparationEnabled` is true and `trueLetterboxScore < 0.5`, dark
 * horror/space scenes are prevented from triggering false black-bar crops.
 */
export function shouldAllowLetterboxBorder (
  trueLetterboxScore: number,
  smartSeparationEnabled: boolean
): boolean {
  if (!smartSeparationEnabled) return true
  if (!Number.isFinite(trueLetterboxScore)) return false
  return trueLetterboxScore >= 0.5
}

export interface FlashGuardOptions {
  /** Single-frame positive luma jump threshold to trigger protection. Default `0.45`. */
  maxJump?: number
  /** Dark<->bright flips within `windowMs` that trigger protection. Default `3`. */
  flipsPerSec?: number
  /** Minimum attenuation gain while protecting eyes. Default `0.40`. */
  minGain?: number
  /** Time in ms to recover smoothly back to `1.0`. Default `1500`. */
  recoveryMs?: number
  /** Sliding window in ms for counting rapid flips. Default `1000`. */
  windowMs?: number
}

export interface FlashGuard {
  observeGrid (grid: LinearGrid, now: number): number
  applyGain (colors: LedColors, gain?: number): LedColors
  currentGain (): number
  reset (): void
}

export function meanGridLuma (grid: LinearGrid): number {
  const { width, height, data } = grid
  const pixels = width * height
  if (pixels <= 0 || data.length < pixels * 3) return 0
  // Stride across large grids for constant-time per-frame overhead while keeping
  // tiny test grids exact.
  const stride = pixels > 256 ? 4 : 1
  let sum = 0
  let count = 0
  for (let p = 0; p < pixels; p += stride) {
    const off = p * 3
    sum += lumaOf(data[off] ?? 0, data[off + 1] ?? 0, data[off + 2] ?? 0)
    count++
  }
  return count > 0 ? sum / count : 0
}

export function createFlashGuard (options: FlashGuardOptions = {}): FlashGuard {
  const maxJump = options.maxJump ?? 0.45
  const flipsPerSec = options.flipsPerSec ?? 3
  const minGain = clamp01(options.minGain ?? 0.4)
  const recoveryMs = Math.max(100, options.recoveryMs ?? 1500)
  const windowMs = Math.max(100, options.windowMs ?? 1000)

  let prevLuma: number | null = null
  let prevDir = 0
  let lastNow: number | null = null
  let gain = 1
  let flipTimestamps: number[] = []

  return {
    observeGrid (grid: LinearGrid, now: number): number {
      const luma = meanGridLuma(grid)
      if (!Number.isFinite(now)) return gain

      if (lastNow !== null && now > lastNow && gain < 1) {
        const dt = now - lastNow
        gain = Math.min(1, gain + ((1 - minGain) * dt) / recoveryMs)
      }
      lastNow = now

      if (prevLuma !== null) {
        const delta = luma - prevLuma
        let triggered = false
        if (delta > maxJump) {
          triggered = true
        }
        if (Math.abs(delta) >= 0.2) {
          const dir = delta > 0 ? 1 : -1
          if (prevDir !== 0 && dir !== prevDir) {
            flipTimestamps.push(now)
          }
          prevDir = dir
        }

        const cutoff = now - windowMs
        while (flipTimestamps.length > 0 && (flipTimestamps[0] ?? 0) < cutoff) {
          flipTimestamps.shift()
        }
        if (flipTimestamps.length >= flipsPerSec) {
          triggered = true
        }
        if (triggered) {
          gain = Math.min(gain, minGain)
        }
      }

      prevLuma = luma
      return gain
    },

    applyGain (colors: LedColors, g = gain): LedColors {
      const factor = clamp01(g)
      if (factor >= 0.9999) return colors
      for (let i = 0; i < colors.length; i++) {
        colors[i] = (colors[i] ?? 0) * factor
      }
      return colors
    },

    currentGain (): number {
      return gain
    },

    reset (): void {
      prevLuma = null
      prevDir = 0
      lastNow = null
      gain = 1
      flipTimestamps = []
    }
  }
}
