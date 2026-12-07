import fs from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { FrameParser, HEADER_SIZE, TRAILER_SIZE, fletcherAwa } from '../lib/engine/protocol'

interface RuntimeDiagnostics {
  pageErrors: string[]
  consoleErrors: string[]
  cspViolations: string[]
}

function attachRuntimeGuards (page: Page): RuntimeDiagnostics {
  const diag: RuntimeDiagnostics = {
    pageErrors: [],
    consoleErrors: [],
    cspViolations: []
  }

  page.on('pageerror', (err) => {
    diag.pageErrors.push(err.message)
  })

  page.on('console', (msg) => {
    if (msg.type() !== 'error') return
    const text = msg.text()
    const locUrl = msg.location().url
    const isOptionalAsset404 =
      /404 \(Not Found\)/.test(text) &&
      (locUrl.endsWith('/firmware/manifest.json') || locUrl.endsWith('/models/content.onnx'))
    if (!isOptionalAsset404) {
      diag.consoleErrors.push(`${text} (${locUrl})`)
    }
  })

  return diag
}

async function assertCleanRuntime (page: Page, diag: RuntimeDiagnostics): Promise<void> {
  const cspFromDom = await page.evaluate(() => {
    const win = window as unknown as { __ambifluxCspViolations?: string[] }
    return win.__ambifluxCspViolations ?? []
  })
  diag.cspViolations.push(...cspFromDom)
  expect(diag.pageErrors, 'Uncaught page errors').toEqual([])
  expect(diag.cspViolations, 'CSP violations').toEqual([])
  expect(diag.consoleErrors, 'Console errors').toEqual([])
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const win = window as unknown as { __ambifluxCspViolations?: string[] }
    win.__ambifluxCspViolations = []
    document.addEventListener('securitypolicyviolation', (event) => {
      win.__ambifluxCspViolations?.push(`${event.violatedDirective}:${event.blockedURI}`)
    })
  })
})

test('dark default first paint and theme switching persist across reload', async ({ page }) => {
  const diag = attachRuntimeGuards(page)

  await page.goto('/')
  const html = page.locator('html')
  await expect(html).toHaveClass(/\bdark\b/)
  await expect(html).toHaveAttribute('data-theme', 'dark')

  const themeTrigger = page.getByRole('button', { name: /Tema seçimi/i })
  await expect(themeTrigger).toBeVisible()

  // Switch to Açık (light) and verify persistence across reload
  await themeTrigger.click()
  await page.getByRole('option', { name: 'Açık' }).click()
  await expect(html).toHaveClass(/\blight\b/)
  await expect(html).toHaveAttribute('data-theme', 'light')

  await page.reload()
  await expect(html).toHaveClass(/\blight\b/)
  await expect(html).toHaveAttribute('data-theme', 'light')

  // Switch to Sistem under emulated light scheme, then back to Koyu
  await page.emulateMedia({ colorScheme: 'light' })
  await page.getByRole('button', { name: /Tema seçimi/i }).click()
  await page.getByRole('option', { name: 'Sistem' }).click()
  await expect(html).toHaveClass(/\blight\b/)
  await expect(html).toHaveAttribute('data-theme', 'light')

  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(html).toHaveClass(/\bdark\b/)
  await expect(html).toHaveAttribute('data-theme', 'dark')

  await page.getByRole('button', { name: /Tema seçimi/i }).click()
  await page.getByRole('option', { name: 'Koyu' }).click()
  await expect(html).toHaveClass(/\bdark\b/)
  await expect(html).toHaveAttribute('data-theme', 'dark')

  await page.reload()
  await expect(html).toHaveClass(/\bdark\b/)
  await expect(html).toHaveAttribute('data-theme', 'dark')

  await assertCleanRuntime(page, diag)
})

test('mocked display capture + serial port writes valid red/green Afx frames and blackout on stop', async ({ page }) => {
  const diag = attachRuntimeGuards(page)

  await page.addInitScript(() => {
    const win = window as unknown as {
      __mockSerialWrites: number[][]
      __mockSerialOpenOpts: Array<{ baudRate: number }>
      __setMockCaptureColor: (css: string) => void
      __stopMockCapturePaint: () => void
    }
    win.__mockSerialWrites = []
    win.__mockSerialOpenOpts = []

    let paintColor = '#ff0000'
    let paintTimer: number | null = null

    const mockPort = {
      getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
      open: async (opts: { baudRate: number }) => {
        win.__mockSerialOpenOpts.push(opts)
      },
      close: async () => {},
      setSignals: async () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      writable: new WritableStream<Uint8Array>({
        write (chunk) {
          win.__mockSerialWrites.push(Array.from(chunk))
        }
      })
    }

    Object.defineProperty(navigator, 'serial', {
      configurable: true,
      value: {
        getPorts: async () => [],
        requestPort: async () => mockPort,
        addEventListener: () => {},
        removeEventListener: () => {}
      }
    })

    const canvas = document.createElement('canvas')
    canvas.width = 128
    canvas.height = 72
    const ctx = canvas.getContext('2d')!
    const draw = () => {
      ctx.fillStyle = paintColor
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }

    win.__setMockCaptureColor = (css: string) => {
      paintColor = css
      draw()
    }
    win.__stopMockCapturePaint = () => {
      if (paintTimer !== null) {
        clearInterval(paintTimer)
        paintTimer = null
      }
    }

    const mockMediaDevices = navigator.mediaDevices ?? ({} as MediaDevices)
    Object.defineProperty(mockMediaDevices, 'getDisplayMedia', {
      configurable: true,
      value: async () => {
        draw()
        if (paintTimer !== null) clearInterval(paintTimer)
        paintTimer = window.setInterval(draw, 33)
        const stream = canvas.captureStream(30)
        const track = stream.getVideoTracks()[0]
        if (track !== undefined) {
          const origStop = track.stop.bind(track)
          track.stop = () => {
            win.__stopMockCapturePaint()
            origStop()
          }
        }
        return stream
      }
    })
    if (!navigator.mediaDevices) {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: mockMediaDevices
      })
    }
  })

  await page.goto('/')

  // Wait for deferred DeviceCard to mount and connect mocked USB serial port
  const connectBtn = page.getByRole('button', { name: 'Arduino Bağla (USB)' })
  await connectBtn.scrollIntoViewIfNeeded()
  await connectBtn.click()
  await expect(page.getByText(/Bağlı: Espressif/)).toBeVisible()

  // Start browser display capture
  const startCaptureBtn = page.getByRole('button', { name: 'Ekrandan Yakala (Tarayıcı)' }).first()
  await startCaptureBtn.click()
  const stopCaptureBtn = page.getByRole('button', { name: 'Yakalamayı Durdur' }).first()
  await expect(stopCaptureBtn).toBeVisible()

  // Wait until at least one valid red Afx frame arrives over mocked serial
  await expect.poll(async () => {
    const writes = await page.evaluate(() => {
      return (window as unknown as { __mockSerialWrites: number[][] }).__mockSerialWrites
    })
    const parser = new FrameParser()
    for (const chunk of writes) {
      const frames = parser.push(new Uint8Array(chunk))
      for (const frame of frames) {
        if (frame.kind !== 'Afx' || frame.count !== 108) continue
        const r = ((frame.payload[0] ?? 0) << 8) | (frame.payload[1] ?? 0)
        const g = ((frame.payload[2] ?? 0) << 8) | (frame.payload[3] ?? 0)
        const b = ((frame.payload[4] ?? 0) << 8) | (frame.payload[5] ?? 0)
        if (r > 10_000 && r > g * 3 && r > b * 3) return true
      }
    }
    return false
  }, { timeout: 10_000 }).toBe(true)

  // Paint solid green and verify valid green Afx frame arrives
  await page.evaluate(() => {
    (window as unknown as { __setMockCaptureColor: (css: string) => void }).__setMockCaptureColor('#00ff00')
  })

  await expect.poll(async () => {
    const writes = await page.evaluate(() => {
      return (window as unknown as { __mockSerialWrites: number[][] }).__mockSerialWrites
    })
    const parser = new FrameParser()
    for (const chunk of writes) {
      const frames = parser.push(new Uint8Array(chunk))
      for (const frame of frames) {
        if (frame.kind !== 'Afx' || frame.count !== 108) continue
        const r = ((frame.payload[0] ?? 0) << 8) | (frame.payload[1] ?? 0)
        const g = ((frame.payload[2] ?? 0) << 8) | (frame.payload[3] ?? 0)
        const b = ((frame.payload[4] ?? 0) << 8) | (frame.payload[5] ?? 0)
        if (g > 10_000 && g > r * 3 && g > b * 3) return true
      }
    }
    return false
  }, { timeout: 10_000 }).toBe(true)

  // Wait past one 921600-baud wire pacing window so stop blackout frame is never paced
  await page.waitForTimeout(30)
  await stopCaptureBtn.click()
  await expect(page.getByRole('button', { name: 'Ekrandan Yakala (Tarayıcı)' }).first()).toBeVisible()

  // Verify final frame is a valid blackout Afx frame (all-zero payload) and zero parser errors
  await expect.poll(async () => {
    const writes = await page.evaluate(() => {
      return (window as unknown as { __mockSerialWrites: number[][] }).__mockSerialWrites
    })
    if (writes.length === 0) return false
    const last = new Uint8Array(writes[writes.length - 1]!)
    if (last.length !== HEADER_SIZE + 108 * 6 + TRAILER_SIZE) return false
    if (last[0] !== 0x41 || last[1] !== 0x66 || last[2] !== 0x78) return false
    const hi = last[3]!
    const lo = last[4]!
    if (last[5] !== (hi ^ lo ^ 0x55)) return false
    const payload = last.subarray(HEADER_SIZE, HEADER_SIZE + 108 * 6)
    const trailer = Array.from(last.subarray(HEADER_SIZE + 108 * 6))
    const expectedTrailer = fletcherAwa(payload)
    if (
      trailer[0] !== expectedTrailer[0] ||
      trailer[1] !== expectedTrailer[1] ||
      trailer[2] !== expectedTrailer[2]
    ) {
      return false
    }
    return payload.every((byte) => byte === 0)
  }, { timeout: 5_000 }).toBe(true)

  const summary = await page.evaluate(() => {
    const win = window as unknown as {
      __mockSerialWrites: number[][]
      __mockSerialOpenOpts: Array<{ baudRate: number }>
    }
    return { writes: win.__mockSerialWrites, openOpts: win.__mockSerialOpenOpts }
  })
  expect(summary.openOpts[0]?.baudRate).toBe(921600)

  const parser = new FrameParser({ maxLeds: 108 })
  for (const chunk of summary.writes) {
    parser.push(new Uint8Array(chunk))
  }
  expect(parser.stats.frames).toBeGreaterThanOrEqual(3)
  expect(parser.stats.badChecksum).toBe(0)
  expect(parser.stats.countMismatch).toBe(0)

  await assertCleanRuntime(page, diag)
})

test('profile preset save and JSON export/import smoke check', async ({ page }) => {
  const diag = attachRuntimeGuards(page)

  // Force pickJsonFile() through the standard <input type="file"> path so Playwright filechooser handles it
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showOpenFilePicker', {
      configurable: true,
      value: undefined
    })
  })

  await page.goto('/')

  const presetInput = page.getByPlaceholder('Örn. Oyun 27 inç')
  await presetInput.scrollIntoViewIfNeeded()
  await expect(presetInput).toBeVisible()

  await presetInput.fill('E2E Test Profili')
  await page.getByRole('button', { name: 'Kaydet' }).click()
  await expect(page.getByText('"E2E Test Profili" bu tarayıcıya kaydedildi.')).toBeVisible()

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Dışa aktar (JSON)' }).click()
  ])
  const downloadPath = await download.path()
  expect(downloadPath).toBeTruthy()
  const exportedRaw = fs.readFileSync(downloadPath!, 'utf8')
  const exportedDoc = JSON.parse(exportedRaw) as {
    version: number
    presets: Array<{ id?: string; name: string; version: number; config: Record<string, unknown> }>
  }
  expect(exportedDoc.version).toBe(2)
  expect(exportedDoc.presets.some((p) => p.name === 'E2E Test Profili')).toBe(true)

  // Modify the exported JSON with a new preset and import it back
  const importPayload = JSON.stringify({
    version: 2,
    exportedAt: new Date().toISOString(),
    presets: [
      {
        name: 'İçe Aktarılan E2E Profili',
        version: 2,
        config: exportedDoc.presets[0]!.config
      }
    ]
  })

  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'İçe aktar (JSON)' }).click()
  ])
  await chooser.setFiles({
    name: 'ambiflux-e2e-import.json',
    mimeType: 'application/json',
    buffer: Buffer.from(importPayload, 'utf8')
  })

  await expect(page.getByText(/1 profil "ambiflux-e2e-import\.json" dosyasından aktarıldı\./)).toBeVisible()

  const storedPresets = await page.evaluate(() => localStorage.getItem('ambiflux.presets') ?? '')
  expect(storedPresets).toContain('E2E Test Profili')
  expect(storedPresets).toContain('İçe Aktarılan E2E Profili')

  await assertCleanRuntime(page, diag)
})

test('ambient effect selector and live NPU diagnostic readout smoke check', async ({ page }) => {
  const diag = attachRuntimeGuards(page)

  await page.goto('/')

  // Live NPU diagnostic readout presence & format check
  const npuReadout = page.getByTestId('npu-diagnostic-readout')
  await expect(npuReadout).toBeVisible()
  await expect(npuReadout).toContainText(/(webnn-npu|wasm|sezgisel)/)
  await expect(npuReadout).toContainText(/\d+(\.\d+)?\s*ms/)

  // Probe Sahne uyarlama (NPU) -> Otomatik (NPU) to verify worker ready telemetry
  const adaptiveTrigger = page.getByRole('button', { name: /Sahne uyarlama \(NPU\)/i })
  await adaptiveTrigger.click()
  await page.getByRole('option', { name: 'Otomatik (NPU)' }).click()
  await expect(npuReadout).toContainText(/WebNN NPU: (hazır|yok)/)

  // Select Nefes ambient effect
  const effectTrigger = page.getByRole('button', { name: /Ortam efekti/i })
  await effectTrigger.click()
  await page.getByRole('option', { name: 'Nefes' }).click()
  await expect(page.getByText(/Ortam efekti · \d+ fps/)).toBeVisible()

  // Switch to Gökkuşağı ambient effect
  await page.getByRole('button', { name: /Ortam efekti/i }).click()
  await page.getByRole('option', { name: 'Gökkuşağı' }).click()
  await expect(page.getByText(/Ortam efekti · \d+ fps/)).toBeVisible()

  // Turn off ambient effect
  await page.getByRole('button', { name: /Ortam efekti/i }).click()
  await page.getByRole('option', { name: 'Kapalı' }).click()

  await assertCleanRuntime(page, diag)
})

test('LED start position and direction calibration wizard smoke check', async ({ page }) => {
  const diag = attachRuntimeGuards(page)

  await page.goto('/')

  // Switch across all 3 HeroUI Tabs and open the LED Sihirbazı ve Yerleşim tab
  await page.getByRole('tab', { name: 'Gelişmiş ve Renk' }).click()
  await expect(page.getByText('Ekran kırpma alanı (Crop)')).toBeVisible()

  await page.getByRole('tab', { name: 'LED Sihirbazı ve Yerleşim' }).click()
  await expect(page.getByText('Kolay Başlangıç ve Yön Sihirbazı')).toBeVisible()

  // Apply monitor size/density LED calculator preset (default 27" + 60 LED/m)
  await page.getByRole('button', { name: 'Kenar sayılarını doldur' }).click()
  await expect(page.getByText(/Hesaplanan yerleşim: Üst \d+, Sağ \d+/)).toBeVisible()

  // Activate Marker (İşaretçi) mode and verify legend + front-view overlay in SVG
  await page.getByRole('button', { name: 'İşaretçi (0→1→2)' }).click()
  await expect(page.getByText('Beyaz = LED 0 · Yeşil = 1–3 · Kırmızı = 4–6 · Mavi = Son LED')).toBeVisible()
  await expect(page.getByText('Önden bakış (ekrana bakarken)')).toBeVisible()

  // Switch to 4 Kenar rengi mode
  await page.getByRole('button', { name: '4 Kenar rengi' }).click()
  await expect(page.getByText(/Üst = Kırmızı · Sağ = Yeşil · Alt = Mavi · Sol = Sarı/)).toBeVisible()

  // Apply Bottom-center quick preset -> sağ alt · Saat yönünde ↻ · kaydırma 16 (33 bottom LEDs / 2)
  await page.getByRole('button', { name: 'Alt orta' }).click()
  await expect(page.getByText('sağ alt · Saat yönünde ↻ · kaydırma 16')).toBeVisible()

  // Reverse direction while keeping physical LED 0
  await page.getByRole('button', { name: 'Yönü ters çevir (↻ ↔ ↺)' }).click()
  await expect(page.getByText(/Saat yönü tersi ↺/)).toBeVisible()

  // Mirror rear mount (left <-> right)
  await page.getByRole('button', { name: 'Arkadan montaj yaptım (Sol ↔ Sağ)' }).click()
  await expect(page.getByText(/sol alt · Saat yönünde ↻/)).toBeVisible()

  // Return calibration test mode to Kapalı and switch back to Canlı ve Sahne tab
  await page.getByRole('button', { name: 'Kapalı', exact: true }).click()
  await page.getByRole('tab', { name: 'Canlı ve Sahne' }).click()
  await expect(page.getByTestId('npu-diagnostic-readout')).toBeVisible()

  await assertCleanRuntime(page, diag)
})
