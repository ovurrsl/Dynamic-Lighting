import { kelvinToLinearRgb } from '#lib/engine/adjust'
import type { LedColors } from '#lib/engine/types'
import { clamp01, srgbToLinear } from '#lib/light'

/**
 * Pure, deterministic ambient effects rendered directly into linear-light
 * `LedColors` buffers (`Float32Array` of `count * 3`).
 *
 * Zero DOM APIs, zero `Math.random()`, zero per-frame allocations when `out`
 * is reused.
 */

export type EffectKind = 'breathing' | 'warm-white' | 'rainbow' | 'fireplace'

export const EFFECT_KINDS: readonly EffectKind[] = Object.freeze([
  'breathing',
  'warm-white',
  'rainbow',
  'fireplace'
] as const)

export interface EffectParams {
  /** Base linear RGB colour for `breathing` (default `[0.2, 0.45, 1.0]`). */
  color?: readonly [number, number, number]
  /** Speed multiplier (> 0, default `1`). */
  speed?: number
  /** Overall brightness multiplier in `[0, 1]` (default `1`). */
  intensity?: number
  /** Colour temperature in Kelvin for `warm-white` (default `2700`). */
  temperature?: number
}

const DEFAULT_BREATHING_COLOR: readonly [number, number, number] = [0.2, 0.45, 1.0]
const DEFAULT_WARM_TEMPERATURE = 2700

function finiteOr (value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback
}

function clampSpeed (speed: number | undefined): number {
  const s = finiteOr(speed, 1)
  return s <= 0 ? 0.01 : Math.min(20, s)
}

function clampIntensity (intensity: number | undefined): number {
  return clamp01(finiteOr(intensity, 1))
}

function hslToLinearInto (hDeg: number, s: number, l: number, out: LedColors, offset: number): void {
  const h = (((hDeg % 360) + 360) % 360) / 60
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs((h % 2) - 1))
  const m = l - c / 2

  let r = 0
  let g = 0
  let b = 0
  if (h < 1) { r = c; g = x } else if (h < 2) { r = x; g = c } else if (h < 3) { g = c; b = x } else if (h < 4) { g = x; b = c } else if (h < 5) { r = x; b = c } else { r = c; b = x }

  out[offset] = srgbToLinear(clamp01(r + m))
  out[offset + 1] = srgbToLinear(clamp01(g + m))
  out[offset + 2] = srgbToLinear(clamp01(b + m))
}

/** Deterministic integer hash in `[0, 1)` with no `Math.random()`. */
function hash01 (n: number): number {
  let x = n | 0
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b)
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b)
  x = x ^ (x >>> 16)
  return (x >>> 0) / 4294967296
}

/** Smooth 1D value noise in `[0, 1)` from integer lattice points. */
function valueNoise1D (t: number, seed: number): number {
  const i0 = Math.floor(t)
  const frac = t - i0
  const u = frac * frac * (3 - 2 * frac)
  const a = hash01(Math.imul(i0, 374761393) ^ Math.imul(seed, 668265263))
  const b = hash01(Math.imul(i0 + 1, 374761393) ^ Math.imul(seed, 668265263))
  return a + (b - a) * u
}

export function renderEffect (
  kind: EffectKind,
  out: LedColors,
  timeMs: number,
  params?: EffectParams
): LedColors {
  if (out.length % 3 !== 0) {
    throw new RangeError(`effects: out length ${out.length} is not a multiple of 3`)
  }
  const count = out.length / 3
  if (count === 0) return out

  const tSec = (Number.isFinite(timeMs) ? timeMs : 0) / 1000
  const speed = clampSpeed(params?.speed)
  const intensity = clampIntensity(params?.intensity)

  switch (kind) {
    case 'breathing': {
      const base = params?.color ?? DEFAULT_BREATHING_COLOR
      const r0 = clamp01(finiteOr(base[0], DEFAULT_BREATHING_COLOR[0]))
      const g0 = clamp01(finiteOr(base[1], DEFAULT_BREATHING_COLOR[1]))
      const b0 = clamp01(finiteOr(base[2], DEFAULT_BREATHING_COLOR[2]))
      // Smooth 4-second cycle at speed = 1, floor at 6% so LEDs stay gently lit.
      const wave = 0.5 * (1 - Math.cos(2 * Math.PI * (tSec * speed * 0.25)))
      const scale = (0.06 + 0.94 * wave) * intensity
      const r = clamp01(r0 * scale)
      const g = clamp01(g0 * scale)
      const b = clamp01(b0 * scale)
      for (let i = 0; i < out.length; i += 3) {
        out[i] = r
        out[i + 1] = g
        out[i + 2] = b
      }
      return out
    }

    case 'warm-white': {
      const kelvin = finiteOr(params?.temperature, DEFAULT_WARM_TEMPERATURE)
      const warm = kelvinToLinearRgb(kelvin)
      const r = clamp01(warm.r * intensity)
      const g = clamp01(warm.g * intensity)
      const b = clamp01(warm.b * intensity)
      for (let i = 0; i < out.length; i += 3) {
        out[i] = r
        out[i + 1] = g
        out[i + 2] = b
      }
      return out
    }

    case 'rainbow': {
      const phaseDeg = tSec * speed * 60
      for (let led = 0; led < count; led++) {
        const hue = (led / count) * 360 + phaseDeg
        const off = led * 3
        hslToLinearInto(hue, 1, 0.5, out, off)
        out[off] = clamp01((out[off] ?? 0) * intensity)
        out[off + 1] = clamp01((out[off + 1] ?? 0) * intensity)
        out[off + 2] = clamp01((out[off + 2] ?? 0) * intensity)
      }
      return out
    }

    case 'fireplace': {
      const t = tSec * speed
      for (let led = 0; led < count; led++) {
        const spatial = led * 0.73
        const sway = 0.5 + 0.5 * Math.sin(t * 2.1 + spatial)
        const flicker1 = valueNoise1D(t * 5.5 + led * 1.37, led + 17)
        const flicker2 = valueNoise1D(t * 11.3 + led * 2.91, led + 101)
        const ember = clamp01(0.22 + 0.28 * sway + 0.32 * flicker1 + 0.18 * flicker2)
        const heat = ember * intensity
        const off = led * 3
        // Warm flame ramp: deep ember red -> amber -> soft orange tip.
        out[off] = clamp01(heat)
        out[off + 1] = clamp01(heat * (0.14 + 0.28 * ember))
        out[off + 2] = clamp01(heat * 0.025 * ember * ember)
      }
      return out
    }

    default:
      throw new RangeError(`effects: unknown effect kind ${String(kind)}`)
  }
}
