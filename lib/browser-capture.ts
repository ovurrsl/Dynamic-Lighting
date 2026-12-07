import { createAdjustment, type Adjustment } from '#lib/engine/adjust'
import { createBorderDetector, type BorderDetector } from '#lib/engine/border'
import { resolveLayout, type BorderConfig, type EngineConfig } from '#lib/engine/config'
import { allocLinearGrid, createRgbaDecoder } from '#lib/engine/decode'
import { clamp01, encodeLinear16, encodeLinear16Snapped8, linearToSrgb } from '#lib/light'
import { createColorOrder, type ColorOrderStage } from '#lib/engine/order'
import { HEADER_SIZE, encodeAfx, frameSize } from '#lib/engine/protocol'
import { createSampler, type SampleMode, type Sampler } from '#lib/engine/sample'
import { createSmoother, type Smoother } from '#lib/engine/smooth'
import { createArrivalMeter, createLatencyTracker } from '#lib/engine/stats'
import { createFrameHealth, type FrameProblem } from '#lib/capture-health'
import { NO_BORDER, allocLedColors, fillLedColors, type Border, type LedColors, type LedRect } from '#lib/engine/types'

export const CAPTURE_GRID_W = 128
export const CAPTURE_GRID_H = 72

const OUTPUT_HZ = 120
const MIN_TARGET_OUTPUT_HZ = 15
const MAX_TARGET_OUTPUT_HZ = 120
const TICK_MS = 4
const FALLBACK_CAPTURE_MS = 16
const PREVIEW_INTERVAL_MS = 66
const CLASSIFY_SAMPLE_INTERVAL_MS = 1500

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

export interface BrowserCaptureTickResult {
  previewHex: string
  wireFrame: Uint8Array
}

export interface BrowserCapturePipeline {
  readonly leds: number
  readonly targetOutputHz: number
  processRgba (rgba: Uint8ClampedArray | Uint8Array, now?: number): void
  tick (now?: number): BrowserCaptureTickResult | null
  setConfig (config: EngineConfig): void
  setTargetOutputHz (hz: number): void
  setBrightness (pct: number): void
  setEnabled (on: boolean): void
  setSolidLinear (linear: readonly [number, number, number] | null): void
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
  switch (mode) {
    case 'linear':
      return createSmoother({
        mode: 'linear',
        count: leds,
        outputHz,
        ...(settlingMs === undefined ? {} : { settlingMs })
      }, clock)
    case 'decay':
      return createSmoother({
        mode: 'decay',
        count: leds,
        outputHz,
        ...(settlingMs === undefined ? {} : { settlingMs }),
        ...(decay === undefined ? {} : { decay })
      }, clock)
    case 'asymmetric':
      return createSmoother({
        mode: 'asymmetric',
        count: leds,
        outputHz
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
    sampler: createSampler({ layout, width: CAPTURE_GRID_W, height: CAPTURE_GRID_H }),
    adjustment: createAdjustment([{ leds: '*', ...(config.adjustment ?? {}) }], leds),
    order: createColorOrder(leds, {
      order: config.colorOrder.order,
      ...(config.colorOrder.overrides === undefined ? {} : { overrides: config.colorOrder.overrides })
    }),
    smoother: buildSmoother(config, leds, clock, outputHz),
    dither16: config.smoothing?.dither !== false,
    captureColors: allocLedColors(leds),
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

/**
 * Pure, DOM-free capture-to-wire pipeline backed by `#lib/engine/*`.
 * Decodes 128x72 RGBA frames into linear light, detects black bars, samples per
 * LED, scales by live brightness, applies adjustment + temporal smoothing,
 * emits RGB sRGB preview hex before channel permutation, and encodes `Afx` wire frames.
 */
export function createBrowserCapturePipeline (
  initialConfig: EngineConfig,
  clock: () => number = () => performance.now()
): BrowserCapturePipeline {
  const decoder = createRgbaDecoder(CAPTURE_GRID_W, CAPTURE_GRID_H)
  const grid = allocLinearGrid(CAPTURE_GRID_W, CAPTURE_GRID_H)

  let targetOutputHz = OUTPUT_HZ
  let stages = buildStages(initialConfig, clock, targetOutputHz)
  let detector = buildBorderDetector(initialConfig.border, clock)
  let border: Readonly<Border> = NO_BORDER
  let brightnessPct = 100
  let enabled = true
  let solidLinear: [number, number, number] | null = null
  let hasCaptureFrame = false

  const pushCaptureTarget = (t: number): void => {
    const s = stages
    s.target.set(s.captureColors)
    const scale = brightnessPct / 100
    if (scale !== 1) {
      for (let i = 0; i < s.target.length; i++) {
        s.target[i] = (s.target[i] ?? 0) * scale
      }
    }
    s.adjustment.setBacklightEnabled(true)
    s.adjustment.apply(s.target)
    zeroBlacklisted(s.target, s.layout)
    s.smoother.setTarget(s.target, t)
  }

  const encodeColorsToWire = (s: PipelineStages, colors: LedColors): Uint8Array => {
    s.order.apply(colors)
    if (s.dither16) encodeLinear16(colors, s.wirePayload)
    else encodeLinear16Snapped8(colors, s.wirePayload)
    encodeAfx(s.wirePayload, s.wire)
    return s.wire.slice()
  }

  return {
    get leds (): number {
      return stages.leds
    },

    get targetOutputHz (): number {
      return targetOutputHz
    },

    processRgba (rgba: Uint8ClampedArray | Uint8Array, now?: number): void {
      const t = now ?? clock()
      decoder.decode(rgba, grid)
      border = detector.process(grid, t)
      const s = stages
      s.sampler.setBorder(border)
      s.sampler.sample(grid, s.captureColors, s.sampleMode)
      hasCaptureFrame = true
      if (enabled && solidLinear === null) {
        pushCaptureTarget(t)
      }
    },

    tick (now?: number): BrowserCaptureTickResult | null {
      const t = now ?? clock()
      const s = stages
      const smootherOut = s.smoother.tick(t)
      if (smootherOut === null) return null

      if (!enabled) {
        s.scratchOut.fill(0)
        const previewHex = encodePreviewHex(s.scratchOut)
        s.wirePayload.fill(0)
        encodeAfx(s.wirePayload, s.wire)
        return { previewHex, wireFrame: s.wire.slice() }
      }

      if (solidLinear !== null) {
        fillLedColors(s.scratchOut, solidLinear[0], solidLinear[1], solidLinear[2])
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
      stages = next
      detector = nextDetector
      border = nextBorder
      if (hasCaptureFrame) {
        next.sampler.sample(grid, next.captureColors, next.sampleMode)
        if (enabled && solidLinear === null) {
          pushCaptureTarget(clock())
        }
      }
    },

    setTargetOutputHz (hz: number): void {
      const nextHz = clampOutputHz(hz)
      if (nextHz === targetOutputHz) return
      targetOutputHz = nextHz
      stages.smoother = buildSmoother(stages.config, stages.leds, clock, targetOutputHz)
      if (hasCaptureFrame && enabled && solidLinear === null) {
        pushCaptureTarget(clock())
      }
    },

    setBrightness (pct: number): void {
      brightnessPct = clampPct(pct)
      if (enabled && solidLinear === null && hasCaptureFrame) {
        pushCaptureTarget(clock())
      }
    },

    setEnabled (on: boolean): void {
      if (enabled === on) return
      enabled = on
      if (!on) {
        stages.smoother.reset()
      } else if (solidLinear === null && hasCaptureFrame) {
        pushCaptureTarget(clock())
      }
    },

    setSolidLinear (linear: readonly [number, number, number] | null): void {
      solidLinear = linear === null
        ? null
        : [clamp01(linear[0]), clamp01(linear[1]), clamp01(linear[2])]
      if (solidLinear === null && enabled && hasCaptureFrame) {
        pushCaptureTarget(clock())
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
  onFrame?: (frame: BrowserCaptureFrame) => void
  onWireFrame?: (wireFrame: Uint8Array) => void
  onStream?: (stream: MediaStream | null) => void
  onEnded?: () => void
  onError?: (error: string) => void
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

function openFrameWorker (track: MediaStreamTrack): Worker | null {
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return null
  const Processor = (globalThis as { MediaStreamTrackProcessor?: new (init: { track: MediaStreamTrack }) => TrackProcessor }).MediaStreamTrackProcessor
  if (Processor === undefined) return null
  try {
    const processor = new Processor({ track })
    const worker = new Worker(new URL('./capture-frame-worker.ts', import.meta.url), { type: 'module' })
    worker.postMessage({ type: 'start', readable: processor.readable }, [processor.readable])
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

  const outputs = createArrivalMeter({ windowMs: 2000, gapMs: 50 })
  const latency = createLatencyTracker(256)

  let running = false
  let generation = 0
  let stream: MediaStream | null = null
  let video: VideoWithRvfc | null = null
  let ctx: CanvasRenderingContext2D | null = null
  let rvfcId: number | null = null
  let pumpTimer: ReturnType<typeof setInterval> | null = null
  let tickTimer: ReturnType<typeof setInterval> | null = null
  let frameWorker: Worker | null = null
  let lastSampleAt = -Infinity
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
      options.onStream?.(null)
    }
  }

  const maybeSample = (rgba: Uint8ClampedArray, now: number): void => {
    if (options.onSample === undefined) return
    if (now - lastSampleAt < CLASSIFY_SAMPLE_INTERVAL_MS) return
    lastSampleAt = now
    options.onSample(rgba, CAPTURE_GRID_W, CAPTURE_GRID_H)
  }

  const emitTick = (now = clock()): void => {
    if (!running) return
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
          targetOutputHz: pipeline.targetOutputHz
        }
      })
    }
  }

  const captureVideoFrame = (now: number): void => {
    if (!running || video === null || ctx === null || video.readyState < 2) return
    try {
      ctx.drawImage(video, 0, 0, CAPTURE_GRID_W, CAPTURE_GRID_H)
      const image = ctx.getImageData(0, 0, CAPTURE_GRID_W, CAPTURE_GRID_H)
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
    lastUiEmitAt = -Infinity
    forceUiEmit = true
    if (emitBlackout && wasRunning) {
      const wireFrame = pipeline.blackoutFrame()
      const previewHex = '000000'.repeat(pipeline.leds)
      options.onWireFrame?.(wireFrame)
      options.onFrame?.({
        previewHex,
        fps: 0,
        wireFrame,
        telemetry: {
          latencyP50Ms: 0,
          latencyP95Ms: 0,
          jitterMs: 0,
          outputFps: 0,
          targetOutputHz: pipeline.targetOutputHz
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
      outputs.reset()
      latency.reset()
      pendingCaptureAt = null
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
        options.onNeedsRepick?.('muted')
      })
      track.addEventListener('unmute', () => {
        if (gen !== generation || !running) return
        options.onNeedsRepick?.(null)
      })

      const worker = openFrameWorker(track)
      if (worker !== null) {
        frameWorker = worker
        const health = createFrameHealth()
        worker.onmessage = (event: MessageEvent<{ type: string, rgba?: ArrayBuffer, message?: string }>) => {
          if (gen !== generation || !running) return
          if (event.data.type === 'frame' && event.data.rgba !== undefined) {
            const rgba = new Uint8ClampedArray(event.data.rgba)
            const now = clock()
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
      pipeline.setConfig(config)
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
    }
  }
}
