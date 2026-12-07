import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'

import {
  CAPTURE_GRID_H,
  CAPTURE_GRID_W,
  createBrowserCapture,
  createBrowserCapturePipeline,
  encodePreviewHex,
  isDisplayCaptureSupported
} from '#lib/browser-capture'
import { DEFAULT_ENGINE_CONFIG, type EngineConfig } from '#lib/engine/config'
import { FrameParser, frameSize } from '#lib/engine/protocol'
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
})
