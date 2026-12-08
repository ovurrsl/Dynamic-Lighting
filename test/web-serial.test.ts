import { describe, it, afterEach } from 'node:test'
import assert from 'node:assert/strict'

import { DEFAULT_ENGINE_CONFIG } from '#lib/engine/config'
import { FrameParser } from '#lib/engine/protocol'
import { buildSolidAfxFrame, createDirectSerialLink, formatPortLabel, isWebSerialSupported } from '#lib/web-serial'

describe('web-serial helper', () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')

  afterEach(() => {
    if (originalNavigator) {
      Object.defineProperty(globalThis, 'navigator', originalNavigator)
    } else {
      Reflect.deleteProperty(globalThis, 'navigator')
    }
  })

  it('recognizes known Arduino / USB-UART vendor IDs', () => {
    assert.equal(formatPortLabel({ usbVendorId: 0x2341, usbProductId: 0x0074 }), 'Arduino (2341:0074)')
    assert.equal(formatPortLabel({ usbVendorId: 0x303a, usbProductId: 0x1001 }), 'Espressif (303a:1001)')
    assert.equal(formatPortLabel({ usbVendorId: 0x1234, usbProductId: 0x00ab }), 'USB (1234:00ab)')
    assert.equal(formatPortLabel({}), 'Seri Cihaz')
  })

  it('detects Web Serial support cleanly in SSR and browser environments', () => {
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true })
    assert.equal(isWebSerialSupported(), false)

    Object.defineProperty(globalThis, 'navigator', {
      value: { serial: { requestPort: async () => ({}) } },
      configurable: true
    })
    assert.equal(isWebSerialSupported(), true)
  })

  it('builds valid Afx solid frames respecting layout, channel order, and blacklist', () => {
    const config = {
      ...DEFAULT_ENGINE_CONFIG,
      blacklist: [{ start: 1, length: 2 }],
      colorOrder: { order: 'grb' as const }
    }
    const frame = buildSolidAfxFrame(config, [1, 0.25, 0])
    const parser = new FrameParser({ maxLeds: 108 })
    const frames = parser.push(frame)
    assert.equal(frames.length, 1)
    assert.equal(parser.stats.badChecksum, 0)
    const parsed = frames[0]
    assert.ok(parsed !== undefined)
    assert.equal(parsed.kind, 'Afx')
    assert.equal(parsed.count, 108)
    const view = new DataView(parsed.payload.buffer, parsed.payload.byteOffset, parsed.payload.byteLength)
    // LED 0 is wire-ordered GRB: [G, R, B]
    assert.equal(view.getUint16(0, false), Math.round(0.25 * 65535))
    assert.equal(view.getUint16(2, false), 65535)
    assert.equal(view.getUint16(4, false), 0)
    // Blacklisted LEDs 1 and 2 must be zero
    for (let offset = 6; offset < 18; offset += 2) {
      assert.equal(view.getUint16(offset, false), 0)
    }
  })

  it('connects to a mocked SerialPort, asserts DTR, and writes Afx frames', async () => {
    const written: Uint8Array[] = []
    let openedBaud = 0
    let dtrSet = false
    const mockPort = {
      getInfo: () => ({ usbVendorId: 0x2341, usbProductId: 0x0074 }),
      open: async (opts: { baudRate: number }) => { openedBaud = opts.baudRate },
      setSignals: async (signals: { dataTerminalReady?: boolean }) => {
        if (signals.dataTerminalReady) dtrSet = true
      },
      close: async () => {},
      addEventListener: () => {},
      writable: {
        getWriter: () => ({
          write: async (bytes: Uint8Array) => { written.push(bytes) },
          close: async () => {},
          releaseLock: () => {}
        })
      }
    }

    Object.defineProperty(globalThis, 'navigator', {
      value: {
        serial: {
          getPorts: async () => [mockPort],
          requestPort: async () => mockPort
        }
      },
      configurable: true
    })

    const link = createDirectSerialLink()
    const ok = await link.connect(true)
    assert.equal(ok, true)
    assert.equal(openedBaud, 921600)
    assert.equal(dtrSet, true)
    assert.equal(link.snapshot().connected, true)
    assert.equal(link.snapshot().portLabel, 'Arduino (2341:0074)')

    const frame = buildSolidAfxFrame(DEFAULT_ENGINE_CONFIG, [0, 1, 0])
    assert.equal(link.sendFrame(frame), true)
    await new Promise((r) => setTimeout(r, 10))
    assert.equal(written.length, 1)
    assert.equal(written[0]?.length, frame.length)

    await link.disconnect()
    assert.equal(link.snapshot().connected, false)
  })

  it('sendUrgentFrame bypasses wire-time pacing and returns false when disconnected', async () => {
    const written: Uint8Array[] = []
    const mockPort = {
      getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
      open: async () => {},
      setSignals: async () => {},
      close: async () => {},
      addEventListener: () => {},
      writable: {
        getWriter: () => ({
          write: async (bytes: Uint8Array) => { written.push(bytes.slice()) },
          close: async () => {},
          releaseLock: () => {}
        })
      }
    }

    Object.defineProperty(globalThis, 'navigator', {
      value: {
        serial: {
          getPorts: async () => [mockPort],
          requestPort: async () => mockPort
        }
      },
      configurable: true
    })

    const link = createDirectSerialLink()
    const blackout = buildSolidAfxFrame(DEFAULT_ENGINE_CONFIG, [0, 0, 0])
    assert.equal(await link.sendUrgentFrame(blackout), false)

    assert.equal(await link.connect(true), true)
    const green = buildSolidAfxFrame(DEFAULT_ENGINE_CONFIG, [0, 1, 0])
    assert.equal(link.sendFrame(green), true)
    // Immediate second normal sendFrame is dropped by the wire-time pacer (~7.1 ms for 108 LEDs).
    assert.equal(link.sendFrame(green), false)
    // sendUrgentFrame bypasses pacing and writes immediately after the in-flight frame.
    assert.equal(await link.sendUrgentFrame(blackout), true)
    assert.equal(written.length, 2)
    assert.deepEqual(written[1], blackout)

    await link.disconnect()
    assert.equal(await link.sendUrgentFrame(blackout), false)
  })

  it('disconnect while a connect is still raising DTR closes the port and clears connecting (#60)', async () => {
    let closes = 0
    let releaseSignals: () => void = () => {}
    const mockPort = {
      getInfo: () => ({ usbVendorId: 0x2341, usbProductId: 0x0074 }),
      open: async () => {},
      setSignals: () => new Promise<void>((resolve) => { releaseSignals = resolve }),
      close: async () => { closes++ },
      addEventListener: () => {},
      writable: {
        getWriter: () => ({
          write: async () => {},
          close: async () => {},
          releaseLock: () => {}
        })
      }
    }
    Object.defineProperty(globalThis, 'navigator', {
      value: { serial: { getPorts: async () => [mockPort], requestPort: async () => mockPort } },
      configurable: true
    })

    const link = createDirectSerialLink()
    const pending = link.connect(true)
    await new Promise((r) => setTimeout(r, 0))
    assert.equal(link.snapshot().connecting, true)
    await link.disconnect()
    releaseSignals()
    assert.equal(await pending, false)
    const snap = link.snapshot()
    assert.equal(snap.connected, false)
    assert.equal(snap.connecting, false)
    assert.equal(closes, 1)
    assert.equal(link.sendFrame(buildSolidAfxFrame(DEFAULT_ENGINE_CONFIG, [1, 0, 0])), false)
  })
})
