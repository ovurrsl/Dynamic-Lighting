import { createAdjustment, type Adjustment } from '#lib/engine/adjust'
import { createBorderDetector, type BorderDetector } from '#lib/engine/border'
import { resolveLayout, type BorderConfig, type EngineConfig } from '#lib/engine/config'
import { allocLinearGrid, createRgbaDecoder } from '#lib/engine/decode'
import { LEVELS_16BIT, createDither, type Dither } from '#lib/engine/dither'
import { createColorOrder, type ColorOrderStage } from '#lib/engine/order'
import { HEADER_SIZE, encodeAfx, frameSize } from '#lib/engine/protocol'
import { createSampler, type SampleMode, type Sampler } from '#lib/engine/sample'
import { createSmoother, type Smoother } from '#lib/engine/smooth'
import { createArrivalMeter } from '#lib/engine/stats'
import { NO_BORDER, allocLedColors, fillLedColors, type Border, type LedColors, type LedRect } from '#lib/engine/types'
import { clamp01, encodeLinear16, linearToSrgb } from '#lib/light'

export const CAPTURE_GRID_W = 128
export const CAPTURE_GRID_H = 72

const OUTPUT_HZ = 120
const WORKER_TICK_MS = 8
const FALLBACK_TICK_MS = 4
const FALLBACK_CAPTURE_MS = 16
const PREVIEW_INTERVAL_MS = 66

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
  processRgba (rgba: Uint8ClampedArray | Uint8Array, now?: number): void
  tick (now?: number): BrowserCaptureTickResult | null
  setConfig (config: EngineConfig): void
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
  dither: Dither | null
  ditherCodes: Uint16Array | null
  captureColors: LedColors
  target: LedColors
  scratchOut: LedColors
  wire: Uint8Array
  wirePayload: Uint8Array
}

function buildSmoother (config: EngineConfig, leds: number, clock: () => number): Smoother {
  const sc = config.smoothing
  const mode = sc?.mode ?? 'asymmetric'
  const settlingMs = sc?.settlingMs
  const decay = sc?.decay
  switch (mode) {
    case 'linear':
      return createSmoother({
        mode: 'linear',
        count: leds,
        outputHz: OUTPUT_HZ,
        ...(settlingMs === undefined ? {} : { settlingMs })
      }, clock)
    case 'decay':
      return createSmoother({
        mode: 'decay',
        count: leds,
        outputHz: OUTPUT_HZ,
        ...(settlingMs === undefined ? {} : { settlingMs }),
        ...(decay === undefined ? {} : { decay })
      }, clock)
    case 'asymmetric':
      return createSmoother({
        mode: 'asymmetric',
        count: leds,
        outputHz: OUTPUT_HZ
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

function buildStages (config: EngineConfig, clock: () => number): PipelineStages {
  const layout = resolveLayout(config)
  const leds = layout.length
  const wire = new Uint8Array(frameSize('Afx', leds))
  const ditherEnabled = config.smoothing?.dither === true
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
    smoother: buildSmoother(config, leds, clock),
    dither: ditherEnabled ? createDither(leds, LEVELS_16BIT) : null,
    ditherCodes: ditherEnabled ? new Uint16Array(leds * 3) : null,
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

function encodeUint16Be (codes: Uint16Array, out: Uint8Array): void {
  for (let i = 0; i < codes.length; i++) {
    const v = codes[i] ?? 0
    out[i * 2] = v >> 8
    out[i * 2 + 1] = v & 0xff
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

  let stages = buildStages(initialConfig, clock)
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
    if (s.dither !== null && s.ditherCodes !== null) {
      s.dither.apply(colors, s.ditherCodes)
      encodeUint16Be(s.ditherCodes, s.wirePayload)
    } else {
      encodeLinear16(colors, s.wirePayload)
    }
    encodeAfx(s.wirePayload, s.wire)
    return s.wire.slice()
  }

  return {
    get leds (): number {
      return stages.leds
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
      const next = buildStages(nextConfig, clock)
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
        stages.dither?.reset()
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

export interface BrowserCaptureFrame {
  previewHex: string
  fps: number
  wireFrame: Uint8Array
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
  onEnded?: () => void
  onError?: (error: string) => void
}

export interface BrowserCapture {
  start (): Promise<BrowserCaptureStartResult>
  stop (): void
  isRunning (): boolean
  setConfig (config: EngineConfig): void
  setBrightness (pct: number): void
  setEnabled (on: boolean): void
  setSolidLinear (linear: readonly [number, number, number] | null): void
}

type VideoWithRvfc = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, metadata: unknown) => void) => number
  cancelVideoFrameCallback?: (handle: number) => void
}

interface CaptureVideoFrame {
  close (): void
}

interface TrackProcessorInstance {
  readonly readable: ReadableStream<CaptureVideoFrame>
}

type TrackProcessorCtor = new (init: { track: MediaStreamTrack; maxBufferSize?: number }) => TrackProcessorInstance

type CanvasContext2DLike = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

function getTrackProcessorCtor (): TrackProcessorCtor | null {
  const ctor = (globalThis as { MediaStreamTrackProcessor?: unknown }).MediaStreamTrackProcessor
  return typeof ctor === 'function' ? (ctor as TrackProcessorCtor) : null
}

function isDocumentHidden (): boolean {
  const doc = (globalThis as { document?: { hidden?: boolean } }).document
  return doc?.hidden === true
}

function createSurfaceContext (): CanvasContext2DLike | null {
  const OffscreenCtor = (globalThis as { OffscreenCanvas?: typeof OffscreenCanvas }).OffscreenCanvas
  if (typeof OffscreenCtor === 'function') {
    const oc = new OffscreenCtor(CAPTURE_GRID_W, CAPTURE_GRID_H)
    const ctx = oc.getContext('2d', { willReadFrequently: true })
    if (ctx !== null) return ctx
  }
  const doc = (globalThis as { document?: Document }).document
  if (doc !== undefined && typeof doc.createElement === 'function') {
    const canvas = doc.createElement('canvas')
    canvas.width = CAPTURE_GRID_W
    canvas.height = CAPTURE_GRID_H
    return canvas.getContext('2d', { willReadFrequently: true })
  }
  return null
}

function startPulseTimer (intervalMs: number, onPulse: () => void): () => void {
  const WorkerCtor = (globalThis as { Worker?: typeof Worker }).Worker
  const BlobCtor = (globalThis as { Blob?: typeof Blob }).Blob
  const urlApi = (globalThis as { URL?: typeof URL }).URL
  if (
    typeof WorkerCtor === 'function' &&
    typeof BlobCtor === 'function' &&
    urlApi !== undefined &&
    typeof urlApi.createObjectURL === 'function'
  ) {
    let blobUrl: string | null = null
    let worker: Worker | null = null
    try {
      const code = `const id = setInterval(() => postMessage(0), ${intervalMs}); onmessage = () => { clearInterval(id); close(); };`
      blobUrl = urlApi.createObjectURL(new BlobCtor([code], { type: 'text/javascript' }))
      worker = new WorkerCtor(blobUrl)
      worker.onmessage = () => { onPulse() }
      return () => {
        if (worker !== null) {
          try { worker.postMessage(0) } catch { /* ignore */ }
          try { worker.terminate() } catch { /* ignore */ }
          worker = null
        }
        if (blobUrl !== null) {
          try { urlApi.revokeObjectURL(blobUrl) } catch { /* ignore */ }
          blobUrl = null
        }
      }
    } catch {
      if (worker !== null) {
        try { worker.terminate() } catch { /* ignore */ }
      }
      if (blobUrl !== null) {
        try { urlApi.revokeObjectURL(blobUrl) } catch { /* ignore */ }
      }
    }
  }
  const timer = setInterval(onPulse, Math.min(intervalMs, FALLBACK_TICK_MS))
  return () => { clearInterval(timer) }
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
 * Prefers `MediaStreamTrackProcessor` + `createImageBitmap` + an inline Web Worker
 * heartbeat so capture and Web Serial output keep running at full rate even when
 * the browser tab is backgrounded (`document.hidden === true`), while falling back
 * cleanly to `<video>` + visibility-aware polling when MSTP is unavailable.
 */
export function createBrowserCapture (options: BrowserCaptureOptions): BrowserCapture {
  const clock = (): number => performance.now()
  const pipeline = createBrowserCapturePipeline(options.config, clock)
  if (options.brightness !== undefined) pipeline.setBrightness(options.brightness)
  if (options.enabled !== undefined) pipeline.setEnabled(options.enabled)
  if (options.solidLinear !== undefined) pipeline.setSolidLinear(options.solidLinear)

  const outputs = createArrivalMeter({ windowMs: 2000, gapMs: 50 })

  let running = false
  let generation = 0
  let stream: MediaStream | null = null
  let video: VideoWithRvfc | null = null
  let ctx: CanvasContext2DLike | null = null
  let reader: ReadableStreamDefaultReader<CaptureVideoFrame> | null = null
  let processing: Promise<void> | null = null
  let rvfcId: number | null = null
  let pumpTimer: ReturnType<typeof setInterval> | null = null
  let stopTickPulse: (() => void) | null = null
  let removeVisibilityListener: (() => void) | null = null
  let lastUiEmitAt = -Infinity
  let forceUiEmit = true

  const clearResources = (): void => {
    if (removeVisibilityListener !== null) {
      removeVisibilityListener()
      removeVisibilityListener = null
    }
    if (stopTickPulse !== null) {
      stopTickPulse()
      stopTickPulse = null
    }
    if (pumpTimer !== null) {
      clearInterval(pumpTimer)
      pumpTimer = null
    }
    if (reader !== null) {
      const r = reader
      reader = null
      try { void r.cancel().catch(() => { /* ignore */ }) } catch { /* ignore */ }
      try { r.releaseLock() } catch { /* ignore */ }
    }
    processing = null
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
        wireFrame: emitted.wireFrame
      })
    }
  }

  const processCapturedVideoFrame = async (frame: CaptureVideoFrame, arrivedAt: number, gen: number): Promise<void> => {
    let bitmap: ImageBitmap | null = null
    try {
      const createBitmap = (globalThis as { createImageBitmap?: typeof createImageBitmap }).createImageBitmap
      if (typeof createBitmap !== 'function') {
        throw new Error('createImageBitmap unavailable')
      }
      bitmap = await createBitmap(frame as unknown as ImageBitmapSource, {
        resizeWidth: CAPTURE_GRID_W,
        resizeHeight: CAPTURE_GRID_H,
        resizeQuality: 'high'
      })
      try { frame.close() } catch { /* ignore */ }
      if (gen !== generation || !running || ctx === null) return
      ctx.drawImage(bitmap as unknown as CanvasImageSource, 0, 0, CAPTURE_GRID_W, CAPTURE_GRID_H)
      try { bitmap.close() } catch { /* ignore */ }
      bitmap = null
      const image = ctx.getImageData(0, 0, CAPTURE_GRID_W, CAPTURE_GRID_H)
      pipeline.processRgba(image.data, arrivedAt)
      emitTick(clock())
    } finally {
      if (bitmap !== null) {
        try { bitmap.close() } catch { /* ignore */ }
      }
      try { frame.close() } catch { /* ignore */ }
    }
  }

  const pumpTrackProcessor = async (
    ProcessorCtor: TrackProcessorCtor,
    track: MediaStreamTrack,
    gen: number
  ): Promise<void> => {
    let r: ReadableStreamDefaultReader<CaptureVideoFrame> | null = null
    try {
      const processor = new ProcessorCtor({ track, maxBufferSize: 1 })
      r = processor.readable.getReader()
      reader = r
      for (;;) {
        const { value: frame, done } = await r.read()
        if (done || frame === undefined) break
        if (gen !== generation || !running) {
          try { frame.close() } catch { /* ignore */ }
          break
        }
        if (processing !== null) {
          try { frame.close() } catch { /* ignore */ }
          continue
        }
        const arrivedAt = clock()
        processing = processCapturedVideoFrame(frame, arrivedAt, gen)
          .catch((error: unknown) => {
            if (gen === generation && running) {
              const msg = error instanceof Error ? error.message : String(error)
              stopInternal(true)
              options.onError?.(msg)
            }
          })
          .finally(() => { processing = null })
      }
    } catch (error) {
      if (gen === generation && running) {
        const msg = error instanceof Error ? error.message : String(error)
        stopInternal(true)
        options.onError?.(msg)
      }
    } finally {
      if (r !== null) {
        if (reader === r) reader = null
        try { r.releaseLock() } catch { /* ignore */ }
      }
    }
  }

  const captureVideoFrame = (now: number): void => {
    if (!running || video === null || ctx === null || video.readyState < 2) return
    try {
      ctx.drawImage(video, 0, 0, CAPTURE_GRID_W, CAPTURE_GRID_H)
      const image = ctx.getImageData(0, 0, CAPTURE_GRID_W, CAPTURE_GRID_H)
      pipeline.processRgba(image.data, now)
      emitTick(now)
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
    clearResources()
    outputs.reset()
    lastUiEmitAt = -Infinity
    forceUiEmit = true
    if (emitBlackout && wasRunning) {
      const wireFrame = pipeline.blackoutFrame()
      const previewHex = '000000'.repeat(pipeline.leds)
      options.onWireFrame?.(wireFrame)
      options.onFrame?.({ previewHex, fps: 0, wireFrame })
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
          video: { frameRate: { ideal: 60 } },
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

      const context = createSurfaceContext()
      if (context === null) {
        for (const t of acquired.getTracks()) t.stop()
        return { ok: false, error: '2D canvas bağlamı oluşturulamadı.' }
      }

      stream = acquired
      ctx = context
      outputs.reset()
      lastUiEmitAt = -Infinity
      forceUiEmit = true
      running = true

      track.addEventListener('ended', () => {
        if (gen !== generation || !running) return
        stopInternal(true)
        options.onEnded?.()
      }, { once: true })

      const ProcessorCtor = getTrackProcessorCtor()
      const canUseTrackProcessor =
        ProcessorCtor !== null &&
        typeof (globalThis as { createImageBitmap?: unknown }).createImageBitmap === 'function'

      if (canUseTrackProcessor) {
        stopTickPulse = startPulseTimer(WORKER_TICK_MS, () => {
          if (gen !== generation || !running) return
          emitTick(clock())
        })
        const doc = (globalThis as { document?: Document }).document
        if (doc !== undefined && typeof doc.addEventListener === 'function') {
          const onVis = () => {
            if (gen === generation && running && !isDocumentHidden()) {
              forceUiEmit = true
              emitTick(clock())
            }
          }
          doc.addEventListener('visibilitychange', onVis)
          removeVisibilityListener = () => { doc.removeEventListener('visibilitychange', onVis) }
        }
        void pumpTrackProcessor(ProcessorCtor, track, gen)
        return { ok: true }
      }

      const videoEl = document.createElement('video') as VideoWithRvfc
      videoEl.muted = true
      videoEl.playsInline = true
      videoEl.autoplay = true
      videoEl.srcObject = acquired
      video = videoEl

      try {
        await videoEl.play()
      } catch {
        // play() may resolve or reject depending on autoplay policy even for muted streams;
        // if the stream is still active, frames arrive once metadata is ready.
      }

      if (gen !== generation || !running) {
        return { ok: false, cancelled: true }
      }

      const stopRvfc = () => {
        if (rvfcId !== null && typeof videoEl.cancelVideoFrameCallback === 'function') {
          try { videoEl.cancelVideoFrameCallback(rvfcId) } catch { /* ignore */ }
        }
        rvfcId = null
      }

      const startRvfc = () => {
        if (gen !== generation || !running || typeof videoEl.requestVideoFrameCallback !== 'function') return
        if (rvfcId !== null) return
        const onFrameCb = () => {
          rvfcId = null
          if (gen !== generation || !running || isDocumentHidden()) return
          captureVideoFrame(clock())
          if (gen === generation && running && !isDocumentHidden() && videoEl.requestVideoFrameCallback !== undefined) {
            rvfcId = videoEl.requestVideoFrameCallback(onFrameCb)
          }
        }
        rvfcId = videoEl.requestVideoFrameCallback(onFrameCb)
      }

      if (typeof videoEl.requestVideoFrameCallback === 'function' && !isDocumentHidden()) {
        startRvfc()
      } else {
        pumpTimer = setInterval(() => {
          if (gen !== generation || !running) return
          captureVideoFrame(clock())
        }, FALLBACK_CAPTURE_MS)
      }

      const doc = (globalThis as { document?: Document }).document
      if (doc !== undefined && typeof doc.addEventListener === 'function') {
        const onVis = () => {
          if (gen !== generation || !running) return
          if (isDocumentHidden()) {
            stopRvfc()
            if (pumpTimer === null) {
              pumpTimer = setInterval(() => {
                if (gen !== generation || !running) return
                captureVideoFrame(clock())
              }, FALLBACK_CAPTURE_MS)
            }
          } else {
            forceUiEmit = true
            if (typeof videoEl.requestVideoFrameCallback === 'function') {
              if (pumpTimer !== null) {
                clearInterval(pumpTimer)
                pumpTimer = null
              }
              startRvfc()
            }
            emitTick(clock())
          }
        }
        doc.addEventListener('visibilitychange', onVis)
        removeVisibilityListener = () => { doc.removeEventListener('visibilitychange', onVis) }
      }

      // Keep smoother transitions advancing even when screen content is static.
      stopTickPulse = startPulseTimer(WORKER_TICK_MS, () => {
        if (gen !== generation || !running) return
        if (isDocumentHidden() && typeof videoEl.requestVideoFrameCallback === 'function') {
          captureVideoFrame(clock())
        } else {
          emitTick(clock())
        }
      })

      return { ok: true }
    },

    stop (): void {
      stopInternal(true)
    },

    isRunning (): boolean {
      return running
    },

    setConfig (config: EngineConfig): void {
      pipeline.setConfig(config)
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
