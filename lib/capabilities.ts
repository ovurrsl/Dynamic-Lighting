/**
 * Pure browser capability and Tesla in-car browser detection.
 *
 * Uses explicit feature checks together with UA / User-Agent Client Hints so
 * unsupported flows (such as Web Serial in Tesla's browser) are hidden or
 * explained honestly rather than failing silently.
 */

export interface UserAgentBrand {
  brand: string
  version: string
}

export interface WebGpuDeviceLike {
  destroy?: () => void
}

export interface WebGpuAdapterLike {
  requestDevice: () => Promise<WebGpuDeviceLike>
}

export interface CapabilitiesEnv {
  navigator?: {
    userAgent?: string
    maxTouchPoints?: number
    userAgentData?: {
      brands?: readonly UserAgentBrand[]
      mobile?: boolean
    }
    serial?: unknown
    mediaDevices?: {
      getDisplayMedia?: unknown
    }
    gpu?: {
      requestAdapter?: () => Promise<WebGpuAdapterLike | null>
    }
  }
  MediaStreamTrackProcessor?: unknown
  OffscreenCanvas?: unknown
  WebGL2RenderingContext?: unknown
  matchMedia?: (query: string) => { matches: boolean }
}

export interface BrowserCapabilities {
  isTesla: boolean
  chromeMajor: number | null
  isTouchPreferred: boolean
  webSerial: boolean
  displayMedia: boolean
  trackProcessor: boolean
  webGl2: boolean
  offscreenCanvas: boolean
  webGpuApi: boolean
  webGpuDevice: boolean | null
}

function defaultEnv (): CapabilitiesEnv {
  const g = globalThis as {
    navigator?: CapabilitiesEnv['navigator']
    MediaStreamTrackProcessor?: unknown
    OffscreenCanvas?: unknown
    WebGL2RenderingContext?: unknown
    matchMedia?: CapabilitiesEnv['matchMedia']
  }
  return {
    navigator: g.navigator,
    MediaStreamTrackProcessor: g.MediaStreamTrackProcessor,
    OffscreenCanvas: g.OffscreenCanvas,
    WebGL2RenderingContext: g.WebGL2RenderingContext,
    matchMedia: typeof g.matchMedia === 'function' ? g.matchMedia.bind(g) : undefined
  }
}

export function extractChromeMajor (
  userAgent: string,
  brands?: readonly UserAgentBrand[]
): number | null {
  if (Array.isArray(brands)) {
    const preferred = brands.find((b) =>
      /^(google chrome|microsoft edge|chromium)$/i.test(b.brand.trim())
    )
    if (preferred !== undefined) {
      const major = Number.parseInt(preferred.version.split('.')[0] ?? '', 10)
      if (Number.isInteger(major) && major > 0) return major
    }
  }

  const match = /\b(?:Chrome|CriOS)\/(\d+)/.exec(userAgent)
  if (match?.[1] !== undefined) {
    const major = Number.parseInt(match[1], 10)
    if (Number.isInteger(major) && major > 0) return major
  }
  return null
}

export function isTeslaUserAgent (
  userAgent: string,
  brands?: readonly UserAgentBrand[]
): boolean {
  if (/\bTesla\/|QtCarBrowser\b/i.test(userAgent)) return true
  if (Array.isArray(brands)) {
    return brands.some((b) => /tesla|qtcarbrowser/i.test(b.brand))
  }
  return false
}

function hasCoarsePointer (env: CapabilitiesEnv): boolean {
  try {
    return env.matchMedia?.('(pointer: coarse)').matches === true
  } catch {
    return false
  }
}

export function detectCapabilities (env: CapabilitiesEnv = defaultEnv()): BrowserCapabilities {
  const nav = env.navigator
  const ua = nav?.userAgent ?? ''
  const brands = nav?.userAgentData?.brands
  const isTesla = isTeslaUserAgent(ua, brands)
  const chromeMajor = extractChromeMajor(ua, brands)
  const coarsePointer = hasCoarsePointer(env)

  const isTouchPreferred =
    isTesla ||
    coarsePointer ||
    nav?.userAgentData?.mobile === true ||
    (typeof nav?.maxTouchPoints === 'number' && nav.maxTouchPoints > 0)

  const webSerial = nav?.serial !== undefined && nav.serial !== null
  const displayMedia = typeof nav?.mediaDevices?.getDisplayMedia === 'function'
  const trackProcessor = typeof env.MediaStreamTrackProcessor === 'function'
  const webGl2 = typeof env.WebGL2RenderingContext === 'function'
  const offscreenCanvas = typeof env.OffscreenCanvas === 'function'
  const webGpuApi = typeof nav?.gpu?.requestAdapter === 'function'

  return {
    isTesla,
    chromeMajor,
    isTouchPreferred,
    webSerial,
    displayMedia,
    trackProcessor,
    webGl2,
    offscreenCanvas,
    webGpuApi,
    webGpuDevice: webGpuApi ? null : false
  }
}

/**
 * Verifies real WebGPU support by obtaining both an adapter and a device.
 */
export async function probeWebGpuSupport (env: CapabilitiesEnv = defaultEnv()): Promise<boolean> {
  const requestAdapter = env.navigator?.gpu?.requestAdapter
  if (typeof requestAdapter !== 'function') return false
  try {
    const adapter = await requestAdapter.call(env.navigator?.gpu)
    if (adapter === null || adapter === undefined) return false
    const device = await adapter.requestDevice()
    try {
      device.destroy?.()
    } catch {
      // Ignore cleanup errors on mocked or closing devices.
    }
    return true
  } catch {
    return false
  }
}

export function capabilityNotice (
  caps: BrowserCapabilities
): { title: string; description: string } | null {
  if (caps.isTesla) {
    const chromiumPart = caps.chromeMajor !== null ? ` (Chromium ${caps.chromeMajor})` : ''
    const displayPart = caps.displayMedia
      ? 'Ekran yakalama API’si görünüyor ancak araç içinde henüz doğrulanmadı.'
      : 'Ekran yakalama (getDisplayMedia) bu tarayıcıda desteklenmiyor ve başlatılmayacak.'
    const serialPart = caps.webSerial
      ? 'Web Serial API mevcut görünüyor.'
      : 'Web Serial araç tarayıcısında bulunmadığından USB LED çıkışı gizlendi.'
    return {
      title: `Tesla araç tarayıcısı algılandı${chromiumPart}`,
      description: `${serialPart} ${displayPart} Büyük dokunma hedefleri etkin.`
    }
  }

  if (!caps.displayMedia && !caps.webSerial) {
    return {
      title: 'Tarayıcı yakalama ve USB çıkışı desteklenmiyor',
      description: 'Bu tarayıcı ne ekran yakalama (getDisplayMedia) ne de Web Serial API sunuyor; tam kontrol için masaüstü Chrome veya Edge kullanın.'
    }
  }

  return null
}
