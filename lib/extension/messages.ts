import { parseEngineConfig, type EngineConfig } from '#lib/engine/config'

/**
 * Every message that crosses a boundary in the extension, as one discriminated
 * union. Three boundaries exist and they are not interchangeable:
 *
 *   page  -> sw         chrome.runtime.sendMessage(EXTENSION_ID, msg)  (externally_connectable)
 *   popup -> sw         chrome.runtime.sendMessage(msg)
 *   sw   <-> offscreen  chrome.runtime.sendMessage(msg) with a `target` field
 *
 * The `target` field exists because the service worker and the offscreen
 * document share one runtime message bus; without it each would answer the
 * other's traffic.
 *
 * This file lives under lib/ rather than extension/ because the panel reads
 * the same types: it is the one contract both sides compile against.
 */

export type Target = 'sw' | 'offscreen'

export type ColorControlMode = 'capture' | 'solid' | 'off'

export interface SolidColorCommand {
  mode: ColorControlMode
  /** Linear RGB [0, 1] per channel; required when `mode === 'solid'`, omitted otherwise. */
  linear?: [number, number, number]
  /** Optional overall brightness percentage (0..100). */
  brightness?: number
}

export type Message =
  | { type: 'ambiflux/ping'; target: Target }
  | { type: 'ambiflux/pong'; version: string; engine: EngineState }
  /**
   * Asks the service worker to open the desktop capture picker on behalf of
   * the popup/setup page (which would lose focus and close if it opened the
   * picker itself) and immediately start the offscreen engine.
   */
  | { type: 'ambiflux/pick-start'; target: Target }
  /**
   * Capture start. `streamId` comes from chrome.desktopCapture.chooseDesktopMedia,
   * which is single-use and expires within seconds. When relayed from the
   * service worker to the offscreen document, `config` carries the loaded
   * `EngineConfig` so capture starts on the right layout without a startup race.
   */
  | { type: 'ambiflux/start'; target: Target; streamId: string; config?: EngineConfig }
  | { type: 'ambiflux/stop'; target: Target }
  /** Asks the worker for the engine's state and its latest statistics. */
  | { type: 'ambiflux/status'; target: Target }
  | { type: 'ambiflux/status-reply'; version: string; state: EngineState; stats: EngineStats | null }
  /**
   * The setup tab paired a serial port (navigator.serial.requestPort needs a
   * gesture); the engine should look again with getPorts() and connect.
   */
  | { type: 'ambiflux/serial'; target: Target }
  /**
   * Replaces the engine's configuration - the layout, the blacklist, the
   * channel order. `config` is UNVALIDATED here on purpose: it arrives from
   * the panel or from chrome.storage, so the worker parses it with
   * parseEngineConfig and answers with the error rather than trusting it.
   */
  | { type: 'ambiflux/config'; target: Target; config: unknown }
  /** Asks for the configuration in force. */
  | { type: 'ambiflux/config-get'; target: Target }
  | { type: 'ambiflux/config-reply'; config: EngineConfig | null; error?: string }
  /** Offscreen -> worker: the latest statistics, kept for whoever asks next. */
  | { type: 'ambiflux/stats'; target: Target; stats: EngineStats }
  | { type: 'ambiflux/state'; target: Target; state: EngineState }
  /** Panel/worker -> offscreen: overrides capture output with a solid linear color or blackout. */
  | { type: 'ambiflux/color'; target: Target; command: SolidColorCommand }
  | { type: 'ambiflux/color-reply'; ok: boolean; mode: ColorControlMode; error?: string }

export type EngineState = 'idle' | 'starting' | 'running' | 'error'

/** How frames leave the engine. */
export type LinkMode = 'none' | 'loopback' | 'port'

/**
 * Separate counters, because the stages fail in different ways and a single
 * "FPS" would hide which one:
 *
 * - captureGaps: inter-arrival gaps in the frames the source delivered.
 * - pipelineDrops: frames that arrived while the previous one was still being
 *   processed (latest wins; the processing never queues).
 * - link.dropped: frames not written because a serial write was still in
 *   flight, or because the wire-time / show() pace had not elapsed (latest
 *   wins; the link never queues). The two causes stay separate on the writer
 *   (`dropped` and `paced`) and are summed here.
 * - link.rejected: frames the loopback's reference parser refused - a framing
 *   bug, so healthy is exactly 0.
 *
 * The firmware's own framesRx - framesShown comes back over the serial
 * feedback channel later.
 */
export interface EngineStats {
  state: EngineState
  /** LEDs the configured layout describes, so the panel can show what it is driving. */
  leds: number
  /** Frames the capture delivered since start. */
  capturedFrames: number
  /** Delivered capture rate over the last two seconds; count-based, never getSettings(). */
  deliveredFps: number
  /** Percentiles of the capture inter-arrival, ms; the mean would hide the stalls. */
  interArrivalMs: { p50: number; p99: number; max: number }
  captureGaps: number
  pipelineDrops: number
  /** Time from frame arrival to smoother target, ms. */
  processMs: { p50: number; p99: number; max: number }
  /** Frames the smoother emitted per second over the last two seconds. */
  outputFps: number
  link: {
    mode: LinkMode
    /** Frames whose write resolved. */
    written: number
    dropped: number
    errors: number
    /** Loopback only: frames the reference parser accepted / refused. */
    accepted: number
    rejected: number
    /** `usbVendorId:usbProductId` in hex when a port is open. */
    port?: string
  }
  /** The black-border inset currently applied, in grid pixels. */
  border: { unknown: boolean; topBottom: number; leftRight: number }
  /** Capture source size as the track reports it. */
  source?: { width: number; height: number; frameRate?: number }
  /** Live per-LED sRGB preview as lowercase hex `rrggbb` per LED (length `leds * 6`). */
  preview?: string
  error?: string
}

type Obj = Record<string, unknown>

function isPlainObject (value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isTarget (value: unknown): value is Target {
  return value === 'sw' || value === 'offscreen'
}

function isEngineState (value: unknown): value is EngineState {
  return value === 'idle' || value === 'starting' || value === 'running' || value === 'error'
}

function isLinkMode (value: unknown): value is LinkMode {
  return value === 'none' || value === 'loopback' || value === 'port'
}

function isColorControlMode (value: unknown): value is ColorControlMode {
  return value === 'capture' || value === 'solid' || value === 'off'
}

function isLinearRgbTuple (value: unknown): value is [number, number, number] {
  return Array.isArray(value) &&
    value.length === 3 &&
    value.every((channel) => isFiniteNumber(channel) && channel >= 0 && channel <= 1)
}

function isSolidColorCommand (value: unknown): value is SolidColorCommand {
  if (!isPlainObject(value)) return false
  if (!isColorControlMode(value.mode)) return false
  if (value.brightness !== undefined && (!isFiniteNumber(value.brightness) || value.brightness < 0 || value.brightness > 100)) {
    return false
  }
  if (value.mode === 'solid') return isLinearRgbTuple(value.linear)
  return value.linear === undefined
}

function isFiniteNumber (value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isNonNegativeNumber (value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0
}

function isPercentileBlock (value: unknown): boolean {
  if (!isPlainObject(value)) return false
  return isNonNegativeNumber(value.p50) &&
    isNonNegativeNumber(value.p99) &&
    isNonNegativeNumber(value.max)
}

function isValidEngineConfig (value: unknown): boolean {
  try {
    parseEngineConfig(value)
    return true
  } catch {
    return false
  }
}

export function isEngineStats (value: unknown): value is EngineStats {
  if (!isPlainObject(value)) return false
  if (!isEngineState(value.state)) return false
  if (!isNonNegativeNumber(value.leds)) return false
  if (!isNonNegativeNumber(value.capturedFrames)) return false
  if (!isNonNegativeNumber(value.deliveredFps)) return false
  if (!isPercentileBlock(value.interArrivalMs)) return false
  if (!isNonNegativeNumber(value.captureGaps)) return false
  if (!isNonNegativeNumber(value.pipelineDrops)) return false
  if (!isPercentileBlock(value.processMs)) return false
  if (!isNonNegativeNumber(value.outputFps)) return false

  if (!isPlainObject(value.link)) return false
  const link = value.link
  if (!isLinkMode(link.mode)) return false
  if (!isNonNegativeNumber(link.written) ||
      !isNonNegativeNumber(link.dropped) ||
      !isNonNegativeNumber(link.errors) ||
      !isNonNegativeNumber(link.accepted) ||
      !isNonNegativeNumber(link.rejected)) {
    return false
  }
  if (link.port !== undefined && typeof link.port !== 'string') return false

  if (!isPlainObject(value.border)) return false
  const border = value.border
  if (typeof border.unknown !== 'boolean' ||
      !isNonNegativeNumber(border.topBottom) ||
      !isNonNegativeNumber(border.leftRight)) {
    return false
  }

  if (value.source !== undefined) {
    if (!isPlainObject(value.source)) return false
    if (!isNonNegativeNumber(value.source.width) || !isNonNegativeNumber(value.source.height)) return false
    if (value.source.frameRate !== undefined && !isNonNegativeNumber(value.source.frameRate)) return false
  }

  if (value.preview !== undefined) {
    if (typeof value.preview !== 'string' ||
        value.preview.length > 24000 ||
        value.preview.length % 6 !== 0 ||
        !/^[0-9a-f]*$/i.test(value.preview)) {
      return false
    }
  }

  if (value.error !== undefined && typeof value.error !== 'string') return false
  return true
}

export function isMessage (value: unknown): value is Message {
  if (!isPlainObject(value) || typeof value.type !== 'string') return false

  switch (value.type) {
    case 'ambiflux/ping':
    case 'ambiflux/pick-start':
    case 'ambiflux/stop':
    case 'ambiflux/status':
    case 'ambiflux/serial':
    case 'ambiflux/config-get':
      return isTarget(value.target)

    case 'ambiflux/start':
      return isTarget(value.target) &&
        typeof value.streamId === 'string' &&
        value.streamId.length > 0 &&
        (value.config === undefined || isValidEngineConfig(value.config))

    case 'ambiflux/config':
      return isTarget(value.target) &&
        Object.prototype.hasOwnProperty.call(value, 'config') &&
        value.config !== undefined

    case 'ambiflux/stats':
      return isTarget(value.target) && isEngineStats(value.stats)

    case 'ambiflux/state':
      return isTarget(value.target) && isEngineState(value.state)

    case 'ambiflux/pong':
      return typeof value.version === 'string' && value.version.length > 0 && isEngineState(value.engine)

    case 'ambiflux/status-reply':
      return typeof value.version === 'string' &&
        value.version.length > 0 &&
        isEngineState(value.state) &&
        (value.stats === null || isEngineStats(value.stats))

    case 'ambiflux/config-reply':
      return (value.config === null || isValidEngineConfig(value.config)) &&
        (value.error === undefined || typeof value.error === 'string')

    case 'ambiflux/color':
      return isTarget(value.target) && isSolidColorCommand(value.command)

    case 'ambiflux/color-reply':
      return typeof value.ok === 'boolean' &&
        isColorControlMode(value.mode) &&
        (value.error === undefined || typeof value.error === 'string')

    default:
      return false
  }
}
