import { EXTENSION_ID } from '#data/extension'
import { parseEngineConfig, type EngineConfig } from '#lib/engine/config'
import {
  isMessage,
  type ColorControlMode,
  type EngineStats,
  type EngineState,
  type Message,
  type SolidColorCommand
} from '#lib/extension/messages'

/**
 * The panel's side of the extension conversation.
 *
 * A hosted page may talk to an extension only because the extension's
 * manifest names the page's origin under `externally_connectable`; the browser
 * rejects every other caller before the extension's listener runs. From the
 * page the API is `chrome.runtime.sendMessage(EXTENSION_ID, message, cb)` and
 * nothing else - no ports, no tabs, no storage - which is exactly the surface
 * this file wraps.
 *
 * The panel never sees a fake state: when the extension is missing, that is
 * reported as missing, not as "disconnected".
 */

export type ExtensionProbe =
  /** Not a Chromium browser, or the origin is not in the manifest. */
  | { available: false; reason: 'no-runtime' }
  /** Chromium, but the extension is not installed or refused the message. */
  | { available: false; reason: 'not-installed'; detail?: string }
  | { available: true; version: string; state: EngineState }

export interface ExtensionStatus {
  version: string
  state: EngineState
  stats: EngineStats | null
}

interface ExternalRuntime {
  sendMessage (extensionId: string, message: unknown, callback: (response: unknown) => void): void
  lastError?: { message?: string }
}

function runtime (): ExternalRuntime | null {
  const chrome = (globalThis as { chrome?: { runtime?: Partial<ExternalRuntime> } }).chrome
  const rt = chrome?.runtime
  return rt !== undefined && typeof rt.sendMessage === 'function' ? rt as ExternalRuntime : null
}

/**
 * Firefox does not expose `externally_connectable` to the page. The content
 * script bridge answers this postMessage. Chrome and Edge keep sendMessage.
 */
function sendViaFirefoxBridge (message: Message, timeoutMs: number): Promise<unknown> {
  if (typeof window === 'undefined') return Promise.reject(new Error('no-runtime'))
  return new Promise((resolve, reject) => {
    const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`
    const timer = setTimeout(() => {
      window.removeEventListener('message', onMessage)
      reject(new Error('eklenti yanıt vermedi (zaman aşımı)'))
    }, timeoutMs)
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return
      const data = event.data as { source?: string, id?: string, reply?: unknown, error?: string }
      if (data?.source !== 'ambiflux-ext' || data.id !== id) return
      clearTimeout(timer)
      window.removeEventListener('message', onMessage)
      if (data.error !== undefined) reject(new Error(data.error))
      else resolve(data.reply)
    }
    window.addEventListener('message', onMessage)
    window.postMessage({ source: 'ambiflux-page', id, message }, window.location.origin)
  })
}

const EXTENSION_TIMEOUT_MS = 3000
const PICK_TIMEOUT_MS = 60_000

/** Sends one message and resolves with the reply, or rejects with the runtime's error or timeout. */
function send (message: Message, timeoutMs = EXTENSION_TIMEOUT_MS): Promise<unknown> {
  const rt = runtime()
  if (rt === null) {
    if (typeof window !== 'undefined' && typeof window.postMessage === 'function') {
      return sendViaFirefoxBridge(message, timeoutMs)
    }
    return Promise.reject(new Error('no-runtime'))
  }
  return new Promise((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(new Error('eklenti yanıt vermedi (zaman aşımı)'))
    }, timeoutMs)

    const settle = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      fn()
    }

    try {
      rt.sendMessage(EXTENSION_ID, message, (response) => {
        const error = rt.lastError
        if (error !== undefined && error !== null) {
          settle(() => reject(new Error(error.message ?? 'extension unreachable')))
        } else {
          settle(() => resolve(response))
        }
      })
    } catch (error) {
      settle(() => reject(error instanceof Error ? error : new Error(String(error))))
    }
  })
}

function isPong (value: unknown): value is Extract<Message, { type: 'ambiflux/pong' }> {
  return typeof value === 'object' && value !== null && (value as { type?: unknown }).type === 'ambiflux/pong'
}

function isStatusReply (value: unknown): value is Extract<Message, { type: 'ambiflux/status-reply' }> {
  return typeof value === 'object' && value !== null && (value as { type?: unknown }).type === 'ambiflux/status-reply'
}

export async function probeExtension (): Promise<ExtensionProbe> {
  if (runtime() === null && (typeof window === 'undefined' || typeof window.postMessage !== 'function')) {
    return { available: false, reason: 'no-runtime' }
  }
  try {
    const reply = await send({ type: 'ambiflux/ping', target: 'sw' })
    if (!isPong(reply)) return { available: false, reason: 'not-installed', detail: 'unexpected reply' }
    return { available: true, version: reply.version, state: reply.engine }
  } catch (error) {
    return { available: false, reason: 'not-installed', detail: error instanceof Error ? error.message : String(error) }
  }
}

/** Null when the extension did not answer. */
export async function fetchStatus (): Promise<ExtensionStatus | null> {
  try {
    const reply = await send({ type: 'ambiflux/status', target: 'sw' })
    if (!isStatusReply(reply)) return null
    return { version: reply.version, state: reply.state, stats: reply.stats }
  } catch {
    return null
  }
}

export async function stopEngine (): Promise<boolean> {
  try {
    await send({ type: 'ambiflux/stop', target: 'sw' })
    return true
  } catch {
    return false
  }
}

function isConfigReply (value: unknown): value is Extract<Message, { type: 'ambiflux/config-reply' }> {
  return typeof value === 'object' && value !== null && (value as { type?: unknown }).type === 'ambiflux/config-reply'
}

/**
 * The configuration the engine is actually running, or null when the extension
 * is not there or answered with something else.
 *
 * Parsed rather than trusted even though it came from our own extension: an
 * older extension is a different program, and the panel's editor would show
 * nonsense rather than say it could not read it.
 */
export async function fetchConfig (): Promise<EngineConfig | null> {
  try {
    const reply = await send({ type: 'ambiflux/config-get', target: 'sw' })
    if (!isConfigReply(reply) || reply.config === null) return null
    return parseEngineConfig(reply.config)
  } catch {
    return null
  }
}

/**
 * Sends a configuration to the engine. Returns null when the engine took it,
 * or the reason it did not - the extension validates independently and its
 * message names the field, so that message is what the panel shows rather than
 * a generic failure.
 */
export async function saveConfig (config: EngineConfig): Promise<string | null> {
  let reply: unknown
  try {
    reply = await send({ type: 'ambiflux/config', target: 'sw', config })
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  if (!isConfigReply(reply)) return 'eklenti beklenmeyen bir yanıt verdi'
  if (reply.error !== undefined) return reply.error
  return reply.config === null ? 'eklenti yapılandırmayı kabul etmedi' : null
}

function isColorReply (value: unknown): value is Extract<Message, { type: 'ambiflux/color-reply' }> {
  return isMessage(value) && value.type === 'ambiflux/color-reply'
}

/**
 * Sends a live colour / capture-override command to the extension. Never throws;
 * missing runtime or unexpected replies come back as `{ ok: false, error }`.
 */
export async function sendColorCommand (
  command: SolidColorCommand
): Promise<{ ok: boolean; mode: ColorControlMode; error?: string }> {
  let reply: unknown
  try {
    reply = await send({ type: 'ambiflux/color', target: 'sw', command })
  } catch (error) {
    return {
      ok: false,
      mode: command.mode,
      error: error instanceof Error ? error.message : String(error)
    }
  }
  if (!isColorReply(reply)) {
    return {
      ok: false,
      mode: command.mode,
      error: 'eklenti beklenmeyen bir yanıt verdi'
    }
  }
  return reply.error !== undefined
    ? { ok: reply.ok, mode: reply.mode, error: reply.error }
    : { ok: reply.ok, mode: reply.mode }
}

/**
 * Asks the extension service worker to open the OS desktop capture picker
 * and start the offscreen engine. Uses a 60 s timeout so the user has time to
 * pick a screen/window/tab. Never throws.
 */
export async function startExtensionCapture (): Promise<{ ok: boolean; cancelled?: boolean; error?: string }> {
  let reply: unknown
  try {
    reply = await send({ type: 'ambiflux/pick-start', target: 'sw' }, PICK_TIMEOUT_MS)
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    }
  }
  if (typeof reply !== 'object' || reply === null) {
    return { ok: false, error: 'eklenti beklenmeyen bir yanıt verdi' }
  }
  const r = reply as { cancelled?: unknown; state?: unknown; error?: unknown }
  if (r.cancelled === true) {
    return { ok: false, cancelled: true }
  }
  if (typeof r.error === 'string' && r.error.length > 0) {
    return { ok: false, error: r.error }
  }
  if (r.state === 'running') {
    return { ok: true }
  }
  if (typeof r.state === 'string') {
    return { ok: false, error: `yakalama başlatılamadı (durum: ${r.state})` }
  }
  return { ok: false, error: 'eklenti beklenmeyen bir yanıt verdi' }
}
