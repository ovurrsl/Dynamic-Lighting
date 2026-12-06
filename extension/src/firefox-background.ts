import { APP_VERSION } from '#data/version'
import { isAllowedExternalOrigin } from '#lib/extension/external'
import { isMessage, type EngineState, type Message } from '#lib/extension/messages'
import { extensionApi } from './api'

/**
 * Firefox event page. There is no offscreen document and no desktopCapture.
 * TODO(roadmap): do not invent a background grabber here. The page capture
 * worker (lib/browser-capture.ts) is the path. This script only answers the
 * panel so the extension can be installed without a popup.
 */

const api = extensionApi()
const CONFIG_KEY = 'ambiflux/config'
let state: EngineState = 'idle'

function replyFor (message: Message): unknown {
  switch (message.type) {
    case 'ambiflux/ping':
      return { type: 'ambiflux/pong', version: APP_VERSION, engine: state }
    case 'ambiflux/status':
      return { type: 'ambiflux/status-reply', version: APP_VERSION, state, stats: null }
    case 'ambiflux/config-get':
      return api.storage.local.get(CONFIG_KEY).then((stored) => ({
        type: 'ambiflux/config-reply',
        config: stored[CONFIG_KEY] ?? null
      }))
    case 'ambiflux/config':
      return api.storage.local.set({ [CONFIG_KEY]: message.config }).then(() => ({
        type: 'ambiflux/config-reply',
        config: message.config
      }))
    case 'ambiflux/stop':
      state = 'idle'
      return { state: 'idle' }
    case 'ambiflux/pick-start':
    case 'ambiflux/color':
    case 'ambiflux/serial':
    case 'ambiflux/start':
      // TODO(roadmap): Firefox cannot host the offscreen capture. The page path does.
      return { error: 'firefox-page-capture' }
    default:
      return undefined
  }
}

api.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!isMessage(message)) return false
  const origin = sender.origin ?? sender.url
  if (origin !== undefined && !isAllowedExternalOrigin(origin) && sender.id !== api.runtime.id) {
    sendResponse({ error: 'origin' })
    return true
  }
  const result = replyFor(message)
  if (result instanceof Promise) {
    void result.then(sendResponse)
    return true
  }
  sendResponse(result)
  return true
})
