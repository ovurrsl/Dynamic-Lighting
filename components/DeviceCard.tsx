'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Button, Card, Label, ListBox, ProgressBar, Select, Surface, toast } from '@heroui/react'

import type { BrowserCapabilities } from '#lib/capabilities'
import type { LocalFirmwareManifestResult } from '#lib/firmware-flasher'
import type { DirectSerialSnapshot } from '#lib/web-serial'

export type EngineState = 'idle' | 'starting' | 'running' | 'error'

export interface DeviceStatusSnapshot {
  probe: null
  state: EngineState
  stats: null
  version: string
}

/**
 * Direct USB (Web Serial), browser screen capture, and ESP32 firmware flasher card.
 */
export function DeviceCard ({
  onStatusChange,
  directSerial,
  onConnectSerial,
  onDisconnectSerial,
  browserCaptureRunning = false,
  browserCaptureSupported = false,
  capabilities = null,
  onToggleBrowserCapture,
  onFirmwareFlashingChange
}: {
  onStatusChange?: (status: DeviceStatusSnapshot) => void
  directSerial?: DirectSerialSnapshot
  onConnectSerial?: (requestNew?: boolean) => void
  onDisconnectSerial?: () => Promise<void> | void
  browserCaptureRunning?: boolean
  browserCaptureSupported?: boolean
  capabilities?: BrowserCapabilities | null
  onToggleBrowserCapture?: () => void
  onFirmwareFlashingChange?: (flashing: boolean) => void
} = {}) {
  const [manifestResult, setManifestResult] = useState<LocalFirmwareManifestResult | null>(null)
  const [flashOffset, setFlashOffset] = useState<'0' | '65536'>('0')
  const [flashing, setFlashing] = useState(false)
  const [flashProgress, setFlashProgress] = useState<{ pct: number; stage: string } | null>(null)
  const [flashError, setFlashError] = useState<string | null>(null)
  const [flashSuccess, setFlashSuccess] = useState<string | null>(null)
  const [flashLogs, setFlashLogs] = useState<string[]>([])
  const mountedRef = useRef(true)
  const statusCallbackRef = useRef(onStatusChange)
  statusCallbackRef.current = onStatusChange
  const flashingCallbackRef = useRef(onFirmwareFlashingChange)
  flashingCallbackRef.current = onFirmwareFlashingChange

  useEffect(() => {
    statusCallbackRef.current?.({
      probe: null,
      state: browserCaptureRunning ? 'running' : 'idle',
      stats: null,
      version: ''
    })
  }, [browserCaptureRunning])

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  useEffect(() => {
    let cancelled = false
    void import('#lib/firmware-flasher')
      .then(({ checkLocalFirmwareManifest }) => checkLocalFirmwareManifest('/firmware/manifest.json'))
      .then((res) => {
        if (!cancelled && mountedRef.current) {
          setManifestResult(res)
        }
      })
      .catch(() => {
        if (!cancelled && mountedRef.current) {
          setManifestResult({ available: false, reason: 'no-bundled-binary' })
        }
      })
    return () => { cancelled = true }
  }, [])

  const runFlashImages = useCallback(async (images: Array<{ name: string; data: Uint8Array; address: number }>) => {
    setFlashError(null)
    setFlashSuccess(null)
    setFlashLogs([])
    setFlashProgress({ pct: 0, stage: 'Hazırlanıyor' })
    setFlashing(true)
    flashingCallbackRef.current?.(true)
    try {
      const { flashEsp32Firmware } = await import('#lib/firmware-flasher')
      const result = await flashEsp32Firmware({
        images,
        extensionLinkMode: null,
        disconnectSerialLink: async () => {
          await onDisconnectSerial?.()
        },
        onProgress: (pct, stage) => {
          if (mountedRef.current) setFlashProgress({ pct, stage })
        },
        onLog: (line) => {
          if (mountedRef.current) {
            setFlashLogs((prev) => [...prev.slice(-7), line])
          }
        },
        onBusyChange: (busy) => {
          flashingCallbackRef.current?.(busy)
        }
      })
      if (!mountedRef.current) return
      const summary = `${result.chip} kartına ${result.bytesWritten.toLocaleString('tr-TR')} bayt yazıldı.`
      setFlashSuccess(summary)
      toast.success('Firmware yüklendi', { description: summary })
    } catch (error) {
      if (!mountedRef.current) return
      const message = error instanceof Error ? error.message : String(error)
      setFlashError(message)
      toast.danger('Firmware yüklenemedi', { description: message })
    } finally {
      flashingCallbackRef.current?.(false)
      if (mountedRef.current) setFlashing(false)
    }
  }, [onDisconnectSerial])

  const handleFlashLocalBin = useCallback(async () => {
    setFlashError(null)
    setFlashSuccess(null)
    try {
      const { pickBinaryFile } = await import('#lib/file-picker')
      const picked = await pickBinaryFile('.bin,application/octet-stream')
      if (picked === null || !mountedRef.current) return
      const { parseFirmwareBinary } = await import('#lib/firmware-flasher')
      const offset = Number(flashOffset)
      const image = parseFirmwareBinary(picked.bytes, picked.name, offset)
      await runFlashImages([image])
    } catch (error) {
      if (!mountedRef.current) return
      const message = error instanceof Error ? error.message : String(error)
      setFlashError(message)
      toast.danger('Firmware dosyası okunamadı', { description: message })
    }
  }, [flashOffset, runFlashImages])

  const handleFlashManifest = useCallback(async () => {
    if (manifestResult?.available !== true) return
    setFlashError(null)
    setFlashSuccess(null)
    setFlashing(true)
    try {
      const { fetchManifestFirmwareImages } = await import('#lib/firmware-flasher')
      const images = await fetchManifestFirmwareImages(manifestResult.manifest)
      if (!mountedRef.current) return
      await runFlashImages(images)
    } catch (error) {
      if (!mountedRef.current) return
      const message = error instanceof Error ? error.message : String(error)
      setFlashError(message)
      setFlashing(false)
      toast.danger('Hazır firmware indirilemedi', { description: message })
    }
  }, [manifestResult, runFlashImages])

  const serialSupported = directSerial?.supported ?? (typeof navigator !== 'undefined' && 'serial' in navigator)
  const touchSized = capabilities?.isTouchPreferred === true
  const btnSize = touchSized ? 'md' : 'sm'
  const btnTouchClass = touchSized ? 'min-h-11' : undefined
  const hideUsbConnect = capabilities !== null && !capabilities.webSerial && !directSerial?.connected
  const hideBrowserCapture = capabilities !== null && !capabilities.displayMedia && !browserCaptureRunning

  return (
    <Card variant="default">
      <Card.Header>
        <Card.Title render={(props) => <h2 {...props} />}>Cihaz</Card.Title>
        <Card.Description>
          Arduino veya ESP32 kartını doğrudan Web Serial ile bağlayın, ekran yakalamayı başlatın veya firmware yükleyin.
        </Card.Description>
      </Card.Header>
      <Card.Content className="flex flex-col gap-4">
        {directSerial !== undefined && (
          <Surface className="flex flex-col gap-3 rounded-xl border border-border/60 p-4" variant="secondary">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-medium">Doğrudan USB (Web Serial)</h3>
                <p className="text-xs text-muted">
                  Arduino Nano R4 veya ESP32 kartını doğrudan bu sayfadan bağlayıp renk gönderebilirsiniz.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onToggleBrowserCapture !== undefined && !hideBrowserCapture && (
                  <Button
                    className={btnTouchClass}
                    isDisabled={!browserCaptureRunning && !browserCaptureSupported}
                    size={btnSize}
                    variant={browserCaptureRunning ? 'danger-soft' : 'secondary'}
                    onPress={onToggleBrowserCapture}
                  >
                    {browserCaptureRunning ? 'Yakalamayı Durdur' : 'Ekrandan Yakala'}
                  </Button>
                )}
                {directSerial.connected
                  ? (
                    <Button
                      className={btnTouchClass}
                      size={btnSize}
                      variant="secondary"
                      onPress={() => onDisconnectSerial?.()}
                    >
                      Bağlantıyı kes
                    </Button>
                    )
                  : (!hideUsbConnect && (
                    <Button
                      className={btnTouchClass}
                      isDisabled={!directSerial.supported}
                      isPending={directSerial.connecting}
                      size={btnSize}
                      variant="primary"
                      onPress={() => onConnectSerial?.(true)}
                    >
                      Arduino Bağla (USB)
                    </Button>
                    ))}
              </div>
            </div>

            {!directSerial.supported && (
              <p className="text-xs text-warning">
                Bu tarayıcı Web Serial API desteklemiyor. USB bağlantısı için masaüstü Chrome veya Edge kullanın.
              </p>
            )}

            {directSerial.supported && directSerial.connected && directSerial.portLabel !== null && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full bg-success/15 px-2.5 py-0.5 text-success">
                  Bağlı: {directSerial.portLabel} · 921600 baud
                </span>
                <span className="text-muted">Renk ve parlaklık değişiklikleri doğrudan USB üzerinden gönderilir.</span>
              </div>
            )}

            {directSerial.supported && !directSerial.connected && directSerial.pairedLabels.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-muted">Eşleştirilmiş port: {directSerial.pairedLabels.join(', ')}</span>
                <Button
                  isPending={directSerial.connecting}
                  size="sm"
                  variant="secondary"
                  onPress={() => onConnectSerial?.(false)}
                >
                  Kayıtlı porta bağlan
                </Button>
              </div>
            )}

            {directSerial.error !== null && (
              <Alert role="alert" status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Title>USB bağlantı hatası</Alert.Title>
                  <Alert.Description>{directSerial.error}</Alert.Description>
                </Alert.Content>
              </Alert>
            )}

            <p className="text-xs text-muted">
              İpucu: Arduino IDE Seri Port İzleyicisi açıksa portu meşgul eder ve tarayıcıya erişim izni vermez.
              Ekran yakalama (120 FPS ambilight) için Chrome&apos;da <code>extension/dist</code> klasörünü yeniden yükleyin.
            </p>
          </Surface>
        )}

        <Surface className="flex flex-col gap-3 rounded-xl border border-border/60 p-4" variant="secondary">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-medium">ESP32-S3 firmware yükleyici</h3>
              <p className="text-xs text-muted">
                Web Serial üzerinden yerel .bin dosyasını veya varsa hazır firmware paketini ESP32-S3 kartına yükleyin.
              </p>
            </div>
            {manifestResult?.available === true && (
              <span className="rounded-full bg-success/15 px-2.5 py-0.5 text-xs text-success">
                Hazır: v{manifestResult.manifest.version} · {manifestResult.manifest.board}
              </span>
            )}
          </div>

          {manifestResult?.available === false && (
            <Alert role="status" status="accent">
              <Alert.Indicator />
              <Alert.Content>
                <Alert.Title>Hazır firmware paketi bulunamadı</Alert.Title>
                <Alert.Description>
                  Sunucuda hazır .bin paketi yok. Bilgisayarınızdan bir .bin dosyası seçip doğrudan ESP32-S3 kartına yükleyebilirsiniz.
                </Alert.Description>
              </Alert.Content>
            </Alert>
          )}

          <div className="flex flex-wrap items-end gap-3">
            <Select
              aria-label="Flash başlangıç adresi"
              className="min-w-60 flex-1"
              isDisabled={flashing}
              value={flashOffset}
              variant="secondary"
              onChange={(value) => {
                if (value === '0' || value === '65536') setFlashOffset(value)
              }}
            >
              <Label>Flash başlangıç adresi</Label>
              <Select.Trigger className="min-h-11">
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  <ListBox.Item id="0" textValue="0x0 (Birleştirilmiş ikili / merged .bin)">
                    0x0 (Birleştirilmiş ikili / merged .bin)
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                  <ListBox.Item id="65536" textValue="0x10000 (Yalnızca uygulama / app .bin)">
                    0x10000 (Yalnızca uygulama / app .bin)
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                </ListBox>
              </Select.Popover>
            </Select>

            {manifestResult?.available === true && (
              <Button
                className={btnTouchClass}
                isDisabled={flashing || !serialSupported}
                isPending={flashing}
                size={btnSize}
                variant="primary"
                onPress={() => { void handleFlashManifest() }}
              >
                Hazır firmware&apos;i yükle
              </Button>
            )}

            <Button
              className={btnTouchClass}
              isDisabled={flashing || !serialSupported}
              isPending={flashing}
              size={btnSize}
              variant={manifestResult?.available === true ? 'secondary' : 'primary'}
              onPress={() => { void handleFlashLocalBin() }}
            >
              Yerel .bin seç ve yükle
            </Button>
          </div>

          {!serialSupported && (
            <p className="text-xs text-warning">
              Bu tarayıcı Web Serial API desteklemiyor. ESP32-S3 yüklemesi için masaüstü Chrome veya Edge kullanın.
            </p>
          )}

          {flashProgress !== null && (
            <ProgressBar
              aria-label="Firmware yükleme ilerlemesi"
              color={flashError !== null ? 'danger' : flashProgress.pct >= 100 && !flashing ? 'success' : 'accent'}
              value={flashProgress.pct}
            >
              <Label>{flashProgress.stage}</Label>
              <ProgressBar.Output />
              <ProgressBar.Track>
                <ProgressBar.Fill />
              </ProgressBar.Track>
            </ProgressBar>
          )}

          {flashSuccess !== null && (
            <Alert role="status" status="success">
              <Alert.Indicator />
              <Alert.Content>
                <Alert.Title>Firmware yüklendi</Alert.Title>
                <Alert.Description>{flashSuccess}</Alert.Description>
              </Alert.Content>
            </Alert>
          )}

          {flashError !== null && (
            <Alert role="alert" status="danger">
              <Alert.Indicator />
              <Alert.Content>
                <Alert.Title>Yükleme başarısız</Alert.Title>
                <Alert.Description>{flashError}</Alert.Description>
              </Alert.Content>
            </Alert>
          )}

          {flashLogs.length > 0 && (
            <Surface className="rounded-lg p-2.5 font-mono text-xs text-muted" variant="default">
              {flashLogs.map((line, idx) => (
                <div key={idx}>{line}</div>
              ))}
            </Surface>
          )}
        </Surface>
      </Card.Content>
    </Card>
  )
}
