import { firmwareManifestSchema, isSafeSameOriginPath } from '#lib/schemas'

/**
 * Browser Web Serial ESP32-S3 firmware flasher powered by dynamically imported
 * `esptool-js`. Probes same-origin `/firmware/manifest.json` only and never
 * fetches external binaries.
 */

export const MAX_FIRMWARE_BYTES = 16 * 1024 * 1024
export const DEFAULT_FLASH_BAUD_RATE = 460800
export const DEFAULT_FLASH_OFFSETS = Object.freeze([
  { value: 0x0, label: '0x0 (Birleştirilmiş ikili / merged .bin)' },
  { value: 0x10000, label: '0x10000 (Yalnızca uygulama / app .bin)' }
] as const)

export interface FirmwareManifestPart {
  readonly path: string
  readonly offset: number
}

export interface FirmwareManifest {
  readonly version: string
  readonly board: string
  readonly parts: readonly FirmwareManifestPart[]
}

export type LocalFirmwareManifestResult =
  | { readonly available: true; readonly manifest: FirmwareManifest }
  | { readonly available: false; readonly reason: 'no-bundled-binary' | 'invalid-manifest' }

export interface FirmwareImage {
  readonly name: string
  readonly data: Uint8Array
  readonly address: number
}

export interface EspLoaderLike {
  main (mode?: 'default_reset' | 'usb_reset' | 'no_reset' | 'no_reset_no_sync'): Promise<string>
  writeFlash (options: {
    fileArray: Array<{ data: Uint8Array; address: number }>
    flashMode: 'keep' | 'dio' | 'qio' | 'dout' | 'qout'
    flashFreq: 'keep' | '80m' | '60m' | '48m' | '40m' | '30m' | '26m' | '24m' | '20m' | '16m' | '15m' | '12m'
    flashSize: 'detect' | 'keep' | '256KB' | '512KB' | '1MB' | '2MB' | '4MB' | '8MB' | '16MB'
    eraseAll: boolean
    compress: boolean
    reportProgress?: (fileIndex: number, written: number, total: number) => void
  }): Promise<void>
  after (mode?: 'hard_reset' | 'soft_reset' | 'no_reset'): Promise<void>
}

export interface FlashEsp32Options {
  port?: SerialPort
  images: readonly FirmwareImage[]
  baudRate?: number
  extensionLinkMode?: string | null
  disconnectSerialLink?: () => Promise<void>
  onProgress?: (pct: number, stage: string) => void
  onLog?: (line: string) => void
  onBusyChange?: (flashing: boolean) => void
  requestPort?: () => Promise<SerialPort>
  createLoader?: (args: {
    port: SerialPort
    baudRate: number
    terminal: {
      clean: () => void
      writeLine: (data: string) => void
      write: (data: string) => void
    }
  }) => Promise<{
    loader: EspLoaderLike
    cleanup: () => Promise<void>
  }>
}

export interface FlashEsp32Result {
  readonly ok: boolean
  readonly chip: string
  readonly bytesWritten: number
}

export async function checkLocalFirmwareManifest (
  url = '/firmware/manifest.json',
  fetchFn: typeof fetch | undefined = globalThis.fetch
): Promise<LocalFirmwareManifestResult> {
  if (!isSafeSameOriginPath(url) || typeof fetchFn !== 'function') {
    return { available: false, reason: 'no-bundled-binary' }
  }
  try {
    const response = await fetchFn(url, { method: 'GET', cache: 'no-store' })
    if (!response.ok) {
      return { available: false, reason: 'no-bundled-binary' }
    }
    const raw = (await response.json()) as unknown
    const parsed = firmwareManifestSchema.safeParse(raw)
    if (!parsed.success) {
      return { available: false, reason: 'invalid-manifest' }
    }
    for (const part of parsed.data.parts) {
      if (!isSafeSameOriginPath(part.path)) {
        return { available: false, reason: 'invalid-manifest' }
      }
    }
    return { available: true, manifest: parsed.data }
  } catch {
    return { available: false, reason: 'no-bundled-binary' }
  }
}

export function parseFirmwareBinary (
  bytes: Uint8Array,
  fileName: string,
  offset: number
): FirmwareImage {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
    throw new Error('Seçilen firmware dosyası boş.')
  }
  if (bytes.length > MAX_FIRMWARE_BYTES) {
    throw new Error('Firmware dosyası 16 MiB sınırını aşıyor.')
  }
  if (!Number.isInteger(offset) || offset < 0) {
    throw new Error(`Geçersiz flash başlangıç adresi: ${String(offset)}`)
  }
  const cleanName = fileName.trim().length > 0 ? fileName.trim() : 'firmware.bin'
  return {
    name: cleanName,
    data: bytes,
    address: offset
  }
}

export async function fetchManifestFirmwareImages (
  manifest: FirmwareManifest,
  fetchFn: typeof fetch | undefined = globalThis.fetch
): Promise<FirmwareImage[]> {
  if (typeof fetchFn !== 'function') {
    throw new Error('Bu ortamda firmware indirilemiyor.')
  }
  const images: FirmwareImage[] = []
  for (const part of manifest.parts) {
    if (!isSafeSameOriginPath(part.path)) {
      throw new Error(`Güvensiz firmware yolu reddedildi: ${part.path}`)
    }
    const res = await fetchFn(part.path, { method: 'GET', cache: 'no-store' })
    if (!res.ok) {
      throw new Error(`Firmware parçası alınamadı (${res.status}): ${part.path}`)
    }
    const buf = new Uint8Array(await res.arrayBuffer())
    images.push(parseFirmwareBinary(buf, part.path.split('/').pop() ?? 'firmware.bin', part.offset))
  }
  return images
}

async function defaultRequestPort (): Promise<SerialPort> {
  const nav = (globalThis as { navigator?: { serial?: Serial } }).navigator
  const serial = nav?.serial
  if (serial === undefined || typeof serial.requestPort !== 'function') {
    throw new Error('Bu tarayıcı Web Serial API desteklemiyor (Chrome veya Edge kullanın).')
  }
  return serial.requestPort()
}

async function defaultCreateLoader (args: {
  port: SerialPort
  baudRate: number
  terminal: {
    clean: () => void
    writeLine: (data: string) => void
    write: (data: string) => void
  }
}): Promise<{ loader: EspLoaderLike; cleanup: () => Promise<void> }> {
  const { ESPLoader, Transport } = await import('esptool-js')
  const transport = new Transport(args.port, false)
  const loader = new ESPLoader({
    transport,
    baudrate: args.baudRate,
    romBaudrate: 115200,
    terminal: args.terminal
  })
  return {
    loader: loader as unknown as EspLoaderLike,
    cleanup: async () => {
      try { await transport.disconnect() } catch { /* ignore */ }
      try { await args.port.close() } catch { /* ignore */ }
    }
  }
}

export async function flashEsp32Firmware (options: FlashEsp32Options): Promise<FlashEsp32Result> {
  if (options.extensionLinkMode === 'port') {
    throw new Error('Eklenti şu anda seri portu kullanıyor. Yükleme öncesi eklenti yakalamasını durdurun.')
  }
  if (options.images.length === 0) {
    throw new Error('Yüklenecek en az bir .bin dosyası seçilmelidir.')
  }

  const validatedImages = options.images.map((img) =>
    parseFirmwareBinary(img.data, img.name, img.address)
  )
  const totalBytes = validatedImages.reduce((sum, img) => sum + img.data.length, 0)

  await options.disconnectSerialLink?.()

  const port = options.port ?? (await (options.requestPort ?? defaultRequestPort)())
  const baudRate = options.baudRate ?? DEFAULT_FLASH_BAUD_RATE

  const terminal = {
    clean: () => {},
    writeLine: (line: string) => {
      const trimmed = line.trim()
      if (trimmed.length > 0) options.onLog?.(trimmed)
    },
    write: (chunk: string) => {
      const trimmed = chunk.trim()
      if (trimmed.length > 0) options.onLog?.(trimmed)
    }
  }

  options.onBusyChange?.(true)
  options.onProgress?.(2, 'Port hazırlanıyor')

  let cleanup: (() => Promise<void>) | null = null
  try {
    const createLoader = options.createLoader ?? defaultCreateLoader
    const created = await createLoader({ port, baudRate, terminal })
    cleanup = created.cleanup

    options.onProgress?.(8, 'ESP32-S3 önyükleyiciye bağlanılıyor')
    const chip = await created.loader.main('default_reset')
    options.onLog?.(`Bağlanan yonga: ${chip}`)

    const completedBytesPerFile = validatedImages.map(() => 0)
    await created.loader.writeFlash({
      fileArray: validatedImages.map((img) => ({ data: img.data, address: img.address })),
      flashMode: 'keep',
      flashFreq: 'keep',
      flashSize: 'keep',
      eraseAll: false,
      compress: true,
      reportProgress: (fileIndex, written, total) => {
        const clampedTotal = Math.max(1, total)
        const fileSize = validatedImages[fileIndex]?.data.length ?? clampedTotal
        completedBytesPerFile[fileIndex] = Math.min(fileSize, Math.round((written / clampedTotal) * fileSize))
        const sumWritten = completedBytesPerFile.reduce((a, b) => a + b, 0)
        const pct = Math.min(95, 10 + Math.round((sumWritten / Math.max(1, totalBytes)) * 85))
        options.onProgress?.(pct, 'Yazılıyor')
      }
    })

    options.onProgress?.(97, 'Cihaz yeniden başlatılıyor')
    await created.loader.after('hard_reset')
    options.onProgress?.(100, 'Tamamlandı')
    return {
      ok: true,
      chip,
      bytesWritten: totalBytes
    }
  } finally {
    try {
      await cleanup?.()
    } finally {
      options.onBusyChange?.(false)
    }
  }
}
