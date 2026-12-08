import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'

import {
  CAPTURE_GRID_H,
  CAPTURE_GRID_W,
  createAmbientOutputRunner,
  createBrowserCapture,
  createBrowserCapturePipeline,
  createDisplayFrameSource,
  encodePreviewHex,
  isDisplayCaptureSupported
} from '#lib/browser-capture'
import { DEFAULT_ENGINE_CONFIG, type EngineConfig } from '#lib/engine/config'
import { PRIORITY_SLOTS } from '#lib/engine/priority'
import { FrameParser, frameSize } from '#lib/engine/protocol'
import type { CapturedFrame } from '#lib/engine/frame-source'
import { srgbToLinear } from '#lib/light'

function makeSolidRgba (r: number, g: number, b: number, a = 255): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(CAPTURE_GRID_W * CAPTURE_GRID_H * 4)
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = r
    rgba[i + 1] = g
    rgba[i + 2] = b
    rgba[i + 3] = a
  }
  return rgba
}

function makeSplitTopBottomRgba (
  top: readonly [number, number, number],
  bottom: readonly [number, number, number]
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(CAPTURE_GRID_W * CAPTURE_GRID_H * 4)
  const halfY = CAPTURE_GRID_H / 2
  for (let y = 0; y < CAPTURE_GRID_H; y++) {
    const [r, g, b] = y < halfY ? top : bottom
    for (let x = 0; x < CAPTURE_GRID_W; x++) {
      const off = (y * CAPTURE_GRID_W + x) * 4
      rgba[off] = r
      rgba[off + 1] = g
      rgba[off + 2] = b
      rgba[off + 3] = 255
    }
  }
  return rgba
}

function decodeAfxWire (wire: Uint8Array, maxLeds = 256): { count: number; view: DataView } {
  const parser = new FrameParser({ maxLeds })
  const frames = parser.push(wire)
  assert.equal(parser.stats.badChecksum, 0)
  assert.equal(parser.stats.countMismatch, 0)
  assert.equal(frames.length, 1)
  const frame = frames[0]
  assert.ok(frame !== undefined)
  assert.equal(frame.kind, 'Afx')
  return {
    count: frame.count,
    view: new DataView(frame.payload.buffer, frame.payload.byteOffset, frame.payload.byteLength)
  }
}

describe('browser-capture', () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const originalMstp = Object.getOwnPropertyDescriptor(globalThis, 'MediaStreamTrackProcessor')
  const originalCreateImageBitmap = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap')
  const originalOffscreenCanvas = Object.getOwnPropertyDescriptor(globalThis, 'OffscreenCanvas')
  const originalWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker')

  const restoreGlobal = (key: string, desc: PropertyDescriptor | undefined) => {
    if (desc !== undefined) {
      Object.defineProperty(globalThis, key, desc)
    } else {
      Reflect.deleteProperty(globalThis, key)
    }
  }

  afterEach(() => {
    restoreGlobal('navigator', originalNavigator)
    restoreGlobal('document', originalDocument)
    restoreGlobal('MediaStreamTrackProcessor', originalMstp)
    restoreGlobal('createImageBitmap', originalCreateImageBitmap)
    restoreGlobal('OffscreenCanvas', originalOffscreenCanvas)
    restoreGlobal('Worker', originalWorker)
  })

  it('detects getDisplayMedia support safely across SSR and browsers', () => {
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true })
    assert.equal(isDisplayCaptureSupported(), false)

    Object.defineProperty(globalThis, 'navigator', {
      value: { mediaDevices: {} },
      configurable: true
    })
    assert.equal(isDisplayCaptureSupported(), false)

    Object.defineProperty(globalThis, 'navigator', {
      value: { mediaDevices: { getDisplayMedia: async () => ({}) } },
      configurable: true
    })
    assert.equal(isDisplayCaptureSupported(), true)
  })

  it('encodes linear RGB Float32Array to lowercase sRGB rrggbb hex', () => {
    const midLinear = srgbToLinear(128 / 255)
    const colors = new Float32Array([
      0, 0, 0,
      1, 1, 1,
      midLinear, 0, 1,
      -0.5, 1.5, 0
    ])
    const hex = encodePreviewHex(colors)
    assert.equal(hex, '000000ffffff8000ff00ff00')
    assert.equal(hex, hex.toLowerCase())
  })

  it('decodes screen RGBA, samples per LED, encodes preview before color order, and builds valid Afx frames', () => {
    let now = 0
    const config: EngineConfig = {
      ...DEFAULT_ENGINE_CONFIG,
      blacklist: [{ start: 1, length: 2 }],
      colorOrder: { order: 'grb' }
    }
    const pipeline = createBrowserCapturePipeline(config, () => now)
    assert.equal(pipeline.leds, 108)

    pipeline.processRgba(makeSolidRgba(255, 0, 0), now)
    const tick0 = pipeline.tick(now)
    assert.ok(tick0 !== null)
    assert.equal(tick0.previewHex.length, 108 * 6)
    // Preview is always RGB (before channel permutation) and respects blacklist.
    assert.equal(tick0.previewHex.slice(0, 6), 'ff0000')
    assert.equal(tick0.previewHex.slice(6, 18), '000000000000')
    assert.equal(tick0.previewHex.slice(18, 24), 'ff0000')

    // Wire frame is GRB permuted + valid Afx framing.
    const { count, view } = decodeAfxWire(tick0.wireFrame)
    assert.equal(count, 108)
    assert.equal(view.getUint16(0, false), 0) // G
    assert.equal(view.getUint16(2, false), 65535) // R
    assert.equal(view.getUint16(4, false), 0) // B
    for (let off = 6; off < 18; off += 2) {
      assert.equal(view.getUint16(off, false), 0)
    }

    // Cadence rate-limits ticks closer than 1000/120 ms.
    now += 2
    assert.equal(pipeline.tick(now), null)
  })

  it('maps top and bottom screen regions to top and bottom LEDs', () => {
    const now = 0
    const config: EngineConfig = {
      layout: {
        kind: 'classic',
        top: 2,
        right: 0,
        bottom: 2,
        left: 0,
        depthTopBottom: 0.1,
        depthLeftRight: 0.1,
        start: 'top-left',
        clockwise: true
      },
      blacklist: [],
      colorOrder: { order: 'rgb' },
      border: { enabled: false }
    }
    const pipeline = createBrowserCapturePipeline(config, () => now)
    assert.equal(pipeline.leds, 4)

    pipeline.processRgba(makeSplitTopBottomRgba([255, 0, 0], [0, 0, 255]), now)
    const emitted = pipeline.tick(now)
    assert.ok(emitted !== null)
    // Top 2 LEDs red, bottom 2 LEDs blue.
    assert.equal(emitted.previewHex, 'ff0000ff00000000ff0000ff')
  })

  it('scales capture brightness linearly and handles power-off blackout cleanly', () => {
    let now = 0
    const config: EngineConfig = {
      layout: {
        kind: 'classic',
        top: 2,
        right: 0,
        bottom: 0,
        left: 0,
        depthTopBottom: 0.1,
        depthLeftRight: 0.1,
        start: 'top-left',
        clockwise: true
      },
      blacklist: [],
      colorOrder: { order: 'rgb' },
      smoothing: { mode: 'linear', settlingMs: 0 },
      border: { enabled: false }
    }
    const pipeline = createBrowserCapturePipeline(config, () => now)
    pipeline.setBrightness(50)
    pipeline.processRgba(makeSolidRgba(255, 255, 255), now)

    const dim = pipeline.tick(now)
    assert.ok(dim !== null)
    const decodedDim = decodeAfxWire(dim.wireFrame)
    const expectedHalf = Math.round(0.5 * 65535)
    assert.ok(Math.abs(decodedDim.view.getUint16(0, false) - expectedHalf) <= 2)

    // Power off produces immediate blackout on next output slot.
    pipeline.setEnabled(false)
    now += 20
    const off = pipeline.tick(now)
    assert.ok(off !== null)
    assert.equal(off.previewHex, '000000000000')
    const decodedOff = decodeAfxWire(off.wireFrame)
    for (let i = 0; i < 6; i++) {
      assert.equal(decodedOff.view.getUint16(i * 2, false), 0)
    }

    // Power back on restores capture output.
    pipeline.setEnabled(true)
    now += 20
    const on = pipeline.tick(now)
    assert.ok(on !== null)
    const decodedOn = decodeAfxWire(on.wireFrame)
    assert.ok(Math.abs(decodedOn.view.getUint16(0, false) - expectedHalf) <= 2)
  })

  it('supports solid color override, config updates, and blackoutFrame()', () => {
    let now = 0
    const baseLayout = {
      kind: 'classic' as const,
      top: 2,
      right: 0,
      bottom: 0,
      left: 0,
      depthTopBottom: 0.1,
      depthLeftRight: 0.1,
      start: 'top-left' as const,
      clockwise: true
    }
    const config: EngineConfig = {
      layout: baseLayout,
      blacklist: [{ start: 1, length: 1 }],
      colorOrder: { order: 'bgr' },
      smoothing: { mode: 'linear', settlingMs: 0 },
      border: { enabled: false }
    }
    const pipeline = createBrowserCapturePipeline(config, () => now)
    pipeline.processRgba(makeSolidRgba(255, 0, 0), now)
    pipeline.setSolidLinear([0, 1, 0])

    const solid = pipeline.tick(now)
    assert.ok(solid !== null)
    assert.equal(solid.previewHex, '00ff00000000')
    const decodedSolid = decodeAfxWire(solid.wireFrame)
    // BGR order: [B, G, R] -> [0, 65535, 0]
    assert.equal(decodedSolid.view.getUint16(0, false), 0)
    assert.equal(decodedSolid.view.getUint16(2, false), 65535)
    assert.equal(decodedSolid.view.getUint16(4, false), 0)
    assert.equal(decodedSolid.view.getUint16(6, false), 0)

    // Returning to capture restores screen color on next tick.
    pipeline.setSolidLinear(null)
    now += 20
    const cap = pipeline.tick(now)
    assert.ok(cap !== null)
    assert.equal(cap.previewHex, 'ff0000000000')

    // Updating config changes LED count & frame size cleanly.
    pipeline.setConfig({
      ...config,
      blacklist: [],
      layout: { ...baseLayout, top: 3 }
    })
    assert.equal(pipeline.leds, 3)
    const blackout = pipeline.blackoutFrame()
    assert.equal(blackout.length, frameSize('Afx', 3))
    const decodedBlackout = decodeAfxWire(blackout)
    assert.equal(decodedBlackout.count, 3)
    for (let i = 0; i < 9; i++) {
      assert.equal(decodedBlackout.view.getUint16(i * 2, false), 0)
    }
  })

  it('reads MediaStreamTrackProcessor frames in a worker while the tab is hidden', async () => {
    let trackStopped = false
    let workerTerminated = false
    let postedReadable = false
    const wireFrames: Uint8Array[] = []
    const uiFrames: string[] = []
    const posted: { handler: ((event: MessageEvent) => void) | null } = { handler: null }

    Object.defineProperty(globalThis, 'document', {
      value: { hidden: true },
      configurable: true
    })
    Object.defineProperty(globalThis, 'OffscreenCanvas', {
      value: class MockOffscreenCanvas {},
      configurable: true
    })
    Object.defineProperty(globalThis, 'MediaStreamTrackProcessor', {
      value: class MockTrackProcessor {
        readonly readable = {}
      },
      configurable: true
    })
    Object.defineProperty(globalThis, 'Worker', {
      value: class MockWorker {
        set onmessage (handler: ((event: MessageEvent) => void) | null) {
          posted.handler = handler
        }
        postMessage (message: { readable?: unknown }) {
          postedReadable = message.readable !== undefined
        }
        terminate () {
          workerTerminated = true
        }
      },
      configurable: true
    })

    const mockTrack = {
      stop: () => { trackStopped = true },
      addEventListener: () => {}
    }
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        mediaDevices: {
          getDisplayMedia: async () => ({
            getVideoTracks: () => [mockTrack],
            getTracks: () => [mockTrack]
          })
        }
      },
      configurable: true
    })

    const capture = createBrowserCapture({
      config: {
        layout: {
          kind: 'classic',
          top: 2,
          right: 0,
          bottom: 0,
          left: 0,
          depthTopBottom: 0.1,
          depthLeftRight: 0.1,
          start: 'top-left',
          clockwise: true
        },
        blacklist: [],
        colorOrder: { order: 'rgb' },
        smoothing: { mode: 'linear', settlingMs: 0 },
        border: { enabled: false }
      },
      onWireFrame: (wire) => { wireFrames.push(wire) },
      onFrame: (frame) => { uiFrames.push(frame.previewHex) }
    })

    const started = await capture.start()
    assert.equal(started.ok, true)
    assert.equal(postedReadable, true)
    posted.handler?.({ data: { type: 'frame', rgba: makeSolidRgba(0, 255, 0).buffer } } as MessageEvent)
    assert.ok(wireFrames.length >= 1)
    assert.equal(uiFrames.length, 0)
    const { view } = decodeAfxWire(wireFrames[wireFrames.length - 1] as Uint8Array)
    assert.equal(view.getUint16(0, false), 0)
    assert.equal(view.getUint16(2, false), 65535)
    assert.equal(view.getUint16(4, false), 0)

    capture.stop()
    assert.equal(capture.isRunning(), false)
    assert.equal(workerTerminated, true)
    assert.equal(trackStopped, true)
    assert.equal(uiFrames[uiFrames.length - 1], '000000000000')
  })

  it('paces ticks according to setTargetOutputHz and emits telemetry + stream lifecycle', async () => {
    let now = 0
    const pipeline = createBrowserCapturePipeline(DEFAULT_ENGINE_CONFIG, () => now)
    assert.equal(pipeline.targetOutputHz, 120)
    pipeline.setTargetOutputHz(30)
    assert.equal(pipeline.targetOutputHz, 30)
    pipeline.processRgba(makeSolidRgba(10, 20, 30), now)
    assert.ok(pipeline.tick(now) !== null)
    // At 30 Hz (~33.3 ms period), 16 ms later should still be paced out.
    now += 16
    assert.equal(pipeline.tick(now), null)
    now += 20
    assert.ok(pipeline.tick(now) !== null)

    const streamEvents: Array<unknown> = []
    const telemetryFrames: Array<number> = []
    const posted: { handler: ((event: MessageEvent) => void) | null } = { handler: null }
    const fakeStream = {
      getVideoTracks: () => [{ stop: () => {}, addEventListener: () => {} }],
      getTracks: () => [{ stop: () => {}, addEventListener: () => {} }]
    }
    Object.defineProperty(globalThis, 'document', { value: { hidden: false }, configurable: true })
    Object.defineProperty(globalThis, 'OffscreenCanvas', { value: class {}, configurable: true })
    Object.defineProperty(globalThis, 'MediaStreamTrackProcessor', {
      value: class { readonly readable = {} },
      configurable: true
    })
    Object.defineProperty(globalThis, 'Worker', {
      value: class {
        set onmessage (h: ((event: MessageEvent) => void) | null) { posted.handler = h }
        postMessage () {}
        terminate () {}
      },
      configurable: true
    })
    Object.defineProperty(globalThis, 'navigator', {
      value: { mediaDevices: { getDisplayMedia: async () => fakeStream } },
      configurable: true
    })

    const cap = createBrowserCapture({
      config: DEFAULT_ENGINE_CONFIG,
      onStream: (s) => { streamEvents.push(s) },
      onFrame: (f) => { if (f.telemetry !== undefined) telemetryFrames.push(f.telemetry.targetOutputHz) }
    })
    cap.setTargetOutputHz(60)
    const started = await cap.start()
    assert.equal(started.ok, true)
    assert.equal(cap.getStream(), fakeStream)
    posted.handler?.({ data: { type: 'frame', rgba: makeSolidRgba(255, 0, 0).buffer } } as MessageEvent)
    assert.ok(telemetryFrames.includes(60))
    cap.stop()
    assert.equal(cap.getStream(), null)
    assert.equal(streamEvents[0], fakeStream)
    assert.equal(streamEvents[streamEvents.length - 1], null)
  })

  it('arbitrates PriorityMuxer timeout -> background / blackout and effect/audio/solid/off priorities', () => {
    let now = 0
    const config: EngineConfig = {
      layout: {
        kind: 'classic',
        top: 2,
        right: 0,
        bottom: 0,
        left: 0,
        depthTopBottom: 0.1,
        depthLeftRight: 0.1,
        start: 'top-left',
        clockwise: true
      },
      blacklist: [],
      colorOrder: { order: 'rgb' },
      smoothing: { mode: 'linear', settlingMs: 0 },
      border: { enabled: false }
    }
    const pipeline = createBrowserCapturePipeline(config, () => now)
    pipeline.setSignalTimeoutMs(1000)
    pipeline.setBackgroundLinear([0, 0, 1])

    // Capture frame wins initially
    pipeline.processRgba(makeSolidRgba(255, 0, 0), now)
    const capTick = pipeline.tick(now)
    assert.equal(capTick?.previewHex, 'ff0000ff0000')
    assert.deepEqual(pipeline.activeSource(), { priority: PRIORITY_SLOTS.CAPTURE, component: 'capture' })

    // Before timeout, capture stays active
    now = 900
    assert.equal(pipeline.tick(now)?.previewHex, 'ff0000ff0000')

    // Past timeoutMs (1000 ms), falls back to BACKGROUND (blue)
    now = 1000
    const bgTick = pipeline.tick(now)
    assert.equal(bgTick?.previewHex, '0000ff0000ff')
    assert.deepEqual(pipeline.activeSource(), { priority: PRIORITY_SLOTS.BACKGROUND, component: 'background' })

    // Clearing background falls back to black when no source is active
    pipeline.setBackgroundLinear(null)
    now = 1020
    assert.equal(pipeline.tick(now)?.previewHex, '000000000000')
    assert.equal(pipeline.activeSource(), null)

    // Audio beats capture, Effect beats audio, Solid beats effect, Off beats solid
    pipeline.processRgba(makeSolidRgba(255, 0, 0), now)
    pipeline.pushAudioFrame(new Float32Array([0, 1, 0, 0, 1, 0]), undefined, now)
    now += 20
    assert.equal(pipeline.tick(now)?.previewHex, '00ff0000ff00')
    assert.equal(pipeline.activeSource()?.priority, PRIORITY_SLOTS.AUDIO)

    pipeline.setEffect('warm-white', { temperature: 2700, intensity: 1 })
    now += 20
    const effTick = pipeline.tick(now)
    assert.ok(effTick !== null && effTick.previewHex !== '00ff0000ff00')
    assert.equal(pipeline.activeSource()?.priority, PRIORITY_SLOTS.EFFECT)

    pipeline.setSolidLinear([1, 1, 1])
    now += 20
    assert.equal(pipeline.tick(now)?.previewHex, 'ffffffffffff')
    assert.equal(pipeline.activeSource()?.priority, PRIORITY_SLOTS.SOLID)

    pipeline.setEnabled(false)
    now += 20
    assert.equal(pipeline.tick(now)?.previewHex, '000000000000')
    assert.equal(pipeline.activeSource()?.priority, PRIORITY_SLOTS.OFF)
  })

  it('handles narrow crop + large letterbox border safely and applies per-frame scene guards + oklab smoothing', () => {
    let now = 0
    const config: EngineConfig = {
      layout: {
        kind: 'classic',
        top: 1,
        right: 0,
        bottom: 3,
        left: 0,
        depthTopBottom: 0.15,
        depthLeftRight: 0.1,
        start: 'top-left',
        clockwise: true
      },
      blacklist: [],
      colorOrder: { order: 'rgb' },
      smoothing: { mode: 'asymmetric', colorSpace: 'oklab' },
      border: { enabled: true },
      crop: { xMin: 0.45, xMax: 0.55, yMin: 0.45, yMax: 0.55 }
    }
    const pipeline = createBrowserCapturePipeline(config, () => now)
    // Letterbox frame with big top/bottom bars must never throw RangeError with narrow crop
    const letterbox = new Uint8ClampedArray(CAPTURE_GRID_W * CAPTURE_GRID_H * 4)
    for (let y = 0; y < CAPTURE_GRID_H; y++) {
      const bar = y < 20 || y >= CAPTURE_GRID_H - 20
      for (let x = 0; x < CAPTURE_GRID_W; x++) {
        const i = (y * CAPTURE_GRID_W + x) * 4
        letterbox[i] = bar ? 0 : 200
        letterbox[i + 1] = bar ? 0 : 120
        letterbox[i + 2] = bar ? 0 : 40
        letterbox[i + 3] = 255
      }
    }
    pipeline.processRgba(letterbox, now)
    assert.ok(pipeline.tick(now) !== null)

    // Scene guards: subtitle mask, smart letterbox, and per-frame flash guard
    const sceneConfig: EngineConfig = {
      ...config,
      crop: undefined,
      smoothing: { mode: 'linear', settlingMs: 0 },
      border: { enabled: true }
    }
    const scenePipe = createBrowserCapturePipeline(sceneConfig, () => now)
    scenePipe.setSceneOptions({
      subtitleMaskEnabled: true,
      smartLetterboxEnabled: true,
      flashGuardEnabled: true
    })

    // Dark frame -> sudden bright flash frame triggers flashGuard immediately on that frame
    const dark = makeSolidRgba(10, 10, 10)
    scenePipe.processRgba(dark, now)
    now += 20
    scenePipe.tick(now)

    const flash = makeSolidRgba(255, 255, 255)
    now += 16
    scenePipe.processRgba(flash, now)
    const flashOut = scenePipe.tick(now)
    assert.ok(flashOut !== null)
    // Top LED should be attenuated below pure white (ff -> <= ~b0 in sRGB for 0.4 linear gain)
    const redByte = parseInt(flashOut.previewHex.slice(0, 2), 16)
    assert.ok(redByte < 200, `expected flash-guarded sRGB byte < 200, got ${redByte}`)

    // Subtitle spike at bottom center should be attenuated compared to full brightness
    const subFrame = new Uint8ClampedArray(CAPTURE_GRID_W * CAPTURE_GRID_H * 4)
    for (let y = 0; y < CAPTURE_GRID_H; y++) {
      for (let x = 0; x < CAPTURE_GRID_W; x++) {
        const i = (y * CAPTURE_GRID_W + x) * 4
        const isSub = y >= Math.floor(CAPTURE_GRID_H * 0.8) && x >= Math.floor(CAPTURE_GRID_W * 0.35) && x <= Math.floor(CAPTURE_GRID_W * 0.65)
        subFrame[i] = isSub ? 255 : 20
        subFrame[i + 1] = isSub ? 255 : 20
        subFrame[i + 2] = isSub ? 255 : 20
        subFrame[i + 3] = 255
      }
    }
    now += 2000 // let flashGuard recover
    scenePipe.processRgba(subFrame, now)
    const subOut = scenePipe.tick(now)
    assert.ok(subOut !== null)
    // LED 2 is bottom center (order: top=1, bottom=3 -> LED 2 is bottom center)
    const bottomCenterR = parseInt(subOut.previewHex.slice(12, 14), 16)
    assert.ok(bottomCenterR < 200, `expected subtitle spike masked < 200, got ${bottomCenterR}`)
  })

  it('keeps static live desktop lit while mute stops keepalive and triggers signal-loss fallback, and supports AmbientOutputRunner + FrameSource', async () => {
    const listeners = new Map<string, Array<() => void>>()
    const mockTrack = {
      readyState: 'live',
      muted: false,
      stop: () => {},
      addEventListener: (ev: string, cb: () => void) => {
        const arr = listeners.get(ev) ?? []
        arr.push(cb)
        listeners.set(ev, arr)
      }
    }
    const fakeStream = {
      getVideoTracks: () => [mockTrack],
      getTracks: () => [mockTrack]
    }
    const posted: { handler: ((event: MessageEvent) => void) | null } = { handler: null }
    Object.defineProperty(globalThis, 'document', { value: { hidden: false }, configurable: true })
    Object.defineProperty(globalThis, 'OffscreenCanvas', { value: class {}, configurable: true })
    Object.defineProperty(globalThis, 'MediaStreamTrackProcessor', {
      value: class { readonly readable = {} },
      configurable: true
    })
    Object.defineProperty(globalThis, 'Worker', {
      value: class {
        set onmessage (h: ((event: MessageEvent) => void) | null) { posted.handler = h }
        postMessage () {}
        terminate () {}
      },
      configurable: true
    })
    Object.defineProperty(globalThis, 'navigator', {
      value: { mediaDevices: { getDisplayMedia: async () => fakeStream } },
      configurable: true
    })

    const wireFrames: Uint8Array[] = []
    const wireUrgents: Array<boolean | undefined> = []
    const cap = createBrowserCapture({
      config: DEFAULT_ENGINE_CONFIG,
      signalTimeoutMs: 120,
      backgroundLinear: [0, 0, 1],
      onWireFrame: (w, meta) => {
        wireFrames.push(w)
        wireUrgents.push(meta?.urgent)
      }
    })
    await cap.start()
    posted.handler?.({ data: { type: 'frame', rgba: makeSolidRgba(255, 0, 0).buffer } } as MessageEvent)
    // Wait 180 ms without new video frames while track is live & unmuted -> keepalive keeps CAPTURE active
    await new Promise((r) => setTimeout(r, 180))
    assert.equal(cap.activeSource()?.priority, PRIORITY_SLOTS.CAPTURE)

    // Fire mute -> keepalive stops -> PriorityMuxer times out to BACKGROUND
    mockTrack.muted = true
    for (const cb of listeners.get('mute') ?? []) cb()
    await new Promise((r) => setTimeout(r, 180))
    assert.equal(cap.activeSource()?.priority, PRIORITY_SLOTS.BACKGROUND)
    cap.stop()
    assert.equal(wireUrgents[wireUrgents.length - 1], true)

    // Capture-less AmbientOutputRunner drives effects + blackout without getDisplayMedia
    const runnerFrames: string[] = []
    const runnerUrgents: Array<boolean | undefined> = []
    const runner = createAmbientOutputRunner({
      config: DEFAULT_ENGINE_CONFIG,
      onWireFrame: (_w, meta) => { runnerUrgents.push(meta?.urgent) },
      onFrame: (f) => { runnerFrames.push(f.previewHex) }
    })
    runner.setEffect('rainbow', { speed: 1, intensity: 1 })
    runner.start()
    assert.equal(runner.isRunning(), true)
    assert.equal(runner.activeSource()?.priority, PRIORITY_SLOTS.EFFECT)
    runner.stop()
    assert.equal(runner.isRunning(), false)
    assert.equal(runnerFrames[runnerFrames.length - 1], '000000'.repeat(108))
    assert.equal(runnerUrgents[runnerUrgents.length - 1], true)

    // Display FrameSource emits CapturedFrame records
    const src = createDisplayFrameSource()
    const captured: CapturedFrame[] = []
    const unsub = src.subscribe((f) => { captured.push(f) })
    const res = await src.start()
    assert.equal(res.ok, true)
    assert.equal(src.isRunning(), true)
    posted.handler?.({ data: { type: 'frame', rgba: makeSolidRgba(0, 255, 0).buffer } } as MessageEvent)
    assert.equal(captured.length, 1)
    assert.equal(captured[0]?.width, CAPTURE_GRID_W)
    assert.equal(captured[0]?.height, CAPTURE_GRID_H)
    unsub()
    src.stop()
    assert.equal(src.isRunning(), false)
  })

  it('triggers flashGuard in processGpuColors and keeps AmbientOutputRunner.setAudioEnabled idempotent', async () => {
    let now = 0
    const config: EngineConfig = {
      layout: {
        kind: 'classic',
        top: 2,
        right: 0,
        bottom: 0,
        left: 0,
        depthTopBottom: 0.1,
        depthLeftRight: 0.1,
        start: 'top-left',
        clockwise: true
      },
      blacklist: [],
      colorOrder: { order: 'rgb' },
      smoothing: { mode: 'linear', settlingMs: 0 },
      border: { enabled: false }
    }
    const pipeline = createBrowserCapturePipeline(config, () => now)
    pipeline.setSceneOptions({ flashGuardEnabled: true })

    // Dark GPU frame -> sudden white GPU frame triggers flashGuard immediately
    pipeline.processGpuColors(new Float32Array([0.02, 0.02, 0.02, 0.02, 0.02, 0.02]), now)
    pipeline.tick(now)
    now += 16
    pipeline.processGpuColors(new Float32Array([1, 1, 1, 1, 1, 1]), now)
    const flashTick = pipeline.tick(now)
    assert.ok(flashTick !== null)
    const redByte = parseInt(flashTick.previewHex.slice(0, 2), 16)
    assert.ok(redByte < 200, `expected GPU flash-guarded sRGB byte < 200, got ${redByte}`)

    // AmbientOutputRunner.setAudioEnabled(true) twice must not restart getUserMedia / AudioContext
    const origAudioCtx = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext')
    let getUserMediaCalls = 0
    let trackStops = 0
    let ctxCloses = 0
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        mediaDevices: {
          getUserMedia: async () => {
            getUserMediaCalls++
            return { getTracks: () => [{ stop: () => { trackStops++ } }] }
          }
        }
      },
      configurable: true
    })
    Object.defineProperty(globalThis, 'AudioContext', {
      value: class MockAudioContext {
        sampleRate = 48000
        state = 'running'
        createMediaStreamSource () { return { connect: () => {}, disconnect: () => {} } }
        createAnalyser () {
          return {
            fftSize: 256,
            frequencyBinCount: 128,
            getByteFrequencyData: (arr: Uint8Array) => { arr.fill(0) },
            disconnect: () => {}
          }
        }
        async close () { ctxCloses++ }
      },
      configurable: true
    })

    try {
      const runner = createAmbientOutputRunner({ config })
      // setAudioEnabled(false) when already inactive is a clean no-op
      const noopOff = await runner.setAudioEnabled(false)
      assert.equal(noopOff.ok, true)
      assert.equal(getUserMediaCalls, 0)

      const firstOn = await runner.setAudioEnabled(true, { sensitivity: 1 })
      assert.equal(firstOn.ok, true)
      assert.equal(getUserMediaCalls, 1)

      const secondOn = await runner.setAudioEnabled(true, { sensitivity: 1.5 })
      assert.equal(secondOn.ok, true)
      assert.equal(getUserMediaCalls, 1)
      assert.equal(trackStops, 0)
      assert.equal(ctxCloses, 0)

      await runner.setAudioEnabled(false)
      assert.equal(trackStops, 1)
      assert.equal(ctxCloses, 1)

      // #58: audio-only output must follow the signal, not freeze on its first sample.
      let level = 0
      Object.defineProperty(globalThis, 'AudioContext', {
        value: class LoudnessAudioContext {
          sampleRate = 48000
          state = 'running'
          createMediaStreamSource () { return { connect: () => {}, disconnect: () => {} } }
          createAnalyser () {
            return {
              fftSize: 256,
              frequencyBinCount: 128,
              getByteFrequencyData: (arr: Uint8Array) => { arr.fill(level) },
              disconnect: () => {}
            }
          }
          async close () {}
        },
        configurable: true
      })
      const frames: string[] = []
      const audioRunner = createAmbientOutputRunner({
        config,
        onFrame: (f) => { frames.push(f.previewHex) }
      })
      audioRunner.start()
      const on = await audioRunner.setAudioEnabled(true, { sensitivity: 1 })
      assert.equal(on.ok, true)
      await new Promise((r) => setTimeout(r, 120))
      level = 255
      await new Promise((r) => setTimeout(r, 200))
      const last = frames[frames.length - 1]
      await audioRunner.setAudioEnabled(false)
      audioRunner.stop()
      assert.ok(last !== undefined && last !== '000000'.repeat(2), `audio output stayed dark: ${String(last)}`)
    } finally {
      if (origAudioCtx !== undefined) {
        Object.defineProperty(globalThis, 'AudioContext', origAudioCtx)
      } else {
        Reflect.deleteProperty(globalThis, 'AudioContext')
      }
    }
  })
})
