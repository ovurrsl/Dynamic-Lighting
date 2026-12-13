import type { ContentKind, SceneSignals } from '#lib/content-class'
import type { EngineConfig } from '#lib/engine/config'

/**
 * Pure adaptive policy engine for P1.10.
 *
 * Maps detected or manually chosen content classes (`game`, `film`,
 * `browser-desktop`) to smoothing, border detection, backlight, saturation, and
 * output cadence presets, and fixes the default ONNX execution provider order
 * to WebNN NPU -> WASM/CPU so the discrete GPU stays idle unless opted in.
 */

export type AdaptiveMode = 'off' | 'auto' | ContentKind
export type OnnxBackend = 'webnn-npu' | 'wasm' | 'webgpu'
export type InferenceBackend = OnnxBackend | 'heuristic'

export interface ContentPolicyPreset {
  readonly targetOutputHz: number
  readonly smoothing: NonNullable<EngineConfig['smoothing']>
  readonly saturationGain: number
  readonly backlightThreshold: number
  readonly backlightColored: boolean
  readonly borderEnabled: boolean
}

export const CONTENT_POLICY_PRESETS: Record<ContentKind, ContentPolicyPreset> = Object.freeze({
  game: {
    targetOutputHz: 120,
    smoothing: { mode: 'asymmetric', settlingMs: 80 },
    saturationGain: 1.15,
    backlightThreshold: 0,
    backlightColored: false,
    borderEnabled: false
  },
  film: {
    targetOutputHz: 60,
    smoothing: { mode: 'decay', settlingMs: 180, decay: 2 },
    saturationGain: 1.0,
    backlightThreshold: 0.03,
    backlightColored: true,
    borderEnabled: true
  },
  'browser-desktop': {
    targetOutputHz: 30,
    smoothing: { mode: 'linear', settlingMs: 240 },
    saturationGain: 0.9,
    backlightThreshold: 0.02,
    backlightColored: false,
    borderEnabled: false
  }
})

/**
 * Resolves the effective content kind. Manual choices (`game`, `film`,
 * `browser-desktop`) always override automatic detection; `off` disables policy.
 */
export function resolveEffectiveContentKind (
  mode: AdaptiveMode,
  detected: ContentKind | null
): ContentKind | null {
  if (mode === 'off') return null
  if (mode === 'auto') return detected
  return mode
}

/**
 * Applies content policy tuning onto a copy of `base` without mutating layout,
 * colorOrder, blacklist, or sampleMode.
 */
export function applyContentPolicy (
  base: EngineConfig,
  kind: ContentKind | null
): EngineConfig {
  if (kind === null) return base
  const preset = CONTENT_POLICY_PRESETS[kind]
  return {
    ...base,
    smoothing: {
      ...(base.smoothing ?? {}),
      ...preset.smoothing
    },
    border: {
      ...(base.border ?? {}),
      enabled: preset.borderEnabled
    },
    adjustment: {
      ...(base.adjustment ?? {}),
      saturationGain: preset.saturationGain,
      backlightThreshold: preset.backlightThreshold,
      backlightColored: preset.backlightColored
    }
  }
}

/**
 * Selects ONNX Runtime execution provider order.
 *
 * Default order is WebNN NPU first, then WASM/CPU. WebGPU inference is opt-in
 * only (`allowWebGpu: true`), keeping GPU utilization ~0 during classification.
 * Tesla embedded Chromium lacks WebNN NPU, so it skips straight to WASM.
 */
export function selectInferenceOrder (
  options: { allowWebGpu?: boolean, isTesla?: boolean } = {}
): readonly OnnxBackend[] {
  const order: OnnxBackend[] = options.isTesla === true
    ? ['wasm']
    : ['webnn-npu', 'wasm']
  if (options.allowWebGpu === true) {
    order.push('webgpu')
  }
  return order
}

/**
 * Caps auxiliary classifier worker concurrency based on reported hardware
 * threads so capture and rendering keep headroom.
 */
export function recommendedWorkerConcurrency (hardwareConcurrency?: number): number {
  if (hardwareConcurrency === undefined || !Number.isFinite(hardwareConcurrency) || hardwareConcurrency <= 4) {
    return 1
  }
  return 2
}

/**
 * Formats the active inference backend for the Turkish diagnostic readout line
 * (`webnn-npu` / `wasm` / `webgpu` / `sezgisel`).
 */
export function formatInferenceBackendLabel (backend: InferenceBackend): string {
  return backend === 'heuristic' ? 'sezgisel' : backend
}

/**
 * Returns true when a sharp scene cut is detected (above threshold) so the
 * capture pipeline can bypass slow EMA settling and snap LEDs immediately.
 */
export function shouldSnapOnSceneCut (
  signals: Pick<SceneSignals, 'sceneCutScore'> | null | undefined,
  threshold = 0.65
): boolean {
  const score = signals?.sceneCutScore
  return typeof score === 'number' && Number.isFinite(score) && score >= threshold
}
