import { isMessage, type Message } from '#lib/extension/messages'

/**
 * The popup (and its `popup.html?tab=1` setup-tab mode) triggers user-gesture
 * actions without losing them to Chrome's focus-stealing modals:
 *
 * 1. Screen capture: delegated via `ambiflux/pick-start` to the service worker,
 *    which calls `chrome.desktopCapture.chooseDesktopMedia` with a `targetTab`
 *    and starts the offscreen engine even if the popup closes when the picker
 *    takes focus.
 * 2. Web Serial: `navigator.serial.requestPort()` closes a browser action popup
 *    before the user finishes picking a port, so clicking "Seri portu eşleştir"
 *    inside the popup opens/focuses `popup.html?tab=1`, where the tab stays
 *    open until `ambiflux/serial` reaches the service worker.
 */

const statusEl = document.getElementById('status') as HTMLDivElement
const serialBtn = document.getElementById('serial') as HTMLButtonElement | null
const startBtn = document.getElementById('start') as HTMLButtonElement | null
const stopBtn = document.getElementById('stop') as HTMLButtonElement | null

const say = (text: string): void => {
  statusEl.textContent = text
}

const isTabParam = new URLSearchParams(location.search).get('tab') === '1'
let inPopup = !isTabParam

if (isTabParam) {
  document.body.classList.add('tab')
}

function sendMessage (message: Message): Promise<unknown> {
  return new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendMessage(message, (response: unknown) => {
        const err = chrome.runtime.lastError
        if (err !== undefined && err !== null) {
          reject(new Error(err.message ?? 'Eklenti yanıt vermedi.'))
        } else {
          resolve(response)
        }
      })
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

async function openPairingTab (): Promise<void> {
  const url = chrome.runtime.getURL('popup.html?tab=1')
  const existing = await chrome.tabs.query({ url })
  const tab = existing[0]
  if (tab?.id !== undefined) {
    await chrome.tabs.update(tab.id, { active: true })
    if (tab.windowId !== undefined) {
      await chrome.windows.update(tab.windowId, { focused: true })
    }
  } else {
    await chrome.tabs.create({ url })
  }
  window.close()
}

function formatError (error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function describeObjectReply (reply: unknown): string {
  if (reply === undefined || reply === null) return 'tamam'
  if (typeof reply === 'object') {
    const r = reply as Record<string, unknown>
    if (typeof r.error === 'string' && r.error.length > 0) return `Hata: ${r.error}`
    if (r.cancelled === true) return 'Ekran seçilmedi.'
    if (typeof r.state === 'string') {
      return r.state === 'running' ? 'Yakalama çalışıyor.' : `Durum: ${r.state}`
    }
    if (typeof r.link === 'string') {
      return r.port !== undefined ? `Bağlı (${String(r.port)})` : `Bağlantı: ${r.link}`
    }
  }
  return JSON.stringify(reply)
}

function setBusy (busy: boolean): void {
  if (serialBtn !== null) serialBtn.disabled = busy
  if (startBtn !== null) startBtn.disabled = busy
  if (stopBtn !== null) stopBtn.disabled = busy
}

serialBtn?.addEventListener('click', async () => {
  if (!('serial' in navigator)) {
    say('Bu tarayıcı Web Serial desteklemiyor.')
    return
  }

  if (inPopup) {
    try {
      await openPairingTab()
    } catch (error) {
      say(`Eşleştirme sekmesi açılamadı: ${formatError(error)}`)
    }
    return
  }

  // In tab mode: call requestPort() synchronously on the click gesture with no
  // prior await so transient user activation is preserved.
  try {
    const port = await navigator.serial.requestPort()
    const info = port.getInfo()
    const vid = info.usbVendorId?.toString(16).padStart(4, '0') ?? '?'
    const pid = info.usbProductId?.toString(16).padStart(4, '0') ?? '?'
    say(`Port eşleşti (VID ${vid}, PID ${pid}).\nMotor bağlanıyor…`)
    setBusy(true)
    const response = await sendMessage({ type: 'ambiflux/serial', target: 'sw' })
    say(`Seri: ${describeObjectReply(response)}`)
  } catch (error) {
    say(`Port seçilmedi: ${formatError(error)}`)
  } finally {
    setBusy(false)
  }
})

startBtn?.addEventListener('click', async () => {
  setBusy(true)
  say('Ekran seçici açılıyor…')
  try {
    const response = await sendMessage({ type: 'ambiflux/pick-start', target: 'sw' })
    say(describeObjectReply(response))
  } catch (error) {
    say(`Başlatılamadı: ${formatError(error)}`)
  } finally {
    setBusy(false)
  }
})

stopBtn?.addEventListener('click', async () => {
  setBusy(true)
  try {
    const response = await sendMessage({ type: 'ambiflux/stop', target: 'sw' })
    say(`Durduruldu · ${describeObjectReply(response)}`)
  } catch (error) {
    say(`Durdurulamadı: ${formatError(error)}`)
  } finally {
    setBusy(false)
  }
})

void (async () => {
  if (!isTabParam && typeof chrome.runtime?.getContexts === 'function') {
    try {
      const popupContexts = await chrome.runtime.getContexts({
        contextTypes: [chrome.runtime.ContextType.POPUP]
      })
      if (!popupContexts.some((c) => c.documentUrl === location.href)) {
        inPopup = false
        document.body.classList.add('tab')
      }
    } catch {
      // Keep default inPopup state.
    }
  }

  let serialSummary = 'Eşleştirilmiş port yok'
  if ('serial' in navigator) {
    try {
      const ports = await navigator.serial.getPorts()
      const firstPort = ports[0]
      if (firstPort !== undefined) {
        const first = firstPort.getInfo()
        const vid = first.usbVendorId?.toString(16).padStart(4, '0') ?? '?'
        const pid = first.usbProductId?.toString(16).padStart(4, '0') ?? '?'
        const vendor = first.usbVendorId === 0x2341 ? 'Arduino ' : ''
        serialSummary = `Port: ${vendor}${vid}:${pid}`
      }
    } catch {
      serialSummary = 'Port okunamadı'
    }
  }

  try {
    const response = await sendMessage({ type: 'ambiflux/ping', target: 'sw' })
    if (isMessage(response) && response.type === 'ambiflux/pong') {
      say(`Motor: ${response.engine} · v${response.version}\n${serialSummary}`)
    } else {
      say(`Motor yanıtı beklenmedik.\n${serialSummary}`)
    }
  } catch (error) {
    say(`Motor erişilemiyor: ${formatError(error)}\n${serialSummary}`)
  }
})()
