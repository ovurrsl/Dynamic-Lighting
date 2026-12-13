import { createAdjustment, type Adjustment } from '#lib/engine/adjust'
import { createBorderDetector, type BorderDetector } from '#lib/engine/border'
import { DEFAULT_ENGINE_CONFIG, parseEngineConfig, resolveLayout, type BorderConfig, type EngineConfig } from '#lib/engine/config'
import { allocLinearGrid, createRgbaDecoder } from '#lib/engine/decode'
import { createColorOrder, type ColorOrderStage } from '#lib/engine/order'
import { DEFAULT_STREAM_TIMEOUT_MS, PriorityMuxer, type Winner } from '#lib/engine/priority'
import { HEADER_SIZE, encodeAfx, frameSize } from '#lib/engine/protocol'
import { createSampler, type SampleMode, type Sampler } from '#lib/engine/sample'
import { REFERENCE_STRIP_SHOW_MS, createLoopbackSink, createSerialWriter, type LoopbackSink, type SerialWriter } from '#lib/engine/serial'
import { createSmoother, type Smoother } from '#lib/engine/smooth'
import { createArrivalMeter, createValueMeter } from '#lib/engine/stats'
import { NO_BORDER, allocLedColors, fillLedColors, type Border, type LedColors } from '#lib/engine/types'
import { isMessage, type EngineState, type EngineStats, type LinkMode, type Message, type SolidColorCommand } from '#lib/extension/messages'
import { encodeLinear16, encodeLinear16Snapped8, linearToSrgb } from '#lib/light'

/**
 * The engine host: the whole pipeline, in the one document Chrome never
 * renders.
 *
 *   MediaStreamTrackProcessor -> createImageBitmap (128x72, area average)
 *   -> 2D canvas -> getImageData -> sRGB decode (lib/engine/decode)
 *   -> black-border detector -> sampler -> adjustment -> smoother target
 *
 *   fixed tick -> smoother.tick -> channel order -> encodeLinear16
 *   -> Afx frame -> latest-wins serial writer -> Web Serial port, or the
 *   loopback sink
 */

const GRID_W = 128
const GRID_H = 72
const OUTPUT_HZ = 120
/** Output timer period. Chrome clamps nested timers to 4 ms; the smoother's cadence does the real pacing. */
const TICK_MS = 4
const REPORT_MS = 150
/** Never 1200: the Arduino-class "1200 baud touch" resets some boards into the bootloader. */
const BAUD_RATE = 921600
const RECONNECT_MS = 3000

const OFF_PRIORITY = 50
const SOLID_PRIORITY = 100
const CAPTURE_PRIORITY = 150

const clock = (): number => performance.now()

const decoder = createRgbaDecoder(GRID_W, GRID_H)
const grid = allocLinearGrid(GRID_W, GRID_H)
const muxer = new PriorityMuxer(clock)
let detector: BorderDetector = createBorderDetector({}, clock)

const canvas = new OffscreenCanvas(GRID_W, GRID_H)
const ctx = requireContext(canvas)

function requireContext (c: OffscreenCanvas): OffscreenCanvasRenderingContext2D {
  const context = c.getContext('2d', { willReadFrequently: true })
  if (context === null) throw new Error('offscreen: no 2D context')
  return context
}

// Counters, kept apart because the stages fail apart (lib/extension/messages.ts).
const arrivals = createArrivalMeter({ windowMs: 2000, gapMs: 50 })
const outputs = createArrivalMeter({ windowMs: 2000, gapMs: 50 })
const processTimes = createValueMeter(512)
let captured = 0
let pipelineDrops = 0
let border: Readonly<Border> = NO_BORDER

let state: EngineState = 'idle'
let lastError: string | undefined
let captureGeneration = 0
let activeStream: MediaStream | null = null
let track: MediaStreamTrack | null = null
let reader: ReadableStreamDefaultReader<VideoFrame> | null = null
let processing: Promise<void> | null = null
let tickTimer: ReturnType<typeof setInterval> | null = null
let reportTimer: ReturnType<typeof setInterval> | null = null

// ---------------------------------------------------------------------------
// The configured stages. Rebuilt together, because they all depend on the LED
// count and a half-rebuilt pipeline would write a frame of the wrong length.
// ---------------------------------------------------------------------------

interface Stages {
  config: EngineConfig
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
  target: LedColors
  previewBytes: Uint8Array
  /** One wire buffer; the payload is encoded into it in place. */
  wire: Uint8Array
  wirePayload: Uint8Array
}

function buildSmoother (config: EngineConfig, leds: number): Smoother {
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
        outputHz: OUTPUT_HZ,
        ...(settlingMs === undefined ? {} : { settlingMs }),
        ...(colorSpace === undefined ? {} : { colorSpace })
      }, clock)
    case 'decay':
      return createSmoother({
        mode: 'decay',
        count: leds,
        outputHz: OUTPUT_HZ,
        ...(settlingMs === undefined ? {} : { settlingMs }),
        ...(decay === undefined ? {} : { decay }),
        ...(colorSpace === undefined ? {} : { colorSpace })
      }, clock)
    case 'asymmetric':
      return createSmoother({
        mode: 'asymmetric',
        count: leds,
        outputHz: OUTPUT_HZ,
        ...(colorSpace === undefined ? {} : { colorSpace })
      }, clock)
  }
}

function buildBorderDetector (borderConfig: BorderConfig | undefined): BorderDetector {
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

function build (config: EngineConfig): Stages {
  const layout = resolveLayout(config)
  const leds = layout.length
  const wire = new Uint8Array(frameSize('Afx', leds))
  return {
    config,
    leds,
    sampleMode: config.sampleMode ?? 'mean',
    sampler: createSampler({
      layout,
      width: GRID_W,
      height: GRID_H,
      ...(config.crop === undefined ? {} : { crop: config.crop })
    }),
    adjustment: createAdjustment([{ leds: '*', ...(config.adjustment ?? {}) }], leds),
    order: createColorOrder(leds, {
      order: config.colorOrder.order,
      ...(config.colorOrder.overrides === undefined ? {} : { overrides: config.colorOrder.overrides })
    }),
    smoother: buildSmoother(config, leds),
    dither16: config.smoothing?.dither !== false,
    captureColors: allocLedColors(leds),
    solidColors: allocLedColors(leds),
    offColors: allocLedColors(leds),
    target: allocLedColors(leds),
    previewBytes: new Uint8Array(leds * 3),
    wire,
    wirePayload: wire.subarray(HEADER_SIZE, HEADER_SIZE + leds * 6)
  }
}

let stages = build(DEFAULT_ENGINE_CONFIG)
let configApplied = false
let captureBrightness = 1
let activeSolidLinear: [number, number, number] | null = null
let captureSeq = 0
let solidSeq = 0
let offSeq = 0
let appliedKey: string | null = null
let appliedSeq = -1

/**
 * Swaps in a new configuration. The border the detector found is kept - it is
 * a fact about the content, not about the strip - but the sampler is told
 * again, because its index map is built per border.
 */
function applyConfig (value: unknown): void {
  const config = parseEngineConfig(value)
  const next = build(config)
  let nextDetector = detector
  let nextBorder = border
  if (borderOptionsChanged(stages.config.border, config.border)) {
    nextDetector = buildBorderDetector(config.border)
    nextBorder = NO_BORDER
  } else {
    nextDetector.setEnabled(config.border?.enabled ?? true)
    if (config.border?.enabled === false) {
      nextBorder = NO_BORDER
    } else if (stages.config.border?.enabled === false) {
      nextBorder = nextDetector.current()
    }
  }
  next.sampler.setBorder(nextBorder)
  if (activeSolidLinear !== null && muxer.has(SOLID_PRIORITY)) {
    fillLedColors(next.solidColors, activeSolidLinear[0], activeSolidLinear[1], activeSolidLinear[2])
    muxer.setInput(SOLID_PRIORITY, { kind: 'colors', colors: next.solidColors })
    solidSeq++
  }
  if (muxer.has(OFF_PRIORITY)) {
    muxer.setInput(OFF_PRIORITY, { kind: 'colors', colors: next.offColors })
    offSeq++
  }
  if (muxer.has(CAPTURE_PRIORITY)) {
    if (captured > 0) {
      next.sampler.sample(grid, next.captureColors, next.sampleMode)
    }
    muxer.setInput(CAPTURE_PRIORITY, { kind: 'colors', colors: next.captureColors })
    captureSeq++
  }
  detector = nextDetector
  border = nextBorder
  appliedKey = null
  stages = next
  configApplied = true
  if (state === 'running') tick()
}

// ---------------------------------------------------------------------------
// The link: a paired Web Serial port when there is one, the loopback otherwise.
// ---------------------------------------------------------------------------

let linkMode: LinkMode = 'none'
let loopback: LoopbackSink = createLoopbackSink()
let writer: SerialWriter = createSerialWriter(loopback)
let port: SerialPort | null = null
let portWriter: WritableStreamDefaultWriter<Uint8Array> | null = null
let portLabel: string | undefined
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let serialGeneration = 0
let serialChain: Promise<void> = Promise.resolve()

function withSerialLock<T> (fn: () => Promise<T>): Promise<T> {
  const run = serialChain.then(fn, fn)
  serialChain = run.then(() => undefined, () => undefined)
  return run
}

function useLoopback (): void {
  loopback = createLoopbackSink()
  writer = createSerialWriter(loopback)
  linkMode = 'loopback'
  portLabel = undefined
}

async function closePortInternal (): Promise<void> {
  serialGeneration++
  const w = portWriter
  const p = port
  portWriter = null
  port = null
  // Switch writer to loopback before tearing down the old port so tick() or
  // stop() never writes into a closing stream.
  if (linkMode !== 'loopback') useLoopback()
  try { await w?.close() } catch { /* already broken */ }
  try { w?.releaseLock() } catch { /* not locked */ }
  try { await p?.close() } catch { /* already closed */ }
}

async function closePort (): Promise<void> {
  return withSerialLock(closePortInternal)
}

/**
 * Opens the first port the user paired from the setup tab. The permission belongs
 * to the extension origin, so getPorts() here sees what requestPort() granted
 * there. No port means loopback: the pipeline runs and is measured either way.
 */
async function connectSerial (): Promise<void> {
  return withSerialLock(async () => {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
    if (port !== null) return
    const gen = ++serialGeneration
    try {
      if (!('serial' in navigator)) {
        if (linkMode !== 'loopback') useLoopback()
        return
      }
      const ports = await navigator.serial.getPorts()
      if (gen !== serialGeneration) return
      const next = ports[0]
      if (next === undefined) {
        if (linkMode !== 'loopback') useLoopback()
        return
      }
      await next.open({ baudRate: BAUD_RATE })
      if (gen !== serialGeneration) {
        try { await next.close() } catch { /* ignore */ }
        return
      }
      // Assert DTR so native USB CDC boards (e.g. Arduino Nano R4 / ESP32-S3)
      // accept serial writes immediately on Windows.
      try { await next.setSignals({ dataTerminalReady: true }) } catch { /* optional */ }
      const w = next.writable?.getWriter()
      if (w === undefined) {
        try { await next.close() } catch { /* ignore */ }
        throw new Error('port has no writable stream')
      }
      port = next
      portWriter = w
      const info = next.getInfo()
      portLabel = `${(info.usbVendorId ?? 0).toString(16).padStart(4, '0')}:${(info.usbProductId ?? 0).toString(16).padStart(4, '0')}`
      linkMode = 'port'
      if (lastError?.startsWith('seri port:')) lastError = undefined
      // Pace to the UART, not to write() resolving. Loopback stays unpaced.
      writer = createSerialWriter(
        { write: (bytes) => w.write(bytes) },
        {
          baudRate: BAUD_RATE,
          minIntervalMs: REFERENCE_STRIP_SHOW_MS,
          onError: (error) => {
            if (gen !== serialGeneration) return
            void dropPort(error, gen)
          }
        }
      )
      next.addEventListener('disconnect', () => {
        if (gen !== serialGeneration) return
        void dropPort(new Error('port disconnected'), gen)
      }, { once: true })
    } catch (error) {
      if (gen !== serialGeneration) return
      lastError = `seri port: ${error instanceof Error ? error.message : String(error)}`
      if (linkMode !== 'loopback') useLoopback()
      scheduleReconnect()
    }
  })
}

async function dropPort (error: unknown, gen: number): Promise<void> {
  return withSerialLock(async () => {
    if (gen !== serialGeneration) return
    lastError = `seri port: ${error instanceof Error ? error.message : String(error)}`
    await closePortInternal()
    scheduleReconnect()
  })
}

function scheduleReconnect (): void {
  if (reconnectTimer !== null || state !== 'running') return
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    void connectSerial()
  }, RECONNECT_MS)
}

// ---------------------------------------------------------------------------
// Capture side.
// ---------------------------------------------------------------------------

function clearCaptureResources (): void {
  if (tickTimer !== null) clearInterval(tickTimer)
  if (reportTimer !== null) clearInterval(reportTimer)
  if (reconnectTimer !== null) clearTimeout(reconnectTimer)
  tickTimer = null
  reportTimer = null
  reconnectTimer = null

  const r = reader
  reader = null
  void r?.cancel().catch(() => { /* already closed */ })

  if (activeStream !== null) {
    for (const t of activeStream.getTracks()) t.stop()
    activeStream = null
  }
  track?.stop()
  track = null
}

async function flushBlackout (expectedGen: number): Promise<void> {
  if (linkMode !== 'port') return
  await writer.idle()
  if (linkMode !== 'port' || expectedGen !== captureGeneration) return
  const s = stages
  s.wirePayload.fill(0)
  encodeAfx(s.wirePayload, s.wire)
  // send() is paced (~7 ms per frame) and usually refuses this frame because
  // the previous write just finished; the blackout must not be dropped (#48).
  await writer.sendUrgent(s.wire)
}

async function start (streamId: string, config?: EngineConfig): Promise<void> {
  const gen = ++captureGeneration
  // Only a live capture needs tearing down and blacking out first. A solid
  // colour session (running, no track) goes straight to capture without a
  // black flash (#55).
  if (track !== null || activeStream !== null) {
    clearCaptureResources()
    await flushBlackout(gen)
    if (gen !== captureGeneration) return
  } else if (state === 'starting') {
    clearCaptureResources()
  }

  muxer.clear(SOLID_PRIORITY)
  muxer.clear(OFF_PRIORITY)
  muxer.clearAll()
  activeSolidLinear = null
  appliedKey = null

  if (config !== undefined) {
    applyConfig(config)
  }

  state = 'starting'
  lastError = undefined
  report()

  try {
    // The streamId from chrome.desktopCapture is consumed through getUserMedia
    // with the Chromium-specific `mandatory` constraints; this is the
    // documented offscreen pattern and the only way a document without a user
    // gesture can begin a screen capture.
    const constraints = {
      audio: false,
      video: {
        mandatory: {
          chromeMediaSource: 'desktop',
          chromeMediaSourceId: streamId,
          maxFrameRate: OUTPUT_HZ
        }
      }
    } as unknown as MediaStreamConstraints
    const stream = await navigator.mediaDevices.getUserMedia(constraints)
    if (gen !== captureGeneration || state !== 'starting') {
      for (const t of stream.getTracks()) t.stop()
      return
    }
    const video = stream.getVideoTracks()[0]
    if (video === undefined) {
      for (const t of stream.getTracks()) t.stop()
      throw new Error('no video track')
    }

    activeStream = stream
    track = video
    video.addEventListener('ended', () => {
      if (gen === captureGeneration && state === 'running') {
        void stop()
      }
    }, { once: true })

    resetCounters()
    muxer.clear(SOLID_PRIORITY)
    muxer.clear(OFF_PRIORITY)
    activeSolidLinear = null
    appliedKey = null
    state = 'running'
    tickTimer = setInterval(tick, TICK_MS)
    reportTimer = setInterval(report, REPORT_MS)
    void connectSerial()
    void pump(video, gen)
    report()
  } catch (error) {
    if (gen !== captureGeneration) return
    clearCaptureResources()
    state = 'error'
    lastError = error instanceof Error ? error.message : String(error)
    await flushBlackout(gen)
    if (gen === captureGeneration) report()
  }
}

function resetCounters (): void {
  arrivals.reset()
  outputs.reset()
  processTimes.reset()
  captured = 0
  pipelineDrops = 0
  border = NO_BORDER
  detector.reset()
  stages.smoother.reset()
  stages.previewBytes.fill(0)
  appliedKey = null
}

async function pump (video: MediaStreamTrack, gen: number): Promise<void> {
  let r: ReadableStreamDefaultReader<VideoFrame> | null = null
  try {
    // maxBufferSize 1: the stream itself holds at most one frame for us; older
    // ones are dropped by the source. Anything it does hand over that finds the
    // pipeline busy is dropped here and counted.
    const processor = new MediaStreamTrackProcessor({ track: video, maxBufferSize: 1 })
    r = processor.readable.getReader()
    reader = r
    for (;;) {
      const { value: frame, done } = await r.read()
      if (done || frame === undefined) break
      if (gen !== captureGeneration) {
        frame.close()
        break
      }
      const now = clock()
      arrivals.mark(now)
      captured++
      if (processing !== null) {
        pipelineDrops++
        frame.close()
        continue
      }
      processing = processFrame(frame, now, gen)
        .catch((error: unknown) => { lastError = error instanceof Error ? error.message : String(error) })
        .finally(() => { processing = null })
    }
  } catch (error) {
    if (gen === captureGeneration && state === 'running') {
      state = 'error'
      lastError = error instanceof Error ? error.message : String(error)
    }
  } finally {
    if (r !== null) {
      if (reader === r) reader = null
      try { r.releaseLock() } catch { /* cancelled */ }
    }
    if (gen === captureGeneration && (state === 'error' || state === 'running')) {
      await stop({ preserveError: state === 'error' })
    }
  }
}

async function processFrame (frame: VideoFrame, arrivedAt: number, gen: number): Promise<void> {
  let bitmap: ImageBitmap | null = null
  try {
    // The one downscale: an area average straight from the VideoFrame.
    bitmap = await createImageBitmap(frame, { resizeWidth: GRID_W, resizeHeight: GRID_H, resizeQuality: 'high' })
    frame.close()
    if (gen !== captureGeneration || state !== 'running') return
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    bitmap = null
    const image = ctx.getImageData(0, 0, GRID_W, GRID_H)
    decoder.decode(image.data, grid)

    const now = clock()
    // Read `stages` once: a config swap between two of these lines would mix a
    // sampler with another layout's target buffer.
    const s = stages
    border = detector.process(grid, now)
    s.sampler.setBorder(border)
    s.sampler.sample(grid, s.captureColors, s.sampleMode)
    if (!muxer.has(CAPTURE_PRIORITY)) {
      muxer.register(CAPTURE_PRIORITY, {
        component: 'capture',
        timeoutMs: DEFAULT_STREAM_TIMEOUT_MS.capture
      })
    }
    muxer.setInput(CAPTURE_PRIORITY, { kind: 'colors', colors: s.captureColors })
    captureSeq++
    processTimes.add(clock() - arrivedAt)
    // A frame is the most precise clock edge we get; take an output slot if
    // one is open rather than wait for the 4 ms timer.
    tick()
  } finally {
    bitmap?.close()
    frame.close()
  }
}

// ---------------------------------------------------------------------------
// Output side.
// ---------------------------------------------------------------------------

const HEX_BYTE = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'))

function encodePreviewHex (bytes: Uint8Array): string {
  let hex = ''
  for (let i = 0; i < bytes.length; i++) {
    hex += HEX_BYTE[bytes[i] ?? 0]!
  }
  return hex
}

function updatePreviewBytes (out: Float32Array, previewBytes: Uint8Array): void {
  const len = Math.min(out.length, previewBytes.length)
  for (let i = 0; i < len; i++) {
    const v = out[i] ?? 0
    const clamped = v < 0 ? 0 : v > 1 ? 1 : v
    const byte = Math.round(linearToSrgb(clamped) * 255)
    previewBytes[i] = byte < 0 ? 0 : byte > 255 ? 255 : byte
  }
}

function syncWinnerToSmoother (s: Stages, winner: Winner | null, now: number): void {
  const winnerKey = winner === null ? 'none' : `${winner.priority}:${winner.component}`
  const winnerSeq = winner === null
    ? 0
    : winner.priority === OFF_PRIORITY
      ? offSeq
      : winner.priority === SOLID_PRIORITY
        ? solidSeq
        : winner.priority === CAPTURE_PRIORITY
          ? captureSeq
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
    if (winner.component === 'capture' && captureBrightness < 1) {
      for (let i = 0; i < s.target.length; i++) {
        s.target[i] = (s.target[i] ?? 0) * captureBrightness
      }
    }
    s.adjustment.setBacklightEnabled(winner.component === 'capture')
    s.adjustment.apply(s.target)
  }

  s.smoother.setTarget(s.target, now)
  appliedKey = winnerKey
  appliedSeq = winnerSeq
}

function tick (): void {
  if (state !== 'running') return
  const s = stages
  const now = clock()
  const winner = muxer.tick(now)
  syncWinnerToSmoother(s, winner, now)
  const out = s.smoother.tick(now)
  if (out === null) return
  outputs.mark(now)
  updatePreviewBytes(out, s.previewBytes)
  // The channel order is the last thing before the bytes: everything above it,
  // the corner calibration included, works in real colours.
  s.order.apply(out)
  if (s.dither16) encodeLinear16(out, s.wirePayload)
  else encodeLinear16Snapped8(out, s.wirePayload)
  encodeAfx(s.wirePayload, s.wire)
  writer.send(s.wire)
}

function hasActiveCapture (): boolean {
  return track !== null || activeStream !== null || state === 'starting'
}

async function handleColorCommand (command: SolidColorCommand): Promise<Message> {
  if (command.mode === 'solid' && command.linear === undefined) {
    return {
      type: 'ambiflux/color-reply',
      ok: false,
      mode: 'solid',
      error: 'missing linear color'
    }
  }

  if (command.brightness !== undefined) {
    captureBrightness = Math.max(0, Math.min(1, command.brightness / 100))
    if (hasActiveCapture()) {
      appliedKey = null
    }
  }

  if (command.mode === 'solid') {
    const [r, g, b] = command.linear!
    const s = stages
    activeSolidLinear = [r, g, b]
    fillLedColors(s.solidColors, r, g, b)
    muxer.clear(OFF_PRIORITY)
    if (!muxer.has(SOLID_PRIORITY)) {
      muxer.register(SOLID_PRIORITY, { component: 'color' })
    }
    muxer.setInput(SOLID_PRIORITY, { kind: 'colors', colors: s.solidColors })
    solidSeq++

    if (state === 'idle' || state === 'error') {
      const gen = ++captureGeneration
      resetCounters()
      state = 'running'
      lastError = undefined
      tickTimer = setInterval(tick, TICK_MS)
      reportTimer = setInterval(report, REPORT_MS)
      await connectSerial()
      if (gen !== captureGeneration || state !== 'running') {
        return { type: 'ambiflux/color-reply', ok: false, mode: 'solid', error: 'interrupted' }
      }
    }
    tick()
    report()
    return { type: 'ambiflux/color-reply', ok: true, mode: 'solid' }
  }

  if (command.mode === 'off') {
    const s = stages
    if (!muxer.has(OFF_PRIORITY)) {
      muxer.register(OFF_PRIORITY, { component: 'color' })
    }
    muxer.setInput(OFF_PRIORITY, { kind: 'colors', colors: s.offColors })
    offSeq++

    if (hasActiveCapture()) {
      tick()
      report()
      return { type: 'ambiflux/color-reply', ok: true, mode: 'off' }
    }

    const gen = ++captureGeneration
    const now = clock()
    syncWinnerToSmoother(s, muxer.tick(now), now)
    clearCaptureResources()
    muxer.clear(OFF_PRIORITY)
    muxer.clear(SOLID_PRIORITY)
    activeSolidLinear = null
    appliedKey = null
    s.smoother.reset()
    state = 'idle'
    lastError = undefined
    await flushBlackout(gen)
    if (gen === captureGeneration) report()
    return { type: 'ambiflux/color-reply', ok: true, mode: 'off' }
  }

  // command.mode === 'capture'
  muxer.clear(OFF_PRIORITY)
  muxer.clear(SOLID_PRIORITY)
  activeSolidLinear = null
  appliedKey = null

  if (hasActiveCapture()) {
    tick()
    report()
    return { type: 'ambiflux/color-reply', ok: true, mode: 'capture' }
  }

  const gen = ++captureGeneration
  clearCaptureResources()
  stages.smoother.reset()
  state = 'idle'
  lastError = undefined
  await flushBlackout(gen)
  if (gen === captureGeneration) report()
  return { type: 'ambiflux/color-reply', ok: true, mode: 'capture' }
}

async function stop (options: { preserveError?: boolean } = {}): Promise<void> {
  const preserveError = options.preserveError === true
  const gen = ++captureGeneration
  clearCaptureResources()
  muxer.clear(SOLID_PRIORITY)
  muxer.clear(OFF_PRIORITY)
  muxer.clearAll()
  activeSolidLinear = null
  appliedKey = null
  stages.smoother.reset()
  stages.previewBytes.fill(0)
  if (preserveError) {
    state = 'error'
  } else {
    state = 'idle'
    lastError = undefined
  }
  await flushBlackout(gen)
  if (gen === captureGeneration) report()
}

function report (): void {
  const a = arrivals.snapshot(clock())
  const o = outputs.snapshot(clock())
  const p = processTimes.snapshot()
  const w = writer.stats()
  const l = loopback.stats()
  const settings = track?.getSettings()
  const stats: EngineStats = {
    state,
    leds: stages.leds,
    capturedFrames: captured,
    deliveredFps: a.fps,
    interArrivalMs: { p50: a.p50, p99: a.p99, max: a.max },
    captureGaps: a.gaps,
    pipelineDrops,
    processMs: { p50: p.p50, p99: p.p99, max: p.max },
    outputFps: o.fps,
    link: {
      mode: linkMode,
      written: w.written,
      dropped: w.dropped + w.paced,
      errors: w.errors,
      accepted: l.accepted,
      rejected: l.rejected,
      ...(portLabel !== undefined ? { port: portLabel } : {})
    },
    border: { unknown: border.unknown, topBottom: border.topBottom, leftRight: border.leftRight },
    ...(settings !== undefined && settings.width !== undefined && settings.height !== undefined
      ? { source: { width: settings.width, height: settings.height, ...(settings.frameRate !== undefined ? { frameRate: settings.frameRate } : {}) } }
      : {}),
    ...(state === 'running' ? { preview: encodePreviewHex(stages.previewBytes) } : {}),
    ...(lastError !== undefined ? { error: lastError } : {})
  }
  void chrome.runtime.sendMessage({ type: 'ambiflux/stats', target: 'sw', stats } satisfies Message).catch(() => { /* worker asleep */ })
  void chrome.runtime.sendMessage({ type: 'ambiflux/state', target: 'sw', state } satisfies Message).catch(() => { /* worker asleep */ })
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!isMessage(message) || !('target' in message) || message.target !== 'offscreen') return false
  switch (message.type) {
    case 'ambiflux/start':
      void (async () => {
        try {
          await start(message.streamId, message.config)
          sendResponse({ state, ...(lastError === undefined ? {} : { error: lastError }) })
        } catch (error) {
          sendResponse({ state: 'error', error: error instanceof Error ? error.message : String(error) })
        }
      })()
      return true

    case 'ambiflux/stop':
      void (async () => {
        try {
          await stop()
          sendResponse({ state })
        } catch (error) {
          sendResponse({ state: 'error', error: error instanceof Error ? error.message : String(error) })
        }
      })()
      return true

    case 'ambiflux/serial':
      void (async () => {
        try {
          await closePort()
          await connectSerial()
          sendResponse({
            link: linkMode,
            ...(portLabel === undefined ? {} : { port: portLabel }),
            ...(lastError === undefined ? {} : { error: lastError })
          })
        } catch (error) {
          sendResponse({
            link: linkMode,
            error: error instanceof Error ? error.message : String(error)
          })
        }
      })()
      return true

    case 'ambiflux/config':
      try {
        applyConfig(message.config)
        sendResponse({ type: 'ambiflux/config-reply', config: stages.config } satisfies Message)
      } catch (error) {
        // The engine keeps the configuration it had: a bad edit must not stop
        // the strip mid-film.
        sendResponse({
          type: 'ambiflux/config-reply',
          config: stages.config,
          error: error instanceof Error ? error.message : String(error)
        } satisfies Message)
      }
      return false

    case 'ambiflux/config-get':
      sendResponse({ type: 'ambiflux/config-reply', config: stages.config } satisfies Message)
      return false

    case 'ambiflux/ping':
      sendResponse({ type: 'ambiflux/pong', version: 'offscreen', engine: state } satisfies Message)
      return false

    case 'ambiflux/color':
      void (async () => {
        try {
          sendResponse(await handleColorCommand(message.command))
        } catch (error) {
          sendResponse({
            type: 'ambiflux/color-reply',
            ok: false,
            mode: message.command.mode,
            error: error instanceof Error ? error.message : String(error)
          } satisfies Message)
        }
      })()
      return true

    default:
      return false
  }
})

/**
 * The worker holds the stored configuration, so ask for it as soon as this
 * document exists rather than waiting for the first edit. Until it answers the
 * reference rig is in force, which is also what a fresh install has. If
 * ambiflux/start or ambiflux/config already applied a config first, ignore the
 * stale boot response.
 */
void (async () => {
  try {
    const reply: unknown = await chrome.runtime.sendMessage({ type: 'ambiflux/config-get', target: 'sw' } satisfies Message)
    if (!configApplied && isMessage(reply) && reply.type === 'ambiflux/config-reply' && reply.config !== null) {
      applyConfig(reply.config)
    }
  } catch {
    // no stored config yet; the default stands
  } finally {
    report()
  }
})()
