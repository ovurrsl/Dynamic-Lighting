import { EXTERNAL_PANEL_ORIGINS } from '#lib/extension/external'

/**
 * Firefox has no externally_connectable. The page posts a message; this
 * content script, injected only on the panel origins, forwards it. There is
 * no native messaging host.
 */

const allowed = new Set<string>(EXTERNAL_PANEL_ORIGINS)

interface PageEnvelope {
  source?: string
  id?: string
  message?: unknown
}

const api = ((globalThis as { browser?: typeof chrome }).browser ?? chrome)

window.addEventListener('message', (event: MessageEvent<PageEnvelope>) => {
  if (event.source !== window) return
  if (!allowed.has(event.origin)) return
  const data = event.data
  if (data?.source !== 'ambiflux-page' || typeof data.id !== 'string') return
  void api.runtime.sendMessage(data.message).then((reply: unknown) => {
    window.postMessage({ source: 'ambiflux-ext', id: data.id, reply }, event.origin)
  }, (error: unknown) => {
    window.postMessage({
      source: 'ambiflux-ext',
      id: data.id,
      error: error instanceof Error ? error.message : String(error)
    }, event.origin)
  })
})
