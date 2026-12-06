import { APP_VERSION } from '#data/version'

import { DEFAULT_ENGINE_CONFIG, parseEngineConfig, type EngineConfig } from '#lib/engine/config'
import { isAllowedExternalOrigin, stripExternalPreview } from '#lib/extension/external'
import { isMessage, type EngineState, type EngineStats, type Message, type SolidColorCommand } from '#lib/extension/messages'

/**
 * The service worker. It owns the offscreen document's lifecycle and the
 * desktop-capture picker (which needs a persistent context + targetTab so a
 * popup closing on focus loss never aborts capture start). No sampling or
 * serial here - MV3 service workers have no DOM, no media APIs, and are killed
 * after ~30 s of idleness.
 */

const OFFSCREEN_URL = 'offscreen.html'
/** Where the configuration lives across a worker that Chrome keeps killing. */
const CONFIG_KEY = 'ambiflux/config'
const SESSION_STATE_KEY = 'ambiflux/lastState'
const SESSION_STATS_KEY = 'ambiflux/lastStats'

const EXTERNAL_ALLOWLIST = new Set<Message['type']>([
  'ambiflux/ping',
  'ambiflux/status',
  'ambiflux/config',
  'ambiflux/config-get',
  'ambiflux/pick-start',
  'ambiflux/stop',
  'ambiflux/color'
])

let creating: Promise<void> | null = null
let closing: Promise<void> | null = null
let picking = false

async function offscreenExists (): Promise<boolean> {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)]
  })
  return contexts.length > 0
}

async function ensureOffscreen (): Promise<void> {
  if (closing !== null) await closing
  if (await offscreenExists()) return

  // Two callers racing here would both try to create; hold one promise.
  if (creating === null) {
    creating = chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      // DISPLAY_MEDIA is the documented reason for exactly this use, and unlike
      // AUDIO_PLAYBACK it carries no lifetime limit: the document lives until
      // we close it or Chrome exits.
      reasons: [chrome.offscreen.Reason.DISPLAY_MEDIA],
      justification: 'Ekran yakalama ve LED şeridine seri port çıkışı, hiçbir sekme açık olmadan.'
    }).finally(() => { creating = null })
  }
  await creating
}

async function closeOffscreen (): Promise<void> {
  if (creating !== null) await creating
  if (!(await offscreenExists())) return

  if (closing === null) {
    closing = chrome.offscreen.closeDocument()
      .catch(() => { /* already closed */ })
      .finally(() => { closing = null })
  }
  await closing
}

const STATS_PERSIST_MS = 1000
let lastState: (Message & { type: 'ambiflux/state' }) | null = null
let lastStats: (Message & { type: 'ambiflux/stats' }) | null = null
let lastStatsPersistedAt = 0

async function persistState (stateMessage: Message & { type: 'ambiflux/state' }): Promise<void> {
  lastState = stateMessage
  try {
    await chrome.storage.session.set({ [SESSION_STATE_KEY]: stateMessage })
  } catch {
    // Session storage unavailable; in-memory cache still holds it for this turn.
  }
}

async function persistStats (statsMessage: Message & { type: 'ambiflux/stats' }): Promise<void> {
  lastStats = statsMessage
  const now = Date.now()
  if (statsMessage.stats.state === 'running' && now - lastStatsPersistedAt < STATS_PERSIST_MS) {
    return
  }
  lastStatsPersistedAt = now
  try {
    await chrome.storage.session.set({ [SESSION_STATS_KEY]: statsMessage })
  } catch {
    // Session storage unavailable.
  }
}

async function clearSessionSnapshot (): Promise<void> {
  lastState = { type: 'ambiflux/state', target: 'sw', state: 'idle' }
  lastStats = null
  lastStatsPersistedAt = 0
  try {
    await chrome.storage.session.set({ [SESSION_STATE_KEY]: lastState })
    await chrome.storage.session.remove(SESSION_STATS_KEY)
  } catch {
    // Session storage unavailable.
  }
}

async function readSessionSnapshot (): Promise<{ state: EngineState; stats: EngineStats | null }> {
  const alive = await offscreenExists()
  if (!alive) {
    if (lastState?.state === 'running' || lastState?.state === 'starting') {
      await clearSessionSnapshot()
    } else {
      try {
        const stored = await chrome.storage.session.get(SESSION_STATE_KEY)
        const storedState = stored[SESSION_STATE_KEY]
        if (isMessage(storedState) && storedState.type === 'ambiflux/state' &&
            (storedState.state === 'running' || storedState.state === 'starting')) {
          await clearSessionSnapshot()
        }
      } catch {
        // Ignore session storage errors.
      }
    }
    return { state: 'idle', stats: null }
  }

  if (lastState === null || lastStats === null) {
    try {
      const stored = await chrome.storage.session.get([SESSION_STATE_KEY, SESSION_STATS_KEY])
      const storedState = stored[SESSION_STATE_KEY]
      if (lastState === null && isMessage(storedState) && storedState.type === 'ambiflux/state') {
        lastState = storedState
      }
      const storedStats = stored[SESSION_STATS_KEY]
      if (lastStats === null && isMessage(storedStats) && storedStats.type === 'ambiflux/stats') {
        lastStats = storedStats
      }
    } catch {
      // Fall through to offscreen query if needed.
    }
  }

  if (lastState === null) {
    try {
      const reply: unknown = await chrome.runtime.sendMessage({ type: 'ambiflux/ping', target: 'offscreen' } satisfies Message)
      if (isMessage(reply) && reply.type === 'ambiflux/pong') {
        await persistState({ type: 'ambiflux/state', target: 'sw', state: reply.engine })
      }
    } catch {
      // Offscreen may have closed concurrently.
    }
  }

  return {
    state: lastState?.state ?? 'idle',
    stats: lastStats?.stats ?? null
  }
}

/**
 * The configuration in force, and the worker is its owner: the offscreen
 * document is destroyed whenever capture stops and this worker itself is killed
 * after ~30 s idle, so neither can hold it. chrome.storage.local survives both.
 *
 * Read through `loadConfig`, which parses what storage returns rather than
 * trusting it: the stored value was written by an older version of this
 * extension, which is a trust boundary like any other.
 */
let config: EngineConfig | null = null

async function loadConfig (): Promise<EngineConfig> {
  if (config !== null) return config
  try {
    const stored = await chrome.storage.local.get(CONFIG_KEY)
    const raw = stored[CONFIG_KEY]
    config = raw === undefined ? DEFAULT_ENGINE_CONFIG : parseEngineConfig(raw)
  } catch {
    // A config this version cannot read is not a reason to light nothing; the
    // reference rig stands until the panel sends a good one.
    config = DEFAULT_ENGINE_CONFIG
  }
  return config
}

/**
 * Validates, stores and forwards a new configuration. Validation happens here
 * as well as in the engine because this is the boundary the panel talks to: a
 * config that cannot be built must never reach storage, or the next start
 * would load it and fail with no one listening.
 */
async function setConfig (value: unknown): Promise<{ config: EngineConfig; error?: string }> {
  let parsed: EngineConfig
  try {
    parsed = parseEngineConfig(value)
  } catch (error) {
    return { config: await loadConfig(), error: error instanceof Error ? error.message : String(error) }
  }
  config = parsed
  await chrome.storage.local.set({ [CONFIG_KEY]: parsed })
  // Only if the engine is up: creating the document just to configure it would
  // start a capture nobody asked for.
  if (await offscreenExists()) {
    try {
      await chrome.runtime.sendMessage({ type: 'ambiflux/config', target: 'offscreen', config: parsed } satisfies Message)
    } catch {
      // The document went away between the check and the send; it will ask for
      // the configuration itself when it next loads.
    }
  }
  return { config: parsed }
}

async function relayToOffscreen (message: Message): Promise<unknown> {
  await ensureOffscreen()
  return chrome.runtime.sendMessage(message)
}

async function startWithConfig (streamId: string, providedConfig?: EngineConfig): Promise<unknown> {
  const effectiveConfig = providedConfig ?? await loadConfig()
  return relayToOffscreen({
    type: 'ambiflux/start',
    target: 'offscreen',
    streamId,
    config: effectiveConfig
  } satisfies Message)
}

async function waitForTabReady (tabId: number, timeoutMs = 2000): Promise<chrome.tabs.Tab> {
  const current = await chrome.tabs.get(tabId)
  if (current.status === 'complete' && current.url !== undefined && current.url.length > 0) {
    return current
  }
  return new Promise((resolve) => {
    let done = false
    const finish = (tab: chrome.tabs.Tab) => {
      if (done) return
      done = true
      clearTimeout(timer)
      chrome.tabs.onUpdated.removeListener(onUpdated)
      resolve(tab)
    }
    const onUpdated = (updatedId: number, info: { status?: string }, tab: chrome.tabs.Tab) => {
      if (updatedId === tabId && info.status === 'complete') {
        finish(tab)
      }
    }
    const timer = setTimeout(() => {
      void chrome.tabs.get(tabId).then(finish, () => finish(current))
    }, timeoutMs)
    chrome.tabs.onUpdated.addListener(onUpdated)
  })
}

/**
 * Finds or creates an extension-owned tab (`popup.html?tab=1`) so
 * `chooseDesktopMedia` binds the returned `streamId` to the extension's
 * origin (`chrome-extension://<id>`) rather than an external web page.
 */
async function ensureExtensionTab (): Promise<chrome.tabs.Tab> {
  const url = chrome.runtime.getURL('popup.html?tab=1')
  const existing = await chrome.tabs.query({ url })
  const existingTab = existing.find((t) => t.id !== undefined)
  if (existingTab?.id !== undefined) {
    await chrome.tabs.update(existingTab.id, { active: true })
    if (existingTab.windowId !== undefined) {
      await chrome.windows.update(existingTab.windowId, { focused: true }).catch(() => {})
    }
    return waitForTabReady(existingTab.id)
  }
  const created = await chrome.tabs.create({ url, active: true })
  if (created.windowId !== undefined) {
    await chrome.windows.update(created.windowId, { focused: true }).catch(() => {})
  }
  if (created.id === undefined) return created
  return waitForTabReady(created.id)
}

function chooseMedia (targetTab: chrome.tabs.Tab): Promise<string> {
  return new Promise((resolve, reject) => {
    try {
      chrome.desktopCapture.chooseDesktopMedia(['screen', 'window', 'tab'], targetTab, (streamId) => {
        const err = chrome.runtime.lastError
        if (err !== undefined && err !== null) {
          reject(new Error(err.message ?? 'chooseDesktopMedia failed'))
          return
        }
        resolve(streamId)
      })
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

async function pickAndStart (): Promise<unknown> {
  if (picking) {
    return { error: 'Ekran seçici zaten açık.' }
  }
  picking = true
  try {
    const extTab = await ensureExtensionTab()
    if (extTab.id === undefined) {
      return { error: 'Ekran seçimi için uzantı sekmesi açılamadı.' }
    }
    const streamId = await chooseMedia(extTab)
    if (!streamId) {
      return { cancelled: true }
    }
    return await startWithConfig(streamId)
  } finally {
    picking = false
  }
}

async function stopOffscreen (): Promise<unknown> {
  let reply: unknown = { state: 'idle' }
  if (await offscreenExists()) {
    try {
      reply = await chrome.runtime.sendMessage({ type: 'ambiflux/stop', target: 'offscreen' } satisfies Message)
    } catch {
      // Offscreen may have closed before replying.
    }
  }
  await clearSessionSnapshot()
  await closeOffscreen()
  return reply
}

async function handleColorCommand (command: SolidColorCommand): Promise<Message> {
  if (command.mode === 'solid') {
    const wasOpen = await offscreenExists()
    await ensureOffscreen()
    if (!wasOpen) {
      const currentConfig = await loadConfig()
      try {
        await chrome.runtime.sendMessage({
          type: 'ambiflux/config',
          target: 'offscreen',
          config: currentConfig
        } satisfies Message)
      } catch {
        // Offscreen will fall back to its boot config-get if config send fails.
      }
    }
  } else if (!(await offscreenExists())) {
    return {
      type: 'ambiflux/color-reply',
      ok: true,
      mode: command.mode
    }
  }

  const reply: unknown = await chrome.runtime.sendMessage({
    type: 'ambiflux/color',
    target: 'offscreen',
    command
  } satisfies Message)
  if (isMessage(reply) && reply.type === 'ambiflux/color-reply') {
    return reply
  }
  return {
    type: 'ambiflux/color-reply',
    ok: false,
    mode: command.mode,
    error: 'Offscreen did not return a valid color reply'
  }
}

function handle (
  message: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (r: unknown) => void,
  external: boolean
): boolean {
  if (!isMessage(message)) return false
  if ('target' in message && message.target !== 'sw') return false
  if (external && !EXTERNAL_ALLOWLIST.has(message.type)) return false

  switch (message.type) {
    case 'ambiflux/ping':
      void (async () => {
        try {
          const snap = await readSessionSnapshot()
          sendResponse({
            type: 'ambiflux/pong',
            version: APP_VERSION,
            engine: snap.state
          } satisfies Message)
        } catch (error) {
          sendResponse({ error: error instanceof Error ? error.message : String(error) })
        }
      })()
      return true

    case 'ambiflux/status':
      void (async () => {
        try {
          const snap = await readSessionSnapshot()
          sendResponse({
            type: 'ambiflux/status-reply',
            version: APP_VERSION,
            state: snap.state,
            stats: external && snap.stats !== null ? stripExternalPreview(snap.stats) : snap.stats
          } satisfies Message)
        } catch (error) {
          sendResponse({ error: error instanceof Error ? error.message : String(error) })
        }
      })()
      return true

    case 'ambiflux/config':
      if (external && !isAllowedExternalOrigin(sender.origin)) {
        sendResponse({
          type: 'ambiflux/config-reply',
          config: null,
          error: 'origin'
        } satisfies Message)
        return true
      }
      void (async () => {
        try {
          const result = await setConfig(message.config)
          sendResponse({
            type: 'ambiflux/config-reply',
            config: result.config,
            ...(result.error === undefined ? {} : { error: result.error })
          } satisfies Message)
        } catch (error) {
          sendResponse({
            type: 'ambiflux/config-reply',
            config: null,
            error: error instanceof Error ? error.message : String(error)
          } satisfies Message)
        }
      })()
      return true

    case 'ambiflux/config-get':
      void (async () => {
        try {
          const current = await loadConfig()
          sendResponse({ type: 'ambiflux/config-reply', config: current } satisfies Message)
        } catch (error) {
          sendResponse({
            type: 'ambiflux/config-reply',
            config: null,
            error: error instanceof Error ? error.message : String(error)
          } satisfies Message)
        }
      })()
      return true

    case 'ambiflux/pick-start':
      void (async () => {
        try {
          sendResponse(await pickAndStart())
        } catch (error) {
          sendResponse({ error: error instanceof Error ? error.message : String(error) })
        }
      })()
      return true

    case 'ambiflux/start':
      void (async () => {
        try {
          sendResponse(await startWithConfig(message.streamId, message.config))
        } catch (error) {
          sendResponse({ error: error instanceof Error ? error.message : String(error) })
        }
      })()
      return true

    case 'ambiflux/serial':
      void (async () => {
        try {
          sendResponse(await relayToOffscreen({ ...message, target: 'offscreen' }))
        } catch (error) {
          sendResponse({ error: error instanceof Error ? error.message : String(error) })
        }
      })()
      return true

    case 'ambiflux/stop':
      void (async () => {
        try {
          sendResponse(await stopOffscreen())
        } catch (error) {
          sendResponse({ error: error instanceof Error ? error.message : String(error) })
        }
      })()
      return true

    case 'ambiflux/color':
      if (external && !isAllowedExternalOrigin(sender.origin)) {
        sendResponse({
          type: 'ambiflux/color-reply',
          ok: false,
          mode: message.command.mode,
          error: 'origin'
        } satisfies Message)
        return true
      }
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

    // Only the offscreen document itself may push stats/state upward.
    case 'ambiflux/stats': {
      if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL(OFFSCREEN_URL)) {
        return false
      }
      void persistStats(message)
      sendResponse(undefined)
      return false
    }

    case 'ambiflux/state': {
      if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL(OFFSCREEN_URL)) {
        return false
      }
      void persistState(message)
      sendResponse(undefined)
      return false
    }

    default:
      return false
  }
}

// Internal traffic: popup, setup tab, and offscreen document.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== undefined && sender.id !== chrome.runtime.id) return false
  return handle(message, sender, sendResponse, false)
})

// External traffic: the hosted panel, admitted by externally_connectable and
// restricted to the panel allowlist.
chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
  return handle(message, sender, sendResponse, true)
})

export function currentStats (): Message | null {
  return lastStats
}
