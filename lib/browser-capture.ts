import {
  createAudioCapture,
  type AudioCaptureController,
  type AudioCaptureStartResult
} from '#lib/audio-capture'
import {
  createGpuCaptureSampler,
  type CaptureGpuTier,
  type GpuCaptureSampler
} from '#lib/capture-gpu'
import { createFrameHealth, type FrameProblem } from '#lib/capture-health'
import { analyzeScene, type SceneSignals } from '#lib/content-class'
import { createAdjustment, type Adjustment } from '#lib/engine/adjust'
import { renderAudioReactive, type AudioBands, type AudioReactiveParams } from '#lib/engine/audio'
import { createBorderDetector, type BorderDetector } from '#lib/engine/border'
import { resolveLayout, type BorderConfig, type EngineConfig } from '#lib/engine/config'
import { allocLinearGrid, createRgbaDecoder } from '#lib/engine/decode'
import { renderEffect, type EffectKind, type EffectParams } from '#lib/engine/effects'
import type { FrameListener, FrameSource, FrameSourceStartResult } from '#lib/engine/frame-source'
import { createColorOrder, type ColorOrderStage } from '#lib/engine/order'
import {
  DEFAULT_STREAM_TIMEOUT_MS,
  PRIORITY_SLOTS,
  PriorityMuxer,
  type Component,
  type Winner
} from '#lib/engine/priority'
import { HEADER_SIZE, encodeAfx, frameSize } from '#lib/engine/protocol'
import { createSampler, type SampleMode, type Sampler } from '#lib/engine/sample'
import {
  applySubtitleHudMask,
  createFlashGuard,
  shouldAllowLetterboxBorder
} from '#lib/engine/scene'
import { createSmoother, type Smoother } from '#lib/engine/smooth'
import { createArrivalMeter, createLatencyTracker } from '#lib/engine/stats'
import { NO_BORDER, allocLedColors, fillLedColors, type Border, type LedColors, type LedRect } from '#lib/engine/types'
import { clamp01, encodeLinear16, encodeLinear16Snapped8, linearToSrgb } from '#lib/light'

export const CAPTURE_GRID_W = 128
export const CAPTURE_GRID_H = 72

const OUTPUT_HZ = 120
const MIN_TARGET_OUTPUT_HZ = 15
const MAX_TARGET_OUTPUT_HZ = 120
const TICK_MS = 4
const FALLBACK_CAPTURE_MS = 16
const PREVIEW_INTERVAL_MS = 66
const CLASSIFY_SAMPLE_INTERVAL_MS = 1500
const SIGNAL_REUSE_WINDOW_MS = 3000

const HEX_BYTES: readonly string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'))

/**
 * Encodes a flat `leds * 3` linear-light Float32Array into lowercase `rrggbb`
 * hex characters (length `leds * 6`) for live UI strip preview.
 */
export function encodePreviewHex (colors: Float32Array): string {
  const leds = Math.floor(colors.length / 3)
  let out = ''
  for (let i = 0; i < leds; i++) {
    const off = i * 3
    const r = Math.round(clamp01(linearToSrgb(clamp01(colors[off] ?? 0))) * 255)
    const g = Math.round(clamp01(linearToSrgb(clamp01(colors[off + 1] ?? 0))) * 255)
    const b = Math.round(clamp01(linearToSrgb(clamp01(colors[off + 2] ?? 0))) * 255)
    out += (HEX_BYTES[r] ?? '00') + (HEX_BYTES[g] ?? '00') + (HEX_BYTES[b] ?? '00')
  }
  return out
}

export interface SceneOptions {
  subtitleMaskEnabled?: boolean
  smartLetterboxEnabled?: boolean
  flashGuardEnabled?: boolean
}

export interface BrowserCaptureTickResult {
  previewHex: string
  wireFrame: Uint8Array
}

export interface ActiveSourceSummary {
  readonly priority: number
  readonly component: Component
}

export interface BrowserCapturePipeline {
  readonly leds: number
  readonly targetOutputHz: number
  readonly muxer: PriorityMuxer
  processRgba (rgba: Uint8ClampedArray | Uint8Array, now?: number): void
  processGpuColors (colors: Float32Array, now?: number): void
  keepCaptureAlive (now?: number): void
  tick (now?: number): BrowserCaptureTickResult | null
  setConfig (config: EngineConfig): void
  setTargetOutputHz (hz: number): void
  setBrightness (pct: number): void
  setEnabled (on: boolean): void
  setSolidLinear (linear: readonly [number, number, number] | null): void
  setBackgroundLinear (linear: readonly [number, number, number] | null): void
  setSignalTimeoutMs (ms: number): void
  setEffect (kind: EffectKind | null, params?: EffectParams): void
  setAudioActive (active: boolean, params?: AudioReactiveParams): void
  pushAudioFrame (bandsOrColors: AudioBands | Float32Array, params?: AudioReactiveParams, now?: number): void
  setSceneOptions (options: SceneOptions): void
  setSceneSignals (signals: SceneSignals, now?: number): void
  activeSource (): ActiveSourceSummary | null
  blackoutFrame (): Uint8Array
}

interface PipelineStages {
  config: EngineConfig
  layout: LedRect[]
  leds: number
  sampleMode: SampleMode
  sampler: Sampler
  adjustment: Adjustment
  order: ColorOrderStage
  smoother: Smoother
  /** False snaps the wire to exact 8-bit steps so the firmware dither stays still. */
  dither16: boolean
  captureColors: LedColors
  solidColors: LedColors
  offColors: LedColors
  effectColors: LedColors
  audioColors: LedColors
  backgroundColors: LedColors
  target: LedColors
  scratchOut: LedColors
  wire: Uint8Array
  wirePayload: Uint8Array
}

function clampOutputHz (hz: number): number {
  if (!Number.isFinite(hz)) return OUTPUT_HZ
  return Math.max(MIN_TARGET_OUTPUT_HZ, Math.min(MAX_TARGET_OUTPUT_HZ, Math.round(hz)))
}

function buildSmoother (
  config: EngineConfig,
  leds: number,
  clock: () => number,
  outputHz = OUTPUT_HZ
): Smoother {
  const sc = config.smoothing
  const mode = sc?.mode ?? 'asymmetric'
  const settlingMs = sc?.settlingMs
  const decay = sc?.decay
  const colorSpace = sc?.colorSpace
  switch (mode) {
    case 'linear':
      return createSmoother({
        mode: 'linear',
        count: leds,
        outputHz,
        ...(settlingMs === undefined ? {} : { settlingMs }),
        ...(colorSpace === undefined ? {} : { colorSpace })
      }, clock)
    case 'decay':
      return createSmoother({
        mode: 'decay',
        count: leds,
        outputHz,
        ...(settlingMs === undefined ? {} : { settlingMs }),
        ...(decay === undefined ? {} : { decay }),
        ...(colorSpace === undefined ? {} : { colorSpace })
      }, clock)
    case 'asymmetric':
      return createSmoother({
        mode: 'asymmetric',
        count: leds,
        outputHz,
        ...(colorSpace === undefined ? {} : { colorSpace })
      }, clock)
  }
}

function buildBorderDetector (borderConfig: BorderConfig | undefined, clock: () => number): BorderDetector {
  return createBorderDetector({
    enabled: borderConfig?.enabled ?? true,
    ...(borderConfig?.mode === undefined ? {} : { mode: borderConfig.mode }),
    ...(borderConfig?.threshold === undefined ? {} : { threshold: borderConfig.threshold }),
    ...(borderConfig?.blurRemovePx === undefined ? {} : { blurRemovePx: borderConfig.blurRemovePx })
  }, clock)
}

function borderOptionsChanged (a: BorderConfig | undefined, b: BorderConfig | undefined): boolean {
  return a?.mode !== b?.mode || a?.threshold !== b?.threshold || a?.blurRemovePx !== b?.blurRemovePx
}

function buildStages (
  config: EngineConfig,
  clock: () => number,
  outputHz = OUTPUT_HZ
): PipelineStages {
  const layout = resolveLayout(config)
  const leds = layout.length
  const wire = new Uint8Array(frameSize('Afx', leds))
  return {
    config,
    layout,
    leds,
    sampleMode: config.sampleMode ?? 'mean',
    sampler: createSampler({
      layout,
      width: CAPTURE_GRID_W,
      height: CAPTURE_GRID_H,
      ...(config.crop === undefined ? {} : { crop: config.crop })
    }),
    adjustment: createAdjustment([{ leds: '*', ...(config.adjustment ?? {}) }], leds),
    order: createColorOrder(leds, {
      order: config.colorOrder.order,
      ...(config.colorOrder.overrides === undefined ? {} : { overrides: config.colorOrder.overrides })
    }),
    smoother: buildSmoother(config, leds, clock, outputHz),
    dither16: config.smoothing?.dither !== false,
    captureColors: allocLedColors(leds),
    solidColors: allocLedColors(leds),
    offColors: allocLedColors(leds),
    effectColors: allocLedColors(leds),
    audioColors: allocLedColors(leds),
    backgroundColors: allocLedColors(leds),
    target: allocLedColors(leds),
    scratchOut: allocLedColors(leds),
    wire,
    wirePayload: wire.subarray(HEADER_SIZE, HEADER_SIZE + leds * 6)
  }
}

function zeroBlacklisted (colors: LedColors, layout: readonly LedRect[]): void {
  for (let i = 0; i < layout.length; i++) {
    const rect = layout[i]
    if (rect === undefined || rect.xMax <= rect.xMin || rect.yMax <= rect.yMin) {
      const off = i * 3
      colors[off] = 0
      colors[off + 1] = 0
      colors[off + 2] = 0
    }
  }
}

function clampPct (pct: number): number {
  if (!Number.isFinite(pct)) return 0
  if (pct <= 0) return 0
  if (pct >= 100) return 100
  return pct
}

function clampTimeoutMs (ms: number): number {
  if (!Number.isFinite(ms)) return DEFAULT_STREAM_TIMEOUT_MS.capture
  return Math.max(1, Math.round(ms))
}

function isAudioBands (value: AudioBands | Float32Array): value is AudioBands {
  return !(value instanceof Float32Array)
}

/**
 * Pure, DOM-free capture-to-wire pipeline backed by `#lib/engine/*`.
 * Arbitrates OFF / SOLID / EFFECT / AUDIO / CAPTURE / BACKGROUND via `PriorityMuxer`,
 * runs per-frame scene-protection guards, applies adjustment + temporal smoothing
 * (linear or OKLab), emits sRGB preview hex, and encodes `Afx` wire frames.
 */
export function createBrowserCapturePipeline (
  initialConfig: EngineConfig,
  clock: () => number = () => performance.now()
): BrowserCapturePipeline {
  const decoder = createRgbaDecoder(CAPTURE_GRID_W, CAPTURE_GRID_H)
  const grid = allocLinearGrid(CAPTURE_GRID_W, CAPTURE_GRID_H)
  const gpuFlashData = new Float32Array(3)
  const gpuFlashGrid = { width: 1, height: 1, data: gpuFlashData }
  const muxer = new PriorityMuxer(clock)
  const flashGuard = createFlashGuard()

  let targetOutputHz = OUTPUT_HZ
  let stages = buildStages(initialConfig, clock, targetOutputHz)
  let detector = buildBorderDetector(initialConfig.border, clock)
  let border: Readonly<Border> = NO_BORDER
  let brightnessPct = 100
  let enabled = true
  let solidLinear: [number, number, number] | null = null
  let backgroundLinear: [number, number, number] | null = null
  let signalTimeoutMs: number = DEFAULT_STREAM_TIMEOUT_MS.capture
  let effectKind: EffectKind | null = null
  let effectParams: EffectParams | undefined
  let audioParams: AudioReactiveParams | undefined
  let hasCaptureFrame = false

  let sceneOptions: Required<SceneOptions> = {
    subtitleMaskEnabled: false,
    smartLetterboxEnabled: false,
    flashGuardEnabled: false
  }
  let latestSignals: SceneSignals = {
    subtitleHudScore: 0,
    trueLetterboxScore: 1,
    flashScore: 0
  }
  let externalSignalsAt = -Infinity
  let prevAnalyzeLuma: number | undefined

  let captureSeq = 0
  let solidSeq = 0
  let offSeq = 0
  let effectSeq = 0
  let audioSeq = 0
  let backgroundSeq = 0
  let appliedKey: string | null = null
  let appliedSeq = -1

  const invalidateApplied = (): void => {
    appliedKey = null
  }

  const syncWinnerToSmoother = (s: PipelineStages, winner: Winner | null, now: number): void => {
    const winnerKey = winner === null ? 'none' : `${winner.priority}:${winner.component}`
    const winnerSeq = winner === null
      ? 0
      : winner.priority === PRIORITY_SLOTS.OFF
        ? offSeq
        : winner.priority === PRIORITY_SLOTS.SOLID
          ? solidSeq
          : winner.priority === PRIORITY_SLOTS.EFFECT
            ? effectSeq
            : winner.priority === PRIORITY_SLOTS.AUDIO
              ? audioSeq
              : winner.priority === PRIORITY_SLOTS.CAPTURE
                ? captureSeq
                : winner.priority === PRIORITY_SLOTS.BACKGROUND
                  ? backgroundSeq
                  : 0

    if (winnerKey === appliedKey && winnerSeq === appliedSeq) return

    if (winner === null) {
      s.target.fill(0)
    } else {
      if (winner.input.kind === 'colors') {
        const src = winner.input.colors
        if (src.length === s.target.length) {
          s.target.set(src)
        } else {
          s.target.fill(0)
          s.target.set(src.subarray(0, Math.min(src.length, s.target.length)))
        }
      } else {
        s.sampler.sample(winner.input.grid, s.target, s.sampleMode)
      }

      const scale = brightnessPct / 100
      if (scale !== 1 && winner.priority !== PRIORITY_SLOTS.OFF && winner.priority !== PRIORITY_SLOTS.SOLID) {
        for (let i = 0; i < s.target.length; i++) {
          s.target[i] = (s.target[i] ?? 0) * scale
        }
      }
      s.adjustment.setBacklightEnabled(winner.component === 'capture')
      if (winner.priority !== PRIORITY_SLOTS.OFF && winner.priority !== PRIORITY_SLOTS.SOLID) {
        s.adjustment.apply(s.target)
      }
      zeroBlacklisted(s.target, s.layout)
    }

    s.smoother.setTarget(s.target, now)
    appliedKey = winnerKey
    appliedSeq = winnerSeq
  }

  const encodeColorsToWire = (s: PipelineStages, colors: LedColors): Uint8Array => {
    s.order.apply(colors)
    if (s.dither16) encodeLinear16(colors, s.wirePayload)
    else encodeLinear16Snapped8(colors, s.wirePayload)
    encodeAfx(s.wirePayload, s.wire)
    return s.wire.slice()
  }

  const pushCaptureInput = (s: PipelineStages): void => {
    if (!muxer.has(PRIORITY_SLOTS.CAPTURE)) {
      muxer.register(PRIORITY_SLOTS.CAPTURE, {
        component: 'capture',
        timeoutMs: signalTimeoutMs
      })
    }
    muxer.setInput(PRIORITY_SLOTS.CAPTURE, { kind: 'colors', colors: s.captureColors })
    captureSeq++
  }

  const renderAndPushEffect = (s: PipelineStages, t: number): void => {
    if (effectKind === null) return
    renderEffect(effectKind, s.effectColors, t, effectParams)
    if (!muxer.has(PRIORITY_SLOTS.EFFECT)) {
      muxer.register(PRIORITY_SLOTS.EFFECT, { component: 'effect' })
    }
    muxer.setInput(PRIORITY_SLOTS.EFFECT, { kind: 'colors', colors: s.effectColors })
    effectSeq++
  }

  return {
    get leds (): number {
      return stages.leds
    },

    get targetOutputHz (): number {
      return targetOutputHz
    },

    get muxer (): PriorityMuxer {
      return muxer
    },

    processRgba (rgba: Uint8ClampedArray | Uint8Array, now?: number): void {
      const t = now ?? clock()
      decoder.decode(rgba, grid)
      if (sceneOptions.flashGuardEnabled) {
        flashGuard.observeGrid(grid, t)
      }

      if (
        (sceneOptions.subtitleMaskEnabled || sceneOptions.smartLetterboxEnabled) &&
        t - externalSignalsAt > SIGNAL_REUSE_WINDOW_MS
      ) {
        const analysis = analyzeScene(rgba, CAPTURE_GRID_W, CAPTURE_GRID_H, prevAnalyzeLuma)
        latestSignals = analysis.signals
        prevAnalyzeLuma = analysis.meanLuma
      }

      const allowBorder = shouldAllowLetterboxBorder(
        latestSignals.trueLetterboxScore,
        sceneOptions.smartLetterboxEnabled
      )
      detector.setDisabled(!allowBorder)
      border = detector.process(grid, t)

      const s = stages
      s.sampler.setBorder(border)
      s.sampler.sample(grid, s.captureColors, s.sampleMode)
      applySubtitleHudMask(
        s.captureColors,
        s.layout,
        latestSignals.subtitleHudScore,
        sceneOptions.subtitleMaskEnabled
      )
      if (sceneOptions.flashGuardEnabled) {
        flashGuard.applyGain(s.captureColors)
      }

      hasCaptureFrame = true
      pushCaptureInput(s)
      if (enabled && solidLinear === null) {
        const winner = muxer.tick(t)
        syncWinnerToSmoother(s, winner, t)
      }
    },

    processGpuColors (colors: Float32Array, now?: number): void {
      const t = now ?? clock()
      const s = stages
      const len = Math.min(colors.length, s.captureColors.length)
      s.captureColors.fill(0)
      s.captureColors.set(colors.subarray(0, len))
      if (sceneOptions.flashGuardEnabled) {
        let sumR = 0
        let sumG = 0
        let sumB = 0
        let activeCount = 0
        for (let i = 0; i < s.leds; i++) {
          const rect = s.layout[i]
          if (rect === undefined || rect.xMax <= rect.xMin || rect.yMax <= rect.yMin) continue
          const off = i * 3
          sumR += s.captureColors[off] ?? 0
          sumG += s.captureColors[off + 1] ?? 0
          sumB += s.captureColors[off + 2] ?? 0
          activeCount++
        }
        const denom = activeCount > 0 ? activeCount : Math.max(1, s.leds)
        gpuFlashData[0] = sumR / denom
        gpuFlashData[1] = sumG / denom
        gpuFlashData[2] = sumB / denom
        flashGuard.observeGrid(gpuFlashGrid, t)
      }
      applySubtitleHudMask(
        s.captureColors,
        s.layout,
        latestSignals.subtitleHudScore,
        sceneOptions.subtitleMaskEnabled
      )
      if (sceneOptions.flashGuardEnabled) {
        flashGuard.applyGain(s.captureColors)
      }
      hasCaptureFrame = true
      pushCaptureInput(s)
      if (enabled && solidLinear === null) {
        const winner = muxer.tick(t)
        syncWinnerToSmoother(s, winner, t)
      }
    },

    keepCaptureAlive (now?: number): void {
      if (!hasCaptureFrame) return
      const t = now ?? clock()
      if (!muxer.has(PRIORITY_SLOTS.CAPTURE)) {
        muxer.register(PRIORITY_SLOTS.CAPTURE, {
          component: 'capture',
          timeoutMs: signalTimeoutMs
        })
      }
      muxer.setInput(PRIORITY_SLOTS.CAPTURE, { kind: 'colors', colors: stages.captureColors })
      // Keep the same captureSeq when re-asserting static frame so smoother does not re-target unnecessarily.
      void t
    },

    tick (now?: number): BrowserCaptureTickResult | null {
      const t = now ?? clock()
      const s = stages
      if (effectKind !== null) {
        renderAndPushEffect(s, t)
      }
      const winner = muxer.tick(t)
      syncWinnerToSmoother(s, winner, t)

      const smootherOut = s.smoother.tick(t)
      if (smootherOut === null) return null

      if (!enabled || winner?.priority === PRIORITY_SLOTS.OFF) {
        s.scratchOut.fill(0)
        const previewHex = encodePreviewHex(s.scratchOut)
        s.wirePayload.fill(0)
        encodeAfx(s.wirePayload, s.wire)
        return { previewHex, wireFrame: s.wire.slice() }
      }

      if (solidLinear !== null || winner?.priority === PRIORITY_SLOTS.SOLID) {
        const rgb = solidLinear ?? [0, 0, 0]
        fillLedColors(s.scratchOut, rgb[0], rgb[1], rgb[2])
        zeroBlacklisted(s.scratchOut, s.layout)
        const previewHex = encodePreviewHex(s.scratchOut)
        const wireFrame = encodeColorsToWire(s, s.scratchOut)
        return { previewHex, wireFrame }
      }

      s.scratchOut.set(smootherOut)
      zeroBlacklisted(s.scratchOut, s.layout)
      const previewHex = encodePreviewHex(s.scratchOut)
      const wireFrame = encodeColorsToWire(s, s.scratchOut)
      return { previewHex, wireFrame }
    },

    setConfig (nextConfig: EngineConfig): void {
      const next = buildStages(nextConfig, clock, targetOutputHz)
      let nextDetector = detector
      let nextBorder = border
      if (borderOptionsChanged(stages.config.border, nextConfig.border)) {
        nextDetector = buildBorderDetector(nextConfig.border, clock)
        nextBorder = NO_BORDER
      } else {
        nextDetector.setEnabled(nextConfig.border?.enabled ?? true)
        if (nextConfig.border?.enabled === false) {
          nextBorder = NO_BORDER
        } else if (stages.config.border?.enabled === false) {
          nextBorder = nextDetector.current()
        }
      }
      next.sampler.setBorder(nextBorder)

      if (!enabled && muxer.has(PRIORITY_SLOTS.OFF)) {
        muxer.setInput(PRIORITY_SLOTS.OFF, { kind: 'colors', colors: next.offColors })
        offSeq++
      }
      if (solidLinear !== null && muxer.has(PRIORITY_SLOTS.SOLID)) {
        fillLedColors(next.solidColors, solidLinear[0], solidLinear[1], solidLinear[2])
        muxer.setInput(PRIORITY_SLOTS.SOLID, { kind: 'colors', colors: next.solidColors })
        solidSeq++
      }
      if (backgroundLinear !== null && muxer.has(PRIORITY_SLOTS.BACKGROUND)) {
        fillLedColors(next.backgroundColors, backgroundLinear[0], backgroundLinear[1], backgroundLinear[2])
        muxer.setInput(PRIORITY_SLOTS.BACKGROUND, { kind: 'colors', colors: next.backgroundColors })
        backgroundSeq++
      }
      if (effectKind !== null && muxer.has(PRIORITY_SLOTS.EFFECT)) {
        renderEffect(effectKind, next.effectColors, clock(), effectParams)
        muxer.setInput(PRIORITY_SLOTS.EFFECT, { kind: 'colors', colors: next.effectColors })
        effectSeq++
      }
      if (hasCaptureFrame) {
        next.sampler.sample(grid, next.captureColors, next.sampleMode)
        applySubtitleHudMask(
          next.captureColors,
          next.layout,
          latestSignals.subtitleHudScore,
          sceneOptions.subtitleMaskEnabled
        )
        if (muxer.has(PRIORITY_SLOTS.CAPTURE)) {
          muxer.setInput(PRIORITY_SLOTS.CAPTURE, { kind: 'colors', colors: next.captureColors })
          captureSeq++
        }
      }

      stages = next
      detector = nextDetector
      border = nextBorder
      invalidateApplied()
    },

    setTargetOutputHz (hz: number): void {
      const nextHz = clampOutputHz(hz)
      if (nextHz === targetOutputHz) return
      targetOutputHz = nextHz
      stages.smoother = buildSmoother(stages.config, stages.leds, clock, targetOutputHz)
      invalidateApplied()
    },

    setBrightness (pct: number): void {
      brightnessPct = clampPct(pct)
      invalidateApplied()
    },

    setEnabled (on: boolean): void {
      if (enabled === on) return
      enabled = on
      if (!on) {
        if (!muxer.has(PRIORITY_SLOTS.OFF)) {
          muxer.register(PRIORITY_SLOTS.OFF, { component: 'color' })
        }
        stages.offColors.fill(0)
        muxer.setInput(PRIORITY_SLOTS.OFF, { kind: 'colors', colors: stages.offColors })
        offSeq++
        stages.smoother.reset()
        invalidateApplied()
      } else {
        muxer.clear(PRIORITY_SLOTS.OFF)
        invalidateApplied()
        if (solidLinear === null) {
          const t = clock()
          const winner = muxer.tick(t)
          syncWinnerToSmoother(stages, winner, t)
        }
      }
    },

    setSolidLinear (linear: readonly [number, number, number] | null): void {
      solidLinear = linear === null
        ? null
        : [clamp01(linear[0]), clamp01(linear[1]), clamp01(linear[2])]
      if (solidLinear === null) {
        muxer.clear(PRIORITY_SLOTS.SOLID)
        invalidateApplied()
        if (enabled) {
          const t = clock()
          const winner = muxer.tick(t)
          syncWinnerToSmoother(stages, winner, t)
        }
      } else {
        fillLedColors(stages.solidColors, solidLinear[0], solidLinear[1], solidLinear[2])
        if (!muxer.has(PRIORITY_SLOTS.SOLID)) {
          muxer.register(PRIORITY_SLOTS.SOLID, { component: 'color' })
        }
        muxer.setInput(PRIORITY_SLOTS.SOLID, { kind: 'colors', colors: stages.solidColors })
        solidSeq++
        invalidateApplied()
      }
    },

    setBackgroundLinear (linear: readonly [number, number, number] | null): void {
      backgroundLinear = linear === null
        ? null
        : [clamp01(linear[0]), clamp01(linear[1]), clamp01(linear[2])]
      if (backgroundLinear === null) {
        muxer.clear(PRIORITY_SLOTS.BACKGROUND)
      } else {
        fillLedColors(stages.backgroundColors, backgroundLinear[0], backgroundLinear[1], backgroundLinear[2])
        if (!muxer.has(PRIORITY_SLOTS.BACKGROUND)) {
          muxer.register(PRIORITY_SLOTS.BACKGROUND, { component: 'background' })
        }
        muxer.setInput(PRIORITY_SLOTS.BACKGROUND, { kind: 'colors', colors: stages.backgroundColors })
        backgroundSeq++
      }
      invalidateApplied()
      const t = clock()
      const winner = muxer.tick(t)
      syncWinnerToSmoother(stages, winner, t)
    },

    setSignalTimeoutMs (ms: number): void {
      signalTimeoutMs = clampTimeoutMs(ms)
      if (muxer.has(PRIORITY_SLOTS.CAPTURE)) {
        muxer.register(PRIORITY_SLOTS.CAPTURE, {
          component: 'capture',
          timeoutMs: signalTimeoutMs
        })
        if (hasCaptureFrame) {
          muxer.setInput(PRIORITY_SLOTS.CAPTURE, { kind: 'colors', colors: stages.captureColors })
        }
      }
    },

    setEffect (kind: EffectKind | null, params?: EffectParams): void {
      effectKind = kind
      effectParams = params === undefined ? undefined : { ...params }
      if (kind === null) {
        muxer.clear(PRIORITY_SLOTS.EFFECT)
      } else {
        renderAndPushEffect(stages, clock())
      }
      invalidateApplied()
    },

    setAudioActive (active: boolean, params?: AudioReactiveParams): void {
      audioParams = params === undefined ? undefined : { ...params }
      if (!active) {
        muxer.clear(PRIORITY_SLOTS.AUDIO)
        invalidateApplied()
        return
      }
      if (!muxer.has(PRIORITY_SLOTS.AUDIO)) {
        muxer.register(PRIORITY_SLOTS.AUDIO, {
          component: 'audio',
          timeoutMs: DEFAULT_STREAM_TIMEOUT_MS.audio
        })
      }
    },

    pushAudioFrame (bandsOrColors: AudioBands | Float32Array, params?: AudioReactiveParams, now?: number): void {
      const s = stages
      const effectiveParams = params ?? audioParams
      if (isAudioBands(bandsOrColors)) {
        renderAudioReactive(bandsOrColors, s.audioColors, effectiveParams)
      } else {
        const len = Math.min(bandsOrColors.length, s.audioColors.length)
        s.audioColors.fill(0)
        s.audioColors.set(bandsOrColors.subarray(0, len))
      }
      if (!muxer.has(PRIORITY_SLOTS.AUDIO)) {
        muxer.register(PRIORITY_SLOTS.AUDIO, {
          component: 'audio',
          timeoutMs: DEFAULT_STREAM_TIMEOUT_MS.audio
        })
      }
      muxer.setInput(PRIORITY_SLOTS.AUDIO, { kind: 'colors', colors: s.audioColors })
      audioSeq++
      if (now !== undefined && enabled && solidLinear === null) {
        const winner = muxer.tick(now)
        syncWinnerToSmoother(s, winner, now)
      }
    },

    setSceneOptions (options: SceneOptions): void {
      sceneOptions = {
        subtitleMaskEnabled: options.subtitleMaskEnabled ?? sceneOptions.subtitleMaskEnabled,
        smartLetterboxEnabled: options.smartLetterboxEnabled ?? sceneOptions.smartLetterboxEnabled,
        flashGuardEnabled: options.flashGuardEnabled ?? sceneOptions.flashGuardEnabled
      }
      if (!sceneOptions.flashGuardEnabled) {
        flashGuard.reset()
      }
      if (!sceneOptions.smartLetterboxEnabled) {
        detector.setDisabled(false)
      }
    },

    setSceneSignals (signals: SceneSignals, now?: number): void {
      latestSignals = signals
      externalSignalsAt = now ?? clock()
    },

    activeSource (): ActiveSourceSummary | null {
      const current = muxer.current()
      if (current === null) return null
      return {
        priority: current.priority,
        component: current.component
      }
    },

    blackoutFrame (): Uint8Array {
      const s = stages
      s.wirePayload.fill(0)
      encodeAfx(s.wirePayload, s.wire)
      return s.wire.slice()
    }
  }
}

export function isDisplayCaptureSupported (): boolean {
  const nav = (globalThis as { navigator?: { mediaDevices?: { getDisplayMedia?: unknown } } }).navigator
  return typeof nav?.mediaDevices?.getDisplayMedia === 'function'
}

export interface CaptureTelemetry {
  latencyP50Ms: number
  latencyP95Ms: number
  jitterMs: number
  outputFps: number
  targetOutputHz: number
  gpuTier?: CaptureGpuTier
  activeSource?: ActiveSourceSummary | null
}

export interface BrowserCaptureFrame {
  previewHex: string
  fps: number
  wireFrame: Uint8Array
  telemetry?: CaptureTelemetry
}

export interface BrowserCaptureStartResult {
  ok: boolean
  cancelled?: boolean
  error?: string
}

export interface BrowserCaptureOptions {
  config: EngineConfig
  brightness?: number
  enabled?: boolean
  solidLinear?: readonly [number, number, number] | null
  backgroundLinear?: readonly [number, number, number] | null
  signalTimeoutMs?: number
  gpuCaptureEnabled?: boolean
  sceneOptions?: SceneOptions
  onFrame?: (frame: BrowserCaptureFrame) => void
  onWireFrame?: (wireFrame: Uint8Array, meta?: { urgent?: boolean }) => void
  onStream?: (stream: MediaStream | null) => void
  onEnded?: () => void
  onError?: (error: string) => void
  onGpuTierChange?: (tier: CaptureGpuTier, reason?: string) => void
  /**
   * The source went mute, black, or frozen. `null` clears a mute prompt.
   * A minimised window is not painted on Windows, and DRM video is black.
   * Picking the whole monitor again is the recovery. This is not a native helper.
   */
  onNeedsRepick?: (reason: FrameProblem | 'muted' | null) => void
  /** Periodically emits the latest 128×72 frame for an optional classifier. */
  onSample?: (rgba: Uint8ClampedArray, width: number, height: number) => void
}

export interface BrowserCapture {
  start (): Promise<BrowserCaptureStartResult>
  stop (): void
  isRunning (): boolean
  getStream (): MediaStream | null
  setConfig (config: EngineConfig): void
  setTargetOutputHz (hz: number): void
  setBrightness (pct: number): void
  setEnabled (on: boolean): void
  setSolidLinear (linear: readonly [number, number, number] | null): void
  setBackgroundLinear (linear: readonly [number, number, number] | null): void
  setSignalTimeoutMs (ms: number): void
  setEffect (kind: EffectKind | null, params?: EffectParams): void
  setAudioActive (active: boolean, params?: AudioReactiveParams): void
  pushAudioFrame (bandsOrColors: AudioBands | Float32Array, params?: AudioReactiveParams): void
  setSceneOptions (options: SceneOptions): void
  setSceneSignals (signals: SceneSignals): void
  setGpuCaptureEnabled (enabled: boolean): void
  activeSource (): ActiveSourceSummary | null
  getMuxer (): PriorityMuxer
}

type VideoWithRvfc = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, metadata: unknown) => void) => number
  cancelVideoFrameCallback?: (handle: number) => void
}

interface TrackProcessor {
  readable: ReadableStream<VideoFrame>
}

function isDocumentHidden (): boolean {
  const doc = (globalThis as { document?: { hidden?: boolean } }).document
  return doc?.hidden === true
}

function openFrameWorker (
  track: MediaStreamTrack,
  gpuCapture: boolean,
  config: EngineConfig
): Worker | null {
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return null
  const Processor = (globalThis as { MediaStreamTrackProcessor?: new (init: { track: MediaStreamTrack }) => TrackProcessor }).MediaStreamTrackProcessor
  if (Processor === undefined) return null
  try {
    const processor = new Processor({ track })
    const worker = new Worker(new URL('./capture-frame-worker.ts', import.meta.url), { type: 'module' })
    const layout = resolveLayout(config)
    worker.postMessage({
      type: 'start',
      readable: processor.readable,
      gpuCapture,
      layout,
      crop: config.crop
    }, [processor.readable])
    return worker
  } catch {
    return null
  }
}

function describeDisplayError (error: unknown): { cancelled: boolean; message: string } {
  const name = error instanceof Error ? error.name : ''
  const message = error instanceof Error ? error.message : String(error)
  if (name === 'NotAllowedError' || name === 'AbortError') {
    return { cancelled: true, message: 'Ekran seçimi iptal edildi.' }
  }
  return { cancelled: false, message }
}

/**
 * Browser-side screen capture controller using `navigator.mediaDevices.getDisplayMedia`.
 * Prefers a worker fed by `MediaStreamTrackProcessor`. That reader is not a
 * document, so hiding the tab does not throttle it. Browsers without that API
 * fall back to a hidden `<video>`, which a background tab will throttle.
 * `displaySurface: 'monitor'` is a hint only. A minimised window is not
 * painted on Windows. DRM video captures black. Both surface a re-pick prompt.
 */
export function createBrowserCapture (options: BrowserCaptureOptions): BrowserCapture {
  const clock = (): number => performance.now()
  const pipeline = createBrowserCapturePipeline(options.config, clock)
  if (options.brightness !== undefined) pipeline.setBrightness(options.brightness)
  if (options.enabled !== undefined) pipeline.setEnabled(options.enabled)
  if (options.solidLinear !== undefined) pipeline.setSolidLinear(options.solidLinear)
  if (options.backgroundLinear !== undefined) pipeline.setBackgroundLinear(options.backgroundLinear)
  if (options.signalTimeoutMs !== undefined) pipeline.setSignalTimeoutMs(options.signalTimeoutMs)
  if (options.sceneOptions !== undefined) pipeline.setSceneOptions(options.sceneOptions)

  const outputs = createArrivalMeter({ windowMs: 2000, gapMs: 50 })
  const latency = createLatencyTracker(256)

  let currentConfig = options.config
  let gpuCaptureEnabled = options.gpuCaptureEnabled === true
  let currentGpuTier: CaptureGpuTier = 'canvas2d'
  let signalTimeoutMs: number = options.signalTimeoutMs ?? DEFAULT_STREAM_TIMEOUT_MS.capture
  let running = false
  let generation = 0
  let stream: MediaStream | null = null
  let videoTrack: MediaStreamTrack | null = null
  let trackMuted = false
  let video: VideoWithRvfc | null = null
  let ctx: CanvasRenderingContext2D | null = null
  let gpuSampler: GpuCaptureSampler | null = null
  let gpuSamplingBusy = false
  let rvfcId: number | null = null
  let pumpTimer: ReturnType<typeof setInterval> | null = null
  let tickTimer: ReturnType<typeof setInterval> | null = null
  let frameWorker: Worker | null = null
  let lastSampleAt = -Infinity
  let lastKeepaliveAt = -Infinity
  let lastUiEmitAt = -Infinity
  let pendingCaptureAt: number | null = null
  let forceUiEmit = true

  const clearResources = (): void => {
    if (frameWorker !== null) {
      frameWorker.onmessage = null
      frameWorker.terminate()
      frameWorker = null
    }
    if (pumpTimer !== null) {
      clearInterval(pumpTimer)
      pumpTimer = null
    }
    if (tickTimer !== null) {
      clearInterval(tickTimer)
      tickTimer = null
    }
    if (gpuSampler !== null) {
      gpuSampler.destroy()
      gpuSampler = null
    }
    gpuSamplingBusy = false
    if (video !== null && rvfcId !== null && typeof video.cancelVideoFrameCallback === 'function') {
      try { video.cancelVideoFrameCallback(rvfcId) } catch { /* ignore */ }
    }
    rvfcId = null
    if (video !== null) {
      try { video.pause() } catch { /* ignore */ }
      video.srcObject = null
      video = null
    }
    ctx = null
    videoTrack = null
    trackMuted = false
    if (stream !== null) {
      for (const track of stream.getTracks()) {
        try { track.stop() } catch { /* ignore */ }
      }
      stream = null
      options.onStream?.(null)
    }
  }

  const maybeSample = (rgba: Uint8ClampedArray, now: number): void => {
    if (options.onSample === undefined) return
    if (now - lastSampleAt < CLASSIFY_SAMPLE_INTERVAL_MS) return
    lastSampleAt = now
    options.onSample(rgba, CAPTURE_GRID_W, CAPTURE_GRID_H)
  }

  const maybeKeepLiveStaticDesktopLit = (now: number): void => {
    if (!running || videoTrack === null) return
    if (trackMuted || videoTrack.muted === true || videoTrack.readyState === 'ended') return
    const interval = Math.min(1000, Math.max(100, Math.floor(signalTimeoutMs / 2)))
    if (now - lastKeepaliveAt < interval) return
    lastKeepaliveAt = now
    pipeline.keepCaptureAlive(now)
  }

  const emitTick = (now = clock()): void => {
    if (!running) return
    maybeKeepLiveStaticDesktopLit(now)
    const emitted = pipeline.tick(now)
    if (emitted === null) return
    outputs.mark(now)
    latency.recordOutput(now)
    if (pendingCaptureAt !== null) {
      latency.recordLatency(Math.max(0, now - pendingCaptureAt))
      pendingCaptureAt = null
    }
    options.onWireFrame?.(emitted.wireFrame)
    // A hidden tab still drives the strip. The panel preview waits until it is visible.
    if (isDocumentHidden()) return
    if (forceUiEmit || now - lastUiEmitAt >= PREVIEW_INTERVAL_MS) {
      lastUiEmitAt = now
      forceUiEmit = false
      const fps = outputs.snapshot(now).fps
      const latSnap = latency.snapshot(now)
      options.onFrame?.({
        previewHex: emitted.previewHex,
        fps,
        wireFrame: emitted.wireFrame,
        telemetry: {
          latencyP50Ms: latSnap.latencyP50Ms,
          latencyP95Ms: latSnap.latencyP95Ms,
          jitterMs: latSnap.jitterMs,
          outputFps: fps,
          targetOutputHz: pipeline.targetOutputHz,
          gpuTier: currentGpuTier,
          activeSource: pipeline.activeSource()
        }
      })
    }
  }

  const ensureFallbackGpuSampler = async (): Promise<GpuCaptureSampler | null> => {
    if (!gpuCaptureEnabled) return null
    if (gpuSampler !== null) return gpuSampler
    gpuSampler = await createGpuCaptureSampler({
      optIn: true,
      layout: resolveLayout(currentConfig),
      crop: currentConfig.crop,
      onTierChange: (tier, reason) => {
        currentGpuTier = tier
        options.onGpuTierChange?.(tier, reason)
      }
    })
    currentGpuTier = gpuSampler.tier()
    options.onGpuTierChange?.(currentGpuTier)
    return gpuSampler
  }

  const captureVideoFrame = (now: number): void => {
    if (!running || video === null || video.readyState < 2) return
    if (gpuCaptureEnabled) {
      if (gpuSamplingBusy) return
      const currentVideo = video
      gpuSamplingBusy = true
      void ensureFallbackGpuSampler()
        .then((sampler) => {
          if (sampler === null || !running || currentVideo !== video) return null
          return sampler.sampleFrame(currentVideo, now)
        })
        .then((res) => {
          if (res === null || !running) return
          lastKeepaliveAt = now
          pendingCaptureAt = now
          pipeline.processGpuColors(res.colors, now)
          if (res.rgba !== null) {
            maybeSample(res.rgba, now)
          }
          emitTick(now)
        })
        .catch((error) => {
          if (!running) return
          const msg = error instanceof Error ? error.message : String(error)
          stopInternal(true)
          options.onError?.(msg)
        })
        .finally(() => {
          gpuSamplingBusy = false
        })
      return
    }
    if (ctx === null) return
    try {
      ctx.drawImage(video, 0, 0, CAPTURE_GRID_W, CAPTURE_GRID_H)
      const image = ctx.getImageData(0, 0, CAPTURE_GRID_W, CAPTURE_GRID_H)
      lastKeepaliveAt = now
      pendingCaptureAt = now
      pipeline.processRgba(image.data, now)
      emitTick(now)
      maybeSample(image.data, now)
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      stopInternal(true)
      options.onError?.(msg)
    }
  }

  const stopInternal = (emitBlackout: boolean): void => {
    const wasRunning = running || stream !== null
    generation++
    running = false
    pendingCaptureAt = null
    clearResources()
    outputs.reset()
    latency.reset()
    lastKeepaliveAt = -Infinity
    lastUiEmitAt = -Infinity
    forceUiEmit = true
    if (emitBlackout && wasRunning) {
      const wireFrame = pipeline.blackoutFrame()
      const previewHex = '000000'.repeat(pipeline.leds)
      options.onWireFrame?.(wireFrame, { urgent: true })
      options.onFrame?.({
        previewHex,
        fps: 0,
        wireFrame,
        telemetry: {
          latencyP50Ms: 0,
          latencyP95Ms: 0,
          jitterMs: 0,
          outputFps: 0,
          targetOutputHz: pipeline.targetOutputHz,
          gpuTier: currentGpuTier,
          activeSource: null
        }
      })
    }
  }

  return {
    async start (): Promise<BrowserCaptureStartResult> {
      if (!isDisplayCaptureSupported()) {
        return { ok: false, error: 'Bu tarayıcı ekran yakalamayı (getDisplayMedia) desteklemiyor.' }
      }
      if (running) {
        stopInternal(false)
      }
      const gen = ++generation
      let acquired: MediaStream
      try {
        acquired = await navigator.mediaDevices.getDisplayMedia({
          // Hint only. The browser may still offer a window or a tab.
          video: {
            frameRate: { ideal: 60 },
            displaySurface: 'monitor'
          } as MediaTrackConstraints,
          audio: false
        })
      } catch (error) {
        if (gen !== generation) return { ok: false, cancelled: true }
        const described = describeDisplayError(error)
        return described.cancelled
          ? { ok: false, cancelled: true }
          : { ok: false, error: described.message }
      }

      if (gen !== generation) {
        for (const track of acquired.getTracks()) track.stop()
        return { ok: false, cancelled: true }
      }

      const track = acquired.getVideoTracks()[0]
      if (track === undefined) {
        for (const t of acquired.getTracks()) t.stop()
        return { ok: false, error: 'Seçilen kaynakta video akışı bulunamadı.' }
      }

      stream = acquired
      videoTrack = track
      trackMuted = track.muted === true
      outputs.reset()
      latency.reset()
      pendingCaptureAt = null
      lastKeepaliveAt = clock()
      lastUiEmitAt = -Infinity
      forceUiEmit = true
      running = true
      options.onStream?.(acquired)

      track.addEventListener('ended', () => {
        if (gen !== generation || !running) return
        stopInternal(true)
        options.onEnded?.()
      }, { once: true })
      track.addEventListener('mute', () => {
        if (gen !== generation || !running) return
        trackMuted = true
        options.onNeedsRepick?.('muted')
      })
      track.addEventListener('unmute', () => {
        if (gen !== generation || !running) return
        trackMuted = false
        pipeline.keepCaptureAlive(clock())
        options.onNeedsRepick?.(null)
      })

      const worker = openFrameWorker(track, gpuCaptureEnabled, currentConfig)
      if (worker !== null) {
        frameWorker = worker
        const health = createFrameHealth()
        worker.onmessage = (event: MessageEvent<{
          type: string
          rgba?: ArrayBuffer
          colors?: ArrayBuffer
          tier?: CaptureGpuTier
          reason?: string
          message?: string
        }>) => {
          if (gen !== generation || !running) return
          if (event.data.type === 'tier' && event.data.tier !== undefined) {
            currentGpuTier = event.data.tier
            options.onGpuTierChange?.(event.data.tier, event.data.reason)
            return
          }
          if (event.data.type === 'colors' && event.data.colors !== undefined) {
            const now = clock()
            lastKeepaliveAt = now
            pendingCaptureAt = now
            pipeline.processGpuColors(new Float32Array(event.data.colors), now)
            if (event.data.rgba !== undefined) {
              const rgba = new Uint8ClampedArray(event.data.rgba)
              maybeSample(rgba, now)
              const problem = health.observe(rgba, now)
              if (problem !== null) options.onNeedsRepick?.(problem)
            }
            emitTick(now)
            return
          }
          if (event.data.type === 'frame' && event.data.rgba !== undefined) {
            const rgba = new Uint8ClampedArray(event.data.rgba)
            const now = clock()
            lastKeepaliveAt = now
            pendingCaptureAt = now
            pipeline.processRgba(rgba, now)
            emitTick(now)
            maybeSample(rgba, now)
            const problem = health.observe(rgba, now)
            if (problem !== null) options.onNeedsRepick?.(problem)
            return
          }
          if (event.data.type === 'error') {
            options.onError?.(event.data.message ?? 'Kare okunamadı.')
          }
        }
      } else {
        const canvas = document.createElement('canvas')
        canvas.width = CAPTURE_GRID_W
        canvas.height = CAPTURE_GRID_H
        const context = canvas.getContext('2d', { willReadFrequently: true })
        if (context === null) {
          stopInternal(false)
          return { ok: false, error: '2D canvas bağlamı oluşturulamadı.' }
        }
        const videoEl = document.createElement('video') as VideoWithRvfc
        videoEl.muted = true
        videoEl.playsInline = true
        videoEl.autoplay = true
        videoEl.srcObject = acquired
        video = videoEl
        ctx = context
        try {
          await videoEl.play()
        } catch {
          // A muted element can still reject play(); frames arrive with metadata.
        }

        if (gen !== generation || !running) {
          return { ok: false, cancelled: true }
        }

        if (typeof videoEl.requestVideoFrameCallback === 'function') {
          const onFrameCb = () => {
            if (gen !== generation || !running) return
            captureVideoFrame(clock())
            if (gen === generation && running && videoEl.requestVideoFrameCallback !== undefined) {
              rvfcId = videoEl.requestVideoFrameCallback(onFrameCb)
            }
          }
          rvfcId = videoEl.requestVideoFrameCallback(onFrameCb)
        } else {
          pumpTimer = setInterval(() => {
            if (gen !== generation || !running) return
            captureVideoFrame(clock())
          }, FALLBACK_CAPTURE_MS)
        }
      }

      // The smoother still advances when the picture is still. This does not
      // read pixels; the worker (or the fallback above) does that.
      tickTimer = setInterval(() => {
        if (gen !== generation || !running) return
        emitTick(clock())
      }, TICK_MS)

      return { ok: true }
    },

    stop (): void {
      stopInternal(true)
    },

    isRunning (): boolean {
      return running
    },

    getStream (): MediaStream | null {
      return stream
    },

    setConfig (config: EngineConfig): void {
      currentConfig = config
      pipeline.setConfig(config)
      if (frameWorker !== null) {
        frameWorker.postMessage({
          type: 'config',
          gpuCapture: gpuCaptureEnabled,
          layout: resolveLayout(config),
          crop: config.crop
        })
      }
      if (gpuSampler !== null) {
        gpuSampler.setLayout(resolveLayout(config), config.crop)
      }
      forceUiEmit = true
    },

    setTargetOutputHz (hz: number): void {
      pipeline.setTargetOutputHz(hz)
      forceUiEmit = true
    },

    setBrightness (pct: number): void {
      pipeline.setBrightness(pct)
      forceUiEmit = true
      if (running) emitTick(clock())
    },

    setEnabled (on: boolean): void {
      pipeline.setEnabled(on)
      forceUiEmit = true
      if (running) emitTick(clock())
    },

    setSolidLinear (linear: readonly [number, number, number] | null): void {
      pipeline.setSolidLinear(linear)
      forceUiEmit = true
      if (running) emitTick(clock())
    },

    setBackgroundLinear (linear: readonly [number, number, number] | null): void {
      pipeline.setBackgroundLinear(linear)
      forceUiEmit = true
      if (running) emitTick(clock())
    },

    setSignalTimeoutMs (ms: number): void {
      signalTimeoutMs = clampTimeoutMs(ms)
      pipeline.setSignalTimeoutMs(signalTimeoutMs)
    },

    setEffect (kind: EffectKind | null, params?: EffectParams): void {
      pipeline.setEffect(kind, params)
      forceUiEmit = true
      if (running) emitTick(clock())
    },

    setAudioActive (active: boolean, params?: AudioReactiveParams): void {
      pipeline.setAudioActive(active, params)
      forceUiEmit = true
    },

    pushAudioFrame (bandsOrColors: AudioBands | Float32Array, params?: AudioReactiveParams): void {
      pipeline.pushAudioFrame(bandsOrColors, params, clock())
    },

    setSceneOptions (sceneOpts: SceneOptions): void {
      pipeline.setSceneOptions(sceneOpts)
    },

    setSceneSignals (signals: SceneSignals): void {
      pipeline.setSceneSignals(signals, clock())
    },

    setGpuCaptureEnabled (enabled: boolean): void {
      gpuCaptureEnabled = enabled === true
      if (!gpuCaptureEnabled && gpuSampler !== null) {
        gpuSampler.destroy()
        gpuSampler = null
        currentGpuTier = 'canvas2d'
      }
      if (frameWorker !== null) {
        frameWorker.postMessage({
          type: 'config',
          gpuCapture: gpuCaptureEnabled,
          layout: resolveLayout(currentConfig),
          crop: currentConfig.crop
        })
      }
    },

    activeSource (): ActiveSourceSummary | null {
      return pipeline.activeSource()
    },

    getMuxer (): PriorityMuxer {
      return pipeline.muxer
    }
  }
}

export interface AmbientOutputRunnerOptions {
  config: EngineConfig
  brightness?: number
  enabled?: boolean
  solidLinear?: readonly [number, number, number] | null
  onFrame?: (frame: BrowserCaptureFrame) => void
  onWireFrame?: (wireFrame: Uint8Array, meta?: { urgent?: boolean }) => void
  onError?: (error: string) => void
}

export interface AmbientOutputRunner {
  start (): void
  stop (): void
  isRunning (): boolean
  setConfig (config: EngineConfig): void
  setTargetOutputHz (hz: number): void
  setBrightness (pct: number): void
  setEnabled (on: boolean): void
  setSolidLinear (linear: readonly [number, number, number] | null): void
  setEffect (kind: EffectKind | null, params?: EffectParams): void
  setAudioEnabled (on: boolean, params?: AudioReactiveParams): Promise<AudioCaptureStartResult>
  setAudioParams (params: AudioReactiveParams): void
  activeSource (): ActiveSourceSummary | null
}

/**
 * Capture-less output host for built-in ambient effects and opt-in audio-reactive
 * mode when `getDisplayMedia` screen capture is not active.
 */
export function createAmbientOutputRunner (options: AmbientOutputRunnerOptions): AmbientOutputRunner {
  const clock = (): number => performance.now()
  const pipeline = createBrowserCapturePipeline(options.config, clock)
  if (options.brightness !== undefined) pipeline.setBrightness(options.brightness)
  if (options.enabled !== undefined) pipeline.setEnabled(options.enabled)
  if (options.solidLinear !== undefined) pipeline.setSolidLinear(options.solidLinear)

  const outputs = createArrivalMeter({ windowMs: 2000, gapMs: 50 })
  let running = false
  let timer: ReturnType<typeof setInterval> | null = null
  let lastUiEmitAt = -Infinity
  let forceUiEmit = true
  let audioCapture: AudioCaptureController | null = null
  let audioParams: AudioReactiveParams = {}

  const emitTick = (now = clock()): void => {
    if (!running) return
    const emitted = pipeline.tick(now)
    if (emitted === null) return
    outputs.mark(now)
    options.onWireFrame?.(emitted.wireFrame)
    if (isDocumentHidden()) return
    if (forceUiEmit || now - lastUiEmitAt >= PREVIEW_INTERVAL_MS) {
      lastUiEmitAt = now
      forceUiEmit = false
      const fps = outputs.snapshot(now).fps
      options.onFrame?.({
        previewHex: emitted.previewHex,
        fps,
        wireFrame: emitted.wireFrame,
        telemetry: {
          latencyP50Ms: 0,
          latencyP95Ms: 0,
          jitterMs: 0,
          outputFps: fps,
          targetOutputHz: pipeline.targetOutputHz,
          activeSource: pipeline.activeSource()
        }
      })
    }
  }

  return {
    start (): void {
      if (running) return
      running = true
      outputs.reset()
      lastUiEmitAt = -Infinity
      forceUiEmit = true
      emitTick(clock())
      timer = setInterval(() => {
        emitTick(clock())
      }, TICK_MS)
    },

    stop (): void {
      const wasRunning = running
      running = false
      if (timer !== null) {
        clearInterval(timer)
        timer = null
      }
      if (audioCapture !== null) {
        void audioCapture.stop()
        audioCapture = null
      }
      pipeline.setEffect(null)
      pipeline.setAudioActive(false)
      outputs.reset()
      if (wasRunning) {
        const wireFrame = pipeline.blackoutFrame()
        const previewHex = '000000'.repeat(pipeline.leds)
        options.onWireFrame?.(wireFrame, { urgent: true })
        options.onFrame?.({
          previewHex,
          fps: 0,
          wireFrame,
          telemetry: {
            latencyP50Ms: 0,
            latencyP95Ms: 0,
            jitterMs: 0,
            outputFps: 0,
            targetOutputHz: pipeline.targetOutputHz,
            activeSource: null
          }
        })
      }
    },

    isRunning (): boolean {
      return running
    },

    setConfig (config: EngineConfig): void {
      pipeline.setConfig(config)
      audioCapture?.setLedCount(pipeline.leds)
      forceUiEmit = true
    },

    setTargetOutputHz (hz: number): void {
      pipeline.setTargetOutputHz(hz)
      forceUiEmit = true
    },

    setBrightness (pct: number): void {
      pipeline.setBrightness(pct)
      forceUiEmit = true
      if (running) emitTick(clock())
    },

    setEnabled (on: boolean): void {
      pipeline.setEnabled(on)
      forceUiEmit = true
      if (running) emitTick(clock())
    },

    setSolidLinear (linear: readonly [number, number, number] | null): void {
      pipeline.setSolidLinear(linear)
      forceUiEmit = true
      if (running) emitTick(clock())
    },

    setEffect (kind: EffectKind | null, params?: EffectParams): void {
      pipeline.setEffect(kind, params)
      forceUiEmit = true
      if (running) emitTick(clock())
    },

    async setAudioEnabled (on: boolean, params?: AudioReactiveParams): Promise<AudioCaptureStartResult> {
      if (params !== undefined) audioParams = { ...params }
      if (!on) {
        if (audioCapture === null) {
          return { ok: true }
        }
        await audioCapture.stop()
        audioCapture = null
        pipeline.setAudioActive(false)
        forceUiEmit = true
        return { ok: true }
      }
      if (audioCapture !== null && audioCapture.isRunning()) {
        audioCapture.setLedCount(pipeline.leds)
        audioCapture.setParams(audioParams)
        return { ok: true }
      }
      if (audioCapture === null) {
        // Route samples through the pipeline, not straight into the muxer:
        // pushAudioFrame bumps the pipeline's audio sequence, so the smoother
        // sees every new sample instead of freezing on the first one (#58).
        audioCapture = createAudioCapture({
          leds: pipeline.leds,
          params: audioParams,
          onColors: (colors) => { pipeline.pushAudioFrame(colors, undefined, clock()) },
          onError: options.onError
        })
      } else {
        audioCapture.setLedCount(pipeline.leds)
        audioCapture.setParams(audioParams)
      }
      const res = await audioCapture.start()
      if (!res.ok) {
        audioCapture = null
        pipeline.setAudioActive(false)
        return res
      }
      forceUiEmit = true
      return res
    },

    setAudioParams (params: AudioReactiveParams): void {
      audioParams = { ...params }
      audioCapture?.setParams(audioParams)
    },

    activeSource (): ActiveSourceSummary | null {
      return pipeline.activeSource()
    }
  }
}

/**
 * Transport-neutral `FrameSource` adapter wrapping `getDisplayMedia` so the pure
 * engine boundary (`lib/engine/frame-source.ts`) remains decoupled from browser APIs.
 */
export function createDisplayFrameSource (options: {
  width?: number
  height?: number
  frameRate?: number
} = {}): FrameSource {
  const width = options.width ?? CAPTURE_GRID_W
  const height = options.height ?? CAPTURE_GRID_H
  const frameRate = options.frameRate ?? 60
  const listeners = new Set<FrameListener>()

  let running = false
  let generation = 0
  let stream: MediaStream | null = null
  let worker: Worker | null = null
  let video: VideoWithRvfc | null = null
  let ctx: CanvasRenderingContext2D | null = null
  let rvfcId: number | null = null
  let timer: ReturnType<typeof setInterval> | null = null

  const cleanup = (): void => {
    running = false
    if (worker !== null) {
      worker.onmessage = null
      worker.terminate()
      worker = null
    }
    if (timer !== null) {
      clearInterval(timer)
      timer = null
    }
    if (video !== null && rvfcId !== null && typeof video.cancelVideoFrameCallback === 'function') {
      try { video.cancelVideoFrameCallback(rvfcId) } catch { /* ignore */ }
    }
    rvfcId = null
    if (video !== null) {
      try { video.pause() } catch { /* ignore */ }
      video.srcObject = null
      video = null
    }
    ctx = null
    if (stream !== null) {
      for (const track of stream.getTracks()) {
        try { track.stop() } catch { /* ignore */ }
      }
      stream = null
    }
  }

  const emitFrame = (rgba: Uint8ClampedArray | Uint8Array, timestampMs: number): void => {
    const frame = { width, height, rgba, timestampMs }
    for (const listener of listeners) {
      listener(frame)
    }
  }

  return {
    async start (): Promise<FrameSourceStartResult> {
      if (!isDisplayCaptureSupported()) {
        return { ok: false, error: 'Bu tarayıcı ekran yakalamayı (getDisplayMedia) desteklemiyor.' }
      }
      if (running) cleanup()
      const gen = ++generation
      let acquired: MediaStream
      try {
        acquired = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: frameRate }, displaySurface: 'monitor' } as MediaTrackConstraints,
          audio: false
        })
      } catch (error) {
        if (gen !== generation) return { ok: false, cancelled: true }
        const described = describeDisplayError(error)
        return described.cancelled
          ? { ok: false, cancelled: true }
          : { ok: false, error: described.message }
      }

      if (gen !== generation) {
        for (const t of acquired.getTracks()) t.stop()
        return { ok: false, cancelled: true }
      }

      const track = acquired.getVideoTracks()[0]
      if (track === undefined) {
        for (const t of acquired.getTracks()) t.stop()
        return { ok: false, error: 'Seçilen kaynakta video akışı bulunamadı.' }
      }

      stream = acquired
      running = true
      track.addEventListener('ended', () => {
        if (gen === generation) cleanup()
      }, { once: true })

      const Processor = (globalThis as { MediaStreamTrackProcessor?: new (init: { track: MediaStreamTrack }) => TrackProcessor }).MediaStreamTrackProcessor
      if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && Processor !== undefined) {
        try {
          const processor = new Processor({ track })
          const w = new Worker(new URL('./capture-frame-worker.ts', import.meta.url), { type: 'module' })
          w.onmessage = (event: MessageEvent<{ type: string; rgba?: ArrayBuffer }>) => {
            if (gen !== generation || !running) return
            if (event.data.type === 'frame' && event.data.rgba !== undefined) {
              emitFrame(new Uint8ClampedArray(event.data.rgba), performance.now())
            }
          }
          w.postMessage({ type: 'start', readable: processor.readable }, [processor.readable])
          worker = w
          return { ok: true }
        } catch {
          // Fall back to <video> + 2D canvas below.
        }
      }

      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (context === null) {
        cleanup()
        return { ok: false, error: '2D canvas bağlamı oluşturulamadı.' }
      }
      const videoEl = document.createElement('video') as VideoWithRvfc
      videoEl.muted = true
      videoEl.playsInline = true
      videoEl.autoplay = true
      videoEl.srcObject = acquired
      video = videoEl
      ctx = context
      try { await videoEl.play() } catch { /* ignore */ }

      const readOnce = () => {
        if (gen !== generation || !running || video === null || ctx === null || video.readyState < 2) return
        ctx.drawImage(video, 0, 0, width, height)
        emitFrame(ctx.getImageData(0, 0, width, height).data, performance.now())
      }

      if (typeof videoEl.requestVideoFrameCallback === 'function') {
        const cb = () => {
          if (gen !== generation || !running) return
          readOnce()
          if (gen === generation && running && videoEl.requestVideoFrameCallback !== undefined) {
            rvfcId = videoEl.requestVideoFrameCallback(cb)
          }
        }
        rvfcId = videoEl.requestVideoFrameCallback(cb)
      } else {
        timer = setInterval(readOnce, Math.max(8, Math.round(1000 / frameRate)))
      }

      return { ok: true }
    },

    stop (): void {
      generation++
      cleanup()
    },

    isRunning (): boolean {
      return running
    },

    subscribe (listener: FrameListener): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}
