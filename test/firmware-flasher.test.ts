import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  checkLocalFirmwareManifest,
  fetchManifestFirmwareImages,
  flashEsp32Firmware,
  parseFirmwareBinary
} from '#lib/firmware-flasher'

test('firmware-flasher imports esptool-js dynamically only and never uses static import', () => {
  const src = readFileSync(new URL('../lib/firmware-flasher.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /^\s*import\s+.*from\s+['"]esptool-js['"]/m)
  assert.match(src, /await import\(['"]esptool-js['"]\)/)
})

test('checkLocalFirmwareManifest probes same-origin manifest and handles 404 or valid manifest', async () => {
  const missing = await checkLocalFirmwareManifest(
    '/firmware/manifest.json',
    async () => new Response(null, { status: 404 })
  )
  assert.deepEqual(missing, { available: false, reason: 'no-bundled-binary' })

  const external = await checkLocalFirmwareManifest(
    'https://evil.example.com/manifest.json',
    async () => { throw new Error('must not fetch external URL') }
  )
  assert.deepEqual(external, { available: false, reason: 'no-bundled-binary' })

  const maliciousPaths = [
    '//evil.com/fw.bin',
    '/firmware/../../secret.bin',
    '/../secret.bin',
    '/firmware/%2e%2e/secret.bin',
    '/firmware/..\\secret.bin'
  ]
  for (const badPath of maliciousPaths) {
    const badManifestUrl = await checkLocalFirmwareManifest(
      badPath,
      async () => { throw new Error(`must not fetch bad manifest URL ${badPath}`) }
    )
    assert.deepEqual(badManifestUrl, { available: false, reason: 'no-bundled-binary' })

    const badPartManifest = await checkLocalFirmwareManifest(
      '/firmware/manifest.json',
      async () => new Response(JSON.stringify({
        version: '0.1.0',
        board: 'esp32s3',
        parts: [{ path: badPath, offset: 0 }]
      }), { status: 200 })
    )
    assert.deepEqual(badPartManifest, { available: false, reason: 'invalid-manifest' })

    await assert.rejects(
      () => fetchManifestFirmwareImages(
        {
          version: '0.1.0',
          board: 'esp32s3',
          parts: [{ path: badPath, offset: 0 }]
        },
        async () => { throw new Error(`must not fetch bad part path ${badPath}`) }
      ),
      /Güvensiz/i
    )
  }

  const valid = await checkLocalFirmwareManifest(
    '/firmware/manifest.json',
    async () => new Response(JSON.stringify({
      version: '0.1.0',
      board: 'esp32s3',
      parts: [{ path: '/firmware/ambiflux-esp32s3.bin', offset: 0 }]
    }), { status: 200 })
  )
  assert.equal(valid.available, true)
  if (valid.available) {
    assert.equal(valid.manifest.board, 'esp32s3')
    assert.equal(valid.manifest.parts[0]?.offset, 0)
    const imgs = await fetchManifestFirmwareImages(valid.manifest, async () =>
      new Response(new Uint8Array([0xe9, 0x01, 0x02, 0x03]), { status: 200 })
    )
    assert.equal(imgs.length, 1)
    assert.equal(imgs[0]?.address, 0)
    assert.equal(imgs[0]?.data.length, 4)
  }
})

test('parseFirmwareBinary rejects empty, oversized, and negative-offset inputs', () => {
  assert.throws(() => parseFirmwareBinary(new Uint8Array(0), 'empty.bin', 0), /boş/i)
  assert.throws(() => parseFirmwareBinary(new Uint8Array(16 * 1024 * 1024 + 1), 'big.bin', 0), /16 MiB/i)
  assert.throws(() => parseFirmwareBinary(new Uint8Array([1, 2]), 'app.bin', -1), /adres/i)
  const img = parseFirmwareBinary(new Uint8Array([0xe9, 0x00]), 'app.bin', 0x10000)
  assert.equal(img.name, 'app.bin')
  assert.equal(img.address, 0x10000)
})

test('flashEsp32Firmware disconnects serial link, reports progress, resets chip, and cleans up on error', async () => {
  let disconnected = false
  let cleanedUp = false
  const busyEvents: boolean[] = []
  const progressEvents: Array<{ pct: number; stage: string }> = []
  const logs: string[] = []
  let writtenOptions: unknown = null

  // Blocks when extension holds serial port
  await assert.rejects(
    () => flashEsp32Firmware({
      extensionLinkMode: 'port',
      images: [parseFirmwareBinary(new Uint8Array([1, 2, 3, 4]), 'fw.bin', 0)]
    }),
    /Eklenti/i
  )

  const res = await flashEsp32Firmware({
    port: {} as SerialPort,
    images: [parseFirmwareBinary(new Uint8Array([1, 2, 3, 4]), 'fw.bin', 0x10000)],
    disconnectSerialLink: async () => { disconnected = true },
    onBusyChange: (b) => { busyEvents.push(b) },
    onProgress: (pct, stage) => { progressEvents.push({ pct, stage }) },
    onLog: (line) => { logs.push(line) },
    createLoader: async ({ terminal }) => ({
      loader: {
        main: async () => {
          terminal.writeLine('Chip is ESP32-S3')
          return 'ESP32-S3'
        },
        writeFlash: async (opts) => {
          writtenOptions = opts
          opts.reportProgress?.(0, 2, 4)
          opts.reportProgress?.(0, 4, 4)
        },
        after: async () => {}
      },
      cleanup: async () => { cleanedUp = true }
    })
  })

  assert.equal(res.ok, true)
  assert.equal(res.chip, 'ESP32-S3')
  assert.equal(res.bytesWritten, 4)
  assert.equal(disconnected, true)
  assert.equal(cleanedUp, true)
  assert.deepEqual(busyEvents, [true, false])
  assert.equal(progressEvents[progressEvents.length - 1]?.pct, 100)
  assert.ok(logs.some((l) => l.includes('ESP32-S3')))
  assert.ok(writtenOptions !== null)

  // Cleanup still runs when writeFlash fails
  let cleanedUpOnError = false
  const busyOnError: boolean[] = []
  await assert.rejects(
    () => flashEsp32Firmware({
      port: {} as SerialPort,
      images: [parseFirmwareBinary(new Uint8Array([1, 2]), 'bad.bin', 0)],
      onBusyChange: (b) => { busyOnError.push(b) },
      createLoader: async () => ({
        loader: {
          main: async () => 'ESP32-S3',
          writeFlash: async () => { throw new Error('flash write failed') },
          after: async () => {}
        },
        cleanup: async () => { cleanedUpOnError = true }
      })
    }),
    /flash write failed/
  )
  assert.equal(cleanedUpOnError, true)
  assert.deepEqual(busyOnError, [true, false])
})
