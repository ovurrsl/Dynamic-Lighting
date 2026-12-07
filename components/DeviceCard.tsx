'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Button, Card, Label, ListBox, ProgressBar, Select, Surface, toast } from '@heroui/react'

import type { BrowserCapabilities } from '#lib/capabilities'
import { canStartCaptureOwner } from '#lib/capture-ownership'
import { fetchStatus, probeExtension, startExtensionCapture, stopEngine, type ExtensionProbe } from '#lib/extension-client'
import type { EngineState, EngineStats } from '#lib/extension/messages'
import type { LocalFirmwareManifestResult } from '#lib/firmware-flasher'
import type { DirectSerialSnapshot } from '#lib/web-serial'

const STATE_LABEL: Record<EngineState, string> = {
  idle: 'Beklemede',
  starting: 'Başlıyor',
  running: 'Çalışıyor',
  error: 'Hata'
}

const LINK_LABEL = {
  none: 'bağlı değil',
  loopback: 'cihazsız (loopback)',
  port: 'seri port'
} as const

const POLL_IDLE_MS = 1000
const POLL_RUNNING_MS = 150
const MAX_MISSED_POLLS = 3

const fmt = (n: number, digits = 1): string => (Number.isFinite(n) ? n.toFixed(digits) : '–')

export interface DeviceStatusSnapshot {
  probe: ExtensionProbe | null
  state: EngineState
  stats: EngineStats | null
  version: string
}

/**
 * The live view of the engine. Polls the extension once a second while the
 * page is visible and the extension answers; the numbers are the four counters
 * the plan asks for, shown apart because they fail apart. A missing extension
 * is shown as missing.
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
  onExtensionCaptureStarted,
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
  onExtensionCaptureStarted?: () => void
  onFirmwareFlashingChange?: (flashing: boolean) => void
} = {}) {
  const [probe, setProbe] = useState<ExtensionProbe | null>(null)
  const [stats, setStats] = useState<EngineStats | null>(null)
  const [state, setState] = useState<EngineState>('idle')
  const [version, setVersion] = useState<string>('')
  const [isStartingExt, setIsStartingExt] = useState(false)
  const [isStopping, setIsStopping] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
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
  const pollTickRef = useRef<(() => Promise<void>) | null>(null)

  useEffect(() => {
    statusCallbackRef.current?.({ probe, state, stats, version })
  }, [probe, state, stats, version])

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const reprobe = useCallback(() => {
    setProbe(null)
    setActionError(null)
    void probeExtension().then((result) => {
      if (!mountedRef.current) return
      if (result.available) {
        setVersion(result.version)
        setState(result.state)
      }
      setProbe(result)
    })
  }, [])

  useEffect(() => { reprobe() }, [reprobe])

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

  useEffect(() => {
    if (probe?.available !== true) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let inFlight = false
    let misses = 0

    const clearTimer = () => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
    }

    const scheduleNext = (nextState: EngineState) => {
      clearTimer()
      if (cancelled || document.hidden) return
      const delay = nextState === 'running' ? POLL_RUNNING_MS : POLL_IDLE_MS
      timer = setTimeout(() => { void tick() }, delay)
    }

    const tick = async (): Promise<void> => {
      if (cancelled || inFlight || document.hidden) return
      inFlight = true
      const status = await fetchStatus()
      inFlight = false
      if (cancelled) return

      if (status === null) {
        misses += 1
        if (misses >= MAX_MISSED_POLLS) {
          setProbe({ available: false, reason: 'not-installed', detail: 'eklenti yanıt vermiyor' })
          return
        }
        scheduleNext('idle')
        return
      }

      misses = 0
      setStats(status.stats)
      setState(status.state)
      setVersion(status.version)
      if (status.state !== 'running') setActionError(null)
      scheduleNext(status.state)
    }

    pollTickRef.current = tick

    const handleVisibilityChange = () => {
      if (document.hidden) {
        clearTimer()
      } else {
        clearTimer()
        void tick()
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    if (!document.hidden) void tick()

    return () => {
      cancelled = true
      pollTickRef.current = null
      clearTimer()
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [probe])

  const handleStartExtension = useCallback(async () => {
    setActionError(null)
    const ownership = canStartCaptureOwner(
      { pageActive: browserCaptureRunning, extensionActive: state === 'running' || state === 'starting' },
      'extension'
    )
    if (!ownership.ok) {
      setActionError(ownership.message)
      return
    }
    setIsStartingExt(true)
    const result = await startExtensionCapture()
    if (!mountedRef.current) return
    setIsStartingExt(false)
    if (result.ok) {
      onExtensionCaptureStarted?.()
      void pollTickRef.current?.()
      return
    }
    if (!result.cancelled) {
      setActionError(result.error ?? 'Eklenti ekran yakalamayı başlatamadı.')
    }
  }, [browserCaptureRunning, onExtensionCaptureStarted, state])

  const handleStop = useCallback(async () => {
    setActionError(null)
    setIsStopping(true)
    const ok = await stopEngine()
    if (!mountedRef.current) return
    setIsStopping(false)
    if (!ok) {
      setActionError('Motor durdurulamadı. Eklenti yanıt vermedi.')
    }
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
        extensionLinkMode: stats?.link.mode ?? null,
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
  }, [onDisconnectSerial, stats?.link.mode])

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

  const extensionActive = probe?.available === true && (state === 'running' || state === 'starting')
  const extensionUsingPort = stats?.link.mode === 'port'
  const serialSupported = directSerial?.supported ?? (typeof navigator !== 'undefined' && 'serial' in navigator)
  const touchSized = capabilities?.isTouchPreferred === true
  const btnSize = touchSized ? 'md' : 'sm'
  const btnTouchClass = touchSized ? 'min-h-11' : undefined
  const hideUsbConnect = capabilities !== null && !capabilities.webSerial && !directSerial?.connected
  const hideBrowserCapture = capabilities !== null && !capabilities.displayMedia && !browserCaptureRunning
  const displayVersion = version !== '' ? version : (probe?.available ? probe.version : '')

  return (
    <Card variant="default">
      <Card.Header>
        <Card.Title render={(props) => <h2 {...props} />}>Cihaz</Card.Title>
        <Card.Description>
          Yakalama ve seri port tarayıcı eklentisinde çalışıyor; bu kart eklentiden okur.
        </Card.Description>
      </Card.Header>
      <Card.Content className="flex flex-col gap-4">
        {probe === null && <p className="text-sm text-muted">Eklenti aranıyor…</p>}

        {probe?.available === false && (
          <Alert status="warning">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>
                {probe.reason === 'no-runtime' ? 'Tarayıcı desteği yok' : 'Eklenti bulunamadı'}
              </Alert.Title>
              <Alert.Description className="flex flex-col gap-1">
                <span>
                  {probe.reason === 'no-runtime'
                    ? 'Bu tarayıcı eklenti mesajlaşmasını desteklemiyor (Chromium gerekir) ya da bu adres eklentinin izin listesinde değil.'
                    : 'Eklenti bulunamadı. Yüklüyse Chrome\'da chrome://extensions altında etkin olduğundan emin olun.'}
                </span>
                {probe.reason === 'not-installed' && probe.detail !== undefined && probe.detail.length > 0 && (
                  <span className="font-mono text-xs opacity-80">Ayrıntı: {probe.detail}</span>
                )}
              </Alert.Description>
              <div className="mt-2">
                <Button size="sm" variant="secondary" onPress={reprobe}>Yeniden dene</Button>
              </div>
            </Alert.Content>
          </Alert>
        )}

        {probe?.available === true && (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <span className="rounded-full bg-background/60 px-3 py-1 text-sm">
                {STATE_LABEL[state]}
              </span>
              <span className="text-xs text-muted">eklenti v{displayVersion}</span>
              {state !== 'running' && (
                <Button
                  className={btnTouchClass}
                  isDisabled={browserCaptureRunning}
                  isPending={isStartingExt}
                  size={btnSize}
                  variant="primary"
                  onPress={() => { void handleStartExtension() }}
                >
                  Eklentiyle Yakala
                </Button>
              )}
              {state === 'running' && (
                <Button
                  isPending={isStopping}
                  size="sm"
                  variant="secondary"
                  onPress={() => { void handleStop() }}
                >
                  Durdur
                </Button>
              )}
            </div>

            {stats?.link.mode === 'port' && directSerial?.connected === true && (
              <Alert role="alert" status="warning">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Title>COM port çakışması</Alert.Title>
                  <Alert.Description>
                    Hem eklenti ({stats.link.port ?? 'seri port'}) hem de Doğrudan USB ({directSerial.portLabel ?? 'seri port'})
                    aynı anda seri port kullanıyor. İkisi aynı portu paylaşamaz; birini kapatın.
                  </Alert.Description>
                </Alert.Content>
              </Alert>
            )}

            {actionError !== null && (
              <Alert role="alert" status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Title>İşlem başarısız</Alert.Title>
                  <Alert.Description>{actionError}</Alert.Description>
                </Alert.Content>
              </Alert>
            )}

            {stats?.error !== undefined && (
              <Alert role="alert" status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Title>Motor hatası</Alert.Title>
                  <Alert.Description>{stats.error}</Alert.Description>
                </Alert.Content>
              </Alert>
            )}

            {stats !== null && (
              <Surface className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-xl p-3 font-mono text-xs sm:grid-cols-3" variant="secondary">
                <Stat label="teslim edilen" value={`${fmt(stats.deliveredFps)} fps`} />
                <Stat label="varış p50 / p99" value={`${fmt(stats.interArrivalMs.p50)} / ${fmt(stats.interArrivalMs.p99)} ms`} />
                <Stat label="çıkış" value={`${fmt(stats.outputFps)} fps`} />
                <Stat label="yakalama boşluğu" value={String(stats.captureGaps)} />
                <Stat label="hat düşüşü" value={String(stats.pipelineDrops)} />
                <Stat label="seri düşüşü" value={String(stats.link.dropped)} />
                <Stat label="işleme p50 / p99" value={`${fmt(stats.processMs.p50, 2)} / ${fmt(stats.processMs.p99, 2)} ms`} />
                <Stat label="bağlantı" value={LINK_LABEL[stats.link.mode] + (stats.link.port !== undefined ? ` ${stats.link.port}` : '')} />
                <Stat
                  label="kenar"
                  value={stats.border.unknown ? 'bilinmiyor' : `${stats.border.topBottom} / ${stats.border.leftRight} px`}
                />
                {stats.link.mode === 'loopback' && (
                  <Stat label="kabul / ret" value={`${stats.link.accepted} / ${stats.link.rejected}`} />
                )}
                {stats.source !== undefined && (
                  <Stat label="kaynak" value={`${stats.source.width}×${stats.source.height}`} />
                )}
              </Surface>
            )}

            <p className="text-xs text-muted">
              &quot;Eklentiyle Yakala&quot; ile doğrudan bu sayfadan veya araç çubuğundaki eklenti simgesinden
              ekran paylaşımı başlatabilirsiniz; seçim Chrome oturumu boyunca geçerlidir.
              Seri port eklenti penceresinden eşleştirilir; port yoksa motor cihazsız modda çalışır.
              DRM korumalı içerik (Netflix, Prime, Disney+) yakalamada siyah gelir; bu bir tarayıcı sınırıdır.
            </p>
          </>
        )}

        {directSerial !== undefined && (
          <Surface className="flex flex-col gap-3 rounded-xl border border-border/60 p-4" variant="secondary">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-medium">Doğrudan USB (Web Serial)</h3>
                <p className="text-xs text-muted">
                  Eklenti yüklü olmasa da Arduino Nano R4 veya ESP32 kartını doğrudan bu sayfadan bağlayıp renk gönderebilirsiniz.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onToggleBrowserCapture !== undefined && !hideBrowserCapture && (
                  <Button
                    className={btnTouchClass}
                    isDisabled={!browserCaptureRunning && (!browserCaptureSupported || extensionActive)}
                    size={btnSize}
                    variant={browserCaptureRunning ? 'danger-soft' : 'secondary'}
                    onPress={onToggleBrowserCapture}
                  >
                    {browserCaptureRunning ? 'Yakalamayı Durdur' : 'Ekrandan Yakala (Tarayıcı)'}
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

          {extensionUsingPort && (
            <Alert role="alert" status="warning">
              <Alert.Indicator />
              <Alert.Content>
                <Alert.Title>Eklenti seri portu kullanıyor</Alert.Title>
                <Alert.Description>
                  Firmware yüklemeden önce eklenti yakalamasını durdurun; eklenti ve yükleyici aynı COM portunu paylaşamaz.
                </Alert.Description>
              </Alert.Content>
            </Alert>
          )}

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
                isDisabled={flashing || !serialSupported || extensionUsingPort}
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
              isDisabled={flashing || !serialSupported || extensionUsingPort}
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

function Stat ({ label, value }: { label: string, value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-muted">{label}</span>
      <span className="text-right">{value}</span>
    </div>
  )
}
