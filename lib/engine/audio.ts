import type { LedColors } from '#lib/engine/types'
import { clamp01 } from '#lib/light'

/**
 * Pure FFT band analysis and linear-light LED mapping for opt-in audio-reactive
 * mode. Zero DOM or `AudioContext` dependencies.
 */

export interface AudioBands {
  readonly bass: number
  readonly mid: number
  readonly treble: number
  readonly energy: number
}

export interface AudioReactiveParams {
  /** Gain multiplier applied to extracted band levels (default `1`). */
  sensitivity?: number
  /** Linear RGB colour for bass energy (default warm red-orange). */
  bassColor?: readonly [number, number, number]
  /** Linear RGB colour for mid energy (default emerald-cyan). */
  midColor?: readonly [number, number, number]
  /** Linear RGB colour for treble energy (default cool blue-violet). */
  trebleColor?: readonly [number, number, number]
}

const DEFAULT_BASS_COLOR: readonly [number, number, number] = [1.0, 0.18, 0.04]
const DEFAULT_MID_COLOR: readonly [number, number, number] = [0.08, 0.85, 0.35]
const DEFAULT_TREBLE_COLOR: readonly [number, number, number] = [0.18, 0.42, 1.0]

const ZERO_BANDS: AudioBands = Object.freeze({
  bass: 0,
  mid: 0,
  treble: 0,
  energy: 0
})

/**
 * Splits byte frequency magnitudes (`0..255`, as emitted by
 * `AnalyserNode.getByteFrequencyData`) into normalised `[0, 1]` bass, mid,
 * treble, and total energy bands.
 */
export function analyzeFftBands (
  bins: ArrayLike<number>,
  sampleRate: number,
  fftSize: number
): AudioBands {
  const count = bins.length
  if (count === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0 || !Number.isFinite(fftSize) || fftSize < 2) {
    return ZERO_BANDS
  }

  const hzPerBin = sampleRate / fftSize
  let bassSum = 0
  let bassCount = 0
  let midSum = 0
  let midCount = 0
  let trebleSum = 0
  let trebleCount = 0

  for (let i = 0; i < count; i++) {
    const raw = bins[i] ?? 0
    const mag = Number.isFinite(raw) ? clamp01(raw / 255) : 0
    const freq = (i + 0.5) * hzPerBin

    if (freq < 250) {
      bassSum += mag
      bassCount++
    } else if (freq < 2000) {
      midSum += mag
      midCount++
    } else if (freq <= 16000) {
      trebleSum += mag
      trebleCount++
    }
  }

  const bass = bassCount > 0 ? clamp01(bassSum / bassCount) : 0
  const mid = midCount > 0 ? clamp01(midSum / midCount) : 0
  const treble = trebleCount > 0 ? clamp01(trebleSum / trebleCount) : 0
  const energy = clamp01(0.5 * bass + 0.32 * mid + 0.18 * treble)

  return { bass, mid, treble, energy }
}

/**
 * Maps `bands` across the LED strip in linear RGB `[0, 1]` with zero
 * allocations on the caller-provided `out` buffer.
 */
export function renderAudioReactive (
  bands: AudioBands,
  out: LedColors,
  params?: AudioReactiveParams
): LedColors {
  if (out.length % 3 !== 0) {
    throw new RangeError(`audio: out length ${out.length} is not a multiple of 3`)
  }
  const count = out.length / 3
  if (count === 0) return out

  const sensRaw = params?.sensitivity
  const sensitivity = sensRaw !== undefined && Number.isFinite(sensRaw) ? Math.max(0, Math.min(4, sensRaw)) : 1
  const bass = clamp01(bands.bass * sensitivity)
  const mid = clamp01(bands.mid * sensitivity)
  const treble = clamp01(bands.treble * sensitivity)

  const bc = params?.bassColor ?? DEFAULT_BASS_COLOR
  const mc = params?.midColor ?? DEFAULT_MID_COLOR
  const tc = params?.trebleColor ?? DEFAULT_TREBLE_COLOR

  for (let led = 0; led < count; led++) {
    // Symmetric spectrum envelope from centre (0 = bass, 0.5 = mid, 1 = treble).
    const u = count === 1 ? 0 : Math.abs((led / (count - 1)) * 2 - 1)
    const wBass = Math.max(0, 1 - u * 2)
    const wMid = 1 - Math.abs(u - 0.5) * 2
    const wTreble = Math.max(0, (u - 0.5) * 2)

    const aBass = bass * (0.35 + 0.65 * wBass)
    const aMid = mid * (0.25 + 0.75 * Math.max(0, wMid))
    const aTreble = treble * (0.2 + 0.8 * wTreble)

    const off = led * 3
    out[off] = clamp01(aBass * (bc[0] ?? 0) + aMid * (mc[0] ?? 0) + aTreble * (tc[0] ?? 0))
    out[off + 1] = clamp01(aBass * (bc[1] ?? 0) + aMid * (mc[1] ?? 0) + aTreble * (tc[1] ?? 0))
    out[off + 2] = clamp01(aBass * (bc[2] ?? 0) + aMid * (mc[2] ?? 0) + aTreble * (tc[2] ?? 0))
  }

  return out
}
