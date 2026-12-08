import { resolveLayout, type EngineConfig } from '#lib/engine/config'
import { createColorOrder } from '#lib/engine/order'
import { HEADER_SIZE, encodeAfx, frameSize } from '#lib/engine/protocol'
import { REFERENCE_STRIP_SHOW_MS, createSerialWriter, type SerialWriter, type SerialWriterStats } from '#lib/engine/serial'
import type { LedColors, LedRect } from '#lib/engine/types'
import { allocLedColors } from '#lib/engine/types'
import { encodeLinear16 } from '#lib/light'

/** Never 1200: Arduino-class 1200-baud touch resets boards into bootloader. */
export const SERIAL_BAUD_RATE = 921600

const KNOWN_VENDORS: Record<number, string> = {
  0x2341: 'Arduino',
  0x2a03: 'Arduino',
  0x303a: 'Espressif',
  0x1a86: 'CH340',
  0x10c4: 'CP210x',
  0x0403: 'FTDI',
  0x2e8a: 'RP2040'
}

export interface DirectSerialSnapshot {
  supported: boolean
  connected: boolean
  connecting: boolean
  portLabel: string | null
  pairedLabels: string[]
  error: string | null
}

function getNavigatorSerial (): Serial | null {
  const nav = (globalThis as { navigator?: { serial?: Serial } }).navigator
  const serial = nav?.serial
  return serial !== undefined && typeof serial.requestPort === 'function' ? serial : null
}

export function isWebSerialSupported (): boolean {
  return getNavigatorSerial() !== null
}

export function formatPortLabel (info: SerialPortInfo): string {
  const vidNum = info.usbVendorId
  const pidNum = info.usbProductId
  if (vidNum === undefined && pidNum === undefined) return 'Seri Cihaz'
  const vid = (vidNum ?? 0).toString(16).padStart(4, '0')
  const pid = (pidNum ?? 0).toString(16).padStart(4, '0')
  const vendor = vidNum !== undefined ? KNOWN_VENDORS[vidNum] : undefined
  return vendor !== undefined ? `${vendor} (${vid}:${pid})` : `USB (${vid}:${pid})`
}

function describeSerialError (error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  if (/already open|in use|failed to open serial port|access denied|busy/i.test(raw)) {
    return 'Seri port açılamadı. Arduino IDE Serial Monitor veya başka bir program portu kullanıyor olabilir.'
  }
  if (/no port selected|must be handling a user gesture/i.test(raw)) {
    return 'Port seçilmedi.'
  }
  return raw
}

function encodeResolvedColors (
  config: EngineConfig,
  rects: readonly LedRect[],
  colors: LedColors
): Uint8Array {
  const leds = rects.length
  const order = createColorOrder(leds, {
    order: config.colorOrder.order,
    ...(config.colorOrder.overrides === undefined ? {} : { overrides: config.colorOrder.overrides })
  })
  order.apply(colors)
  const wire = new Uint8Array(frameSize('Afx', leds))
  const payload = wire.subarray(HEADER_SIZE, HEADER_SIZE + leds * 6)
  encodeLinear16(colors, payload)
  encodeAfx(payload, wire)
  return wire
}

function clampLinear01 (v: number): number {
  return Number.isFinite(v) ? (v < 0 ? 0 : v > 1 ? 1 : v) : 0
}

/**
 * Encodes one per-LED linear RGB `[0..1]` buffer into an `Afx` wire packet for
 * the configured strip geometry, channel order, and blacklist.
 */
export function buildLedColorsAfxFrame (
  config: EngineConfig,
  sourceColors: LedColors
): Uint8Array {
  const rects = resolveLayout(config)
  const leds = rects.length
  const colors = allocLedColors(leds)
  for (let i = 0; i < leds; i++) {
    const rect = rects[i]
    if (rect === undefined || rect.xMax <= rect.xMin || rect.yMax <= rect.yMin) continue
    const off = i * 3
    if (off + 2 < sourceColors.length) {
      colors[off] = clampLinear01(sourceColors[off]!)
      colors[off + 1] = clampLinear01(sourceColors[off + 1]!)
      colors[off + 2] = clampLinear01(sourceColors[off + 2]!)
    }
  }
  return encodeResolvedColors(config, rects, colors)
}

/**
 * Encodes one solid linear RGB `[0..1]` frame into an `Afx` wire packet for
 * the configured strip geometry, channel order, and blacklist.
 */
export function buildSolidAfxFrame (
  config: EngineConfig,
  linear: readonly [number, number, number]
): Uint8Array {
  const rects = resolveLayout(config)
  const leds = rects.length
  const colors = allocLedColors(leds)
  const r = clampLinear01(linear[0])
  const g = clampLinear01(linear[1])
  const b = clampLinear01(linear[2])
  for (let i = 0; i < leds; i++) {
    const rect = rects[i]
    if (rect === undefined || rect.xMax <= rect.xMin || rect.yMax <= rect.yMin) continue
    const off = i * 3
    colors[off] = r
    colors[off + 1] = g
    colors[off + 2] = b
  }
  return encodeResolvedColors(config, rects, colors)
}

export interface DirectSerialLink {
  snapshot (): DirectSerialSnapshot
  writerStats (): SerialWriterStats | null
  subscribe (listener: (snap: DirectSerialSnapshot) => void): () => void
  refreshPaired (): Promise<void>
  connect (requestNew?: boolean): Promise<boolean>
  disconnect (): Promise<void>
  sendFrame (bytes: Uint8Array): boolean
  sendUrgentFrame (bytes: Uint8Array): Promise<boolean>
}

export function createDirectSerialLink (): DirectSerialLink {
  const listeners = new Set<(snap: DirectSerialSnapshot) => void>()
  let port: SerialPort | null = null
  let portWriter: WritableStreamDefaultWriter<Uint8Array> | null = null
  let writer: SerialWriter | null = null
  let pairedPorts: SerialPort[] = []
  // Which openPort call owns the "connecting" flag. A disconnect bumps
  // `generation` without starting a new connect, so the flag is cleared by the
  // attempt that set it, not only by the current generation (#60).
  let connectingGen: number | null = null
  let portLabel: string | null = null
  let error: string | null = null
  let generation = 0

  const snapshot = (): DirectSerialSnapshot => ({
    supported: isWebSerialSupported(),
    connected: port !== null && portWriter !== null,
    connecting: connectingGen !== null,
    portLabel,
    pairedLabels: pairedPorts.map((p) => formatPortLabel(p.getInfo())),
    error
  })

  const emit = () => {
    const snap = snapshot()
    for (const fn of listeners) fn(snap)
  }

  const closeCurrent = async (): Promise<void> => {
    generation++
    const w = portWriter
    const p = port
    portWriter = null
    port = null
    writer = null
    portLabel = null
    try { await w?.close() } catch { /* ignore */ }
    try { w?.releaseLock() } catch { /* ignore */ }
    try { await p?.close() } catch { /* ignore */ }
  }

  const refreshPaired = async (): Promise<void> => {
    const serial = getNavigatorSerial()
    if (serial === null) return
    try {
      pairedPorts = await serial.getPorts()
      emit()
    } catch {
      // ignore read errors
    }
  }

  const openPort = async (target: SerialPort): Promise<boolean> => {
    const gen = ++generation
    connectingGen = gen
    error = null
    emit()
    const stale = (): boolean => gen !== generation
    try {
      await target.open({ baudRate: SERIAL_BAUD_RATE })
      if (stale()) {
        try { await target.close() } catch { /* ignore */ }
        return false
      }
      try { await target.setSignals({ dataTerminalReady: true }) } catch { /* optional */ }
      // disconnect() may have run while DTR was being raised.
      if (stale()) {
        try { await target.close() } catch { /* ignore */ }
        return false
      }
      const w = target.writable?.getWriter()
      if (w === undefined) {
        try { await target.close() } catch { /* ignore */ }
        throw new Error('Port yazılabilir akış sağlamıyor.')
      }
      port = target
      portWriter = w
      portLabel = formatPortLabel(target.getInfo())
      writer = createSerialWriter(
        { write: (bytes) => w.write(bytes) },
        {
          baudRate: SERIAL_BAUD_RATE,
          minIntervalMs: REFERENCE_STRIP_SHOW_MS,
          onError: (err) => {
            if (gen !== generation) return
            error = describeSerialError(err)
            void closeCurrent().then(emit)
          }
        }
      )
      target.addEventListener('disconnect', () => {
        if (gen !== generation) return
        error = 'USB bağlantısı kesildi.'
        void closeCurrent().then(() => refreshPaired()).then(emit)
      }, { once: true })
      await refreshPaired()
      return true
    } catch (err) {
      if (gen === generation) {
        error = describeSerialError(err)
      }
      return false
    } finally {
      if (connectingGen === gen) {
        connectingGen = null
        emit()
      }
    }
  }

  const connect = async (requestNew = true): Promise<boolean> => {
    const serial = getNavigatorSerial()
    if (serial === null) {
      error = 'Bu tarayıcı Web Serial API desteklemiyor (Chrome veya Edge kullanın).'
      emit()
      return false
    }
    try {
      let target: SerialPort | undefined
      if (requestNew) {
        target = await serial.requestPort()
      } else {
        const list = await serial.getPorts()
        pairedPorts = list
        target = list[0]
      }
      if (target === undefined) {
        emit()
        return false
      }
      await closeCurrent()
      return await openPort(target)
    } catch (err) {
      const msg = describeSerialError(err)
      if (msg !== 'Port seçilmedi.') {
        error = msg
      }
      emit()
      return false
    }
  }

  const disconnect = async (): Promise<void> => {
    error = null
    await closeCurrent()
    emit()
  }

  const sendFrame = (bytes: Uint8Array): boolean => {
    if (writer === null) return false
    return writer.send(bytes)
  }

  const sendUrgentFrame = (bytes: Uint8Array): Promise<boolean> => {
    if (writer === null) return Promise.resolve(false)
    return writer.sendUrgent(bytes)
  }

  const subscribe = (listener: (snap: DirectSerialSnapshot) => void): () => void => {
    listeners.add(listener)
    listener(snapshot())
    return () => {
      listeners.delete(listener)
    }
  }

  return {
    snapshot,
    writerStats: () => writer?.stats() ?? null,
    subscribe,
    refreshPaired,
    connect,
    disconnect,
    sendFrame,
    sendUrgentFrame
  }
}
