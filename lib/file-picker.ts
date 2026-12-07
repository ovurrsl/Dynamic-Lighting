/**
 * Non-JSX imperative browser file open/save helpers so HeroUI-locked UI
 * components never render raw <input> tags.
 */

interface FilePickerHandleLike {
  getFile: () => Promise<File>
}

interface WindowWithFilePicker {
  showOpenFilePicker?: (options?: {
    multiple?: boolean
    types?: Array<{
      description?: string
      accept: Record<string, string[]>
    }>
  }) => Promise<FilePickerHandleLike[]>
  addEventListener: Window['addEventListener']
  removeEventListener: Window['removeEventListener']
}

async function pickViaInput (accept: string): Promise<File | null> {
  if (typeof document === 'undefined') return null
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = accept
  input.style.position = 'fixed'
  input.style.left = '-9999px'
  input.style.top = '-9999px'
  input.style.opacity = '0'
  input.setAttribute('aria-hidden', 'true')
  document.body?.appendChild(input)

  return new Promise<File | null>((resolve) => {
    let settled = false
    let focusTimer: ReturnType<typeof setTimeout> | null = null

    const cleanup = () => {
      if (focusTimer !== null) {
        clearTimeout(focusTimer)
        focusTimer = null
      }
      input.removeEventListener('change', onChange)
      input.removeEventListener('cancel', onCancel)
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onWindowFocus)
      }
      input.remove()
    }

    const finish = (file: File | null) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(file)
    }

    const onChange = () => {
      finish(input.files?.[0] ?? null)
    }

    const onCancel = () => {
      finish(null)
    }

    const onWindowFocus = () => {
      // Fallback for browsers that do not fire input `cancel` reliably.
      focusTimer = setTimeout(() => {
        finish(input.files?.[0] ?? null)
      }, 300)
    }

    input.addEventListener('change', onChange, { once: true })
    input.addEventListener('cancel', onCancel, { once: true })
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', onWindowFocus, { once: true })
    }

    try {
      input.click()
    } catch {
      finish(null)
    }
  })
}

async function pickSingleFile (options: {
  accept: string
  description: string
  mimeAccept: Record<string, string[]>
}): Promise<File | null> {
  const win = typeof window !== 'undefined' ? (window as unknown as WindowWithFilePicker) : null
  if (win !== null && typeof win.showOpenFilePicker === 'function') {
    try {
      const handles = await win.showOpenFilePicker({
        multiple: false,
        types: [{ description: options.description, accept: options.mimeAccept }]
      })
      const first = handles[0]
      if (first === undefined) return null
      return await first.getFile()
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return null
      // Fall back to hidden <input type="file"> when showOpenFilePicker is blocked.
    }
  }
  return pickViaInput(options.accept)
}

export async function pickJsonFile (): Promise<{ name: string; text: string } | null> {
  const file = await pickSingleFile({
    accept: '.json,application/json',
    description: 'AmbiFlux JSON profili',
    mimeAccept: { 'application/json': ['.json'] }
  })
  if (file === null) return null
  const text = await file.text()
  return { name: file.name, text }
}

export async function pickBinaryFile (
  accept = '.bin,application/octet-stream'
): Promise<{ name: string; bytes: Uint8Array } | null> {
  const file = await pickSingleFile({
    accept,
    description: 'ESP32-S3 firmware (.bin)',
    mimeAccept: { 'application/octet-stream': ['.bin'] }
  })
  if (file === null) return null
  const buffer = await file.arrayBuffer()
  return { name: file.name, bytes: new Uint8Array(buffer) }
}

export function downloadJsonFile (filename: string, content: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.style.display = 'none'
  document.body?.appendChild(link)
  try {
    link.click()
  } finally {
    link.remove()
    setTimeout(() => {
      try { URL.revokeObjectURL(url) } catch { /* ignore */ }
    }, 0)
  }
}
