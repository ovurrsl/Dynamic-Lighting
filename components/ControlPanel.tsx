'use client'

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import {
  Alert,
  Button,
  Card,
  Chip,
  ColorArea,
  ColorField,
  ColorPicker,
  ColorSlider,
  ColorSwatch,
  ColorSwatchPicker,
  Label,
  Slider,
  Surface,
  Switch,
  parseColor,
  Toast,
  toast,
  type Color
} from '@heroui/react'

import { DeferredSection } from '#components/DeferredSection'
import type { DeviceStatusSnapshot } from '#components/DeviceCard'
import { LedColorPreview } from '#components/LedColorPreview'
import { PanelHero } from '#components/PanelHero'
import {
  capabilityNotice,
  detectCapabilities,
  probeWebGpuSupport,
  type BrowserCapabilities
} from '#lib/capabilities'
import { canStartCaptureOwner } from '#lib/capture-ownership'
import { srgbToLinear, toHex, toLinear16, toRgb8 } from '#lib/colour'
import {
  deleteLocalPreset,
  readLocalPresets,
  upsertLocalPreset,
  type LocalPreset
} from '#lib/local-presets'
import {
  DEFAULT_ENGINE_CONFIG,
  parseEngineConfig,
  resolveLayout,
  type EngineConfig
} from '#lib/engine/config'
import type { BrowserCapture } from '#lib/browser-capture'
import type { ColorControlMode, SolidColorCommand } from '#lib/extension/messages'
import { sendColorCommand, startExtensionCapture, stopEngine } from '#lib/extension-client'
import { clamp01 } from '#lib/light'
import { frameAspect } from '#lib/preview'
import { buildSolidAfxFrame, createDirectSerialLink, type DirectSerialSnapshot } from '#lib/web-serial'

const LocalPresetsCard = dynamic(
  () => import('#components/LocalPresetsCard').then((mod) => mod.LocalPresetsCard),
  { ssr: false, loading: () => <SectionFallback title="Profiller" /> }
)

const LayoutCard = dynamic(() => import('#components/LayoutCard').then((mod) => mod.LayoutCard), {
  ssr: false,
  loading: () => <SectionFallback title="Yerleşim" />
})

const DeviceCard = dynamic(() => import('#components/DeviceCard').then((mod) => mod.DeviceCard), {
  ssr: false,
  loading: () => <SectionFallback title="Cihaz" />
})

function SectionFallback ({ title }: { title: string }) {
  return (
    <Card className="min-h-48">
      <Card.Header>
        <Card.Title render={(props) => <h2 {...props} />}>{title}</Card.Title>
        <Card.Description>Yükleniyor.</Card.Description>
      </Card.Header>
    </Card>
  )
}

const PRESET_COLORS = [
  '#ef4444', '#f97316', '#eab308', '#22c55e',
  '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899'
]

function toLinearTuple (color: Color, brightnessPct: number): [number, number, number] {
  const { r, g, b } = toRgb8(color)
  const scale = Math.max(0, Math.min(1, brightnessPct / 100))
  return [
    clamp01(srgbToLinear(r / 255) * scale),
    clamp01(srgbToLinear(g / 255) * scale),
    clamp01(srgbToLinear(b / 255) * scale)
  ]
}

function isExtensionAbsentError (error: string): boolean {
  return error === 'no-runtime' || /receiving end does not exist|could not establish connection|eklenti yanıt vermedi/i.test(error)
}

function toPresetId (name: string): string {
  const map: Record<string, string> = {
    ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u',
    Ç: 'c', Ğ: 'g', İ: 'i', Ö: 'o', Ş: 's', Ü: 'u'
  }
  const slug = name
    .trim()
    .replace(/[çğıöşüÇĞİÖŞÜ]/g, (ch) => map[ch] ?? ch)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return slug.length > 0 ? slug : `profil-${Date.now()}`
}

/**
 * The strip lit with the chosen colour, in the geometry the CONFIGURED layout
 * describes - so this doubles as a wiring check: if the on-screen frame does not
 * match the desk, the layout is wrong, and the layout card above is where to fix
 * it. The rectangles come from `resolveLayout`, the same call the engine makes.
 */
function StripPreview ({
  config,
  color,
  brightness,
  activeMode,
  isEnabled,
  livePreviewHex
}: {
  config: EngineConfig
  color: Color
  brightness: number
  activeMode: Exclude<ColorControlMode, 'off'>
  isEnabled: boolean
  livePreviewHex: string | null
}) {
  const rects = useMemo(() => resolveLayout(config), [config])
  const useLivePreview =
    activeMode === 'capture' &&
    isEnabled &&
    livePreviewHex !== null &&
    livePreviewHex.length === rects.length * 6

  const solidCss = useMemo(() => {
    const { r, g, b } = toRgb8(color)
    const scale = brightness / 100
    const hex = (v: number) => Math.max(0, Math.min(255, Math.round(v * scale))).toString(16).padStart(2, '0')
    return `#${hex(r)}${hex(g)}${hex(b)}`
  }, [color, brightness])

  return (
    <LedColorPreview
      aspectRatio={frameAspect(config.layout)}
      colorAt={(index) => {
        if (useLivePreview && livePreviewHex !== null) {
          const off = index * 6
          return `#${livePreviewHex.slice(off, off + 6)}`
        }
        return solidCss
      }}
      label={
        brightness > 0
          ? (useLivePreview ? `${rects.length} LED canlı ekran önizlemesi` : `${rects.length} LED önizlemesi`)
          : `${rects.length} LED önizlemesi (aydınlatma kapalı)`
      }
      rects={rects}
    />
  )
}

/**
 * The panel is free. Every control is available without an account. Profiles
 * are stored in this browser.
 */
export function ControlPanel () {
  const [color, setColor] = useState<Color>(() => parseColor('#3b82f6'))
  const [brightness, setBrightness] = useState(70)
  const [isEnabled, setIsEnabled] = useState(true)
  const [activeMode, setActiveMode] = useState<Exclude<ColorControlMode, 'off'>>('capture')
  const [colorSyncNote, setColorSyncNote] = useState<{ tone: 'muted' | 'danger'; text: string } | null>(null)
  const [deviceStatus, setDeviceStatus] = useState<DeviceStatusSnapshot | null>(null)
  const directSerialLink = useMemo(() => createDirectSerialLink(), [])
  const [directSerial, setDirectSerial] = useState<DirectSerialSnapshot>(() => directSerialLink.snapshot())
  const [capabilities, setCapabilities] = useState<BrowserCapabilities | null>(null)
  const [displayCaptureSupported, setDisplayCaptureSupported] = useState(false)
  const [browserCaptureRunning, setBrowserCaptureRunning] = useState(false)
  const [browserCaptureStarting, setBrowserCaptureStarting] = useState(false)
  const [browserPreviewHex, setBrowserPreviewHex] = useState<string | null>(null)
  const [browserCaptureFps, setBrowserCaptureFps] = useState(0)
  const [extStarting, setExtStarting] = useState(false)
  const [captureError, setCaptureError] = useState<string | null>(null)
  const [repickHint, setRepickHint] = useState<string | null>(null)
  const [classifyOn, setClassifyOn] = useState(false)
  const [contentKind, setContentKind] = useState<string | null>(null)
  const classWorkerRef = useRef<Worker | null>(null)

  const mountedRef = useRef(true)
  const colorSeqRef = useRef(0)
  const brightnessThrottleRef = useRef(0)
  const browserCaptureRef = useRef<BrowserCapture | null>(null)
  const browserCaptureRunningRef = useRef(false)
  browserCaptureRunningRef.current = browserCaptureRunning
  const extensionActiveRef = useRef(false)
  extensionActiveRef.current =
    deviceStatus?.probe?.available === true &&
    (deviceStatus.state === 'running' || deviceStatus.state === 'starting')

  useEffect(() => {
    mountedRef.current = true
    const detected = detectCapabilities()
    setCapabilities(detected)
    setDisplayCaptureSupported(detected.displayMedia)
    if (detected.webGpuApi) {
      void probeWebGpuSupport().then((gpuReady) => {
        if (!mountedRef.current) return
        setCapabilities((prev) => (prev === null ? null : { ...prev, webGpuDevice: gpuReady }))
      })
    }
    const unsubscribe = directSerialLink.subscribe((snap) => {
      if (mountedRef.current) setDirectSerial(snap)
    })
    void directSerialLink.refreshPaired()
    return () => {
      mountedRef.current = false
      unsubscribe()
      browserCaptureRef.current?.stop()
      browserCaptureRef.current = null
      void directSerialLink.disconnect()
    }
  }, [directSerialLink])

  /**
   * The layout in force, as the layout card reports it: from the extension if it
   * is installed, else this browser's stored copy, else the reference rig. Held
   * here because two cards draw it and they must not disagree.
   */
  const [config, setConfig] = useState<EngineConfig>(DEFAULT_ENGINE_CONFIG as EngineConfig)
  const [draftConfig, setDraftConfig] = useState<EngineConfig>(DEFAULT_ENGINE_CONFIG as EngineConfig)
  const [externalLayoutSync, setExternalLayoutSync] = useState<{ config: EngineConfig; version: number } | null>(null)
  const syncVersionRef = useRef(0)

  const ensureBrowserCapture = useCallback(async (): Promise<BrowserCapture> => {
    if (browserCaptureRef.current !== null) return browserCaptureRef.current
    const { createBrowserCapture } = await import('#lib/browser-capture')
    if (browserCaptureRef.current !== null) return browserCaptureRef.current
    const capture = createBrowserCapture({
      config: DEFAULT_ENGINE_CONFIG as EngineConfig,
      brightness: 70,
      enabled: true,
      onWireFrame: (wireFrame) => {
        if (directSerialLink.snapshot().connected) {
          directSerialLink.sendFrame(wireFrame)
        }
      },
      onFrame: (frame) => {
        if (!mountedRef.current) return
        setBrowserPreviewHex(frame.previewHex)
        setBrowserCaptureFps(frame.fps)
      },
      onEnded: () => {
        if (!mountedRef.current) return
        setBrowserCaptureRunning(false)
        setBrowserPreviewHex(null)
        setBrowserCaptureFps(0)
      },
      onError: (err) => {
        if (!mountedRef.current) return
        setBrowserCaptureRunning(false)
        setBrowserPreviewHex(null)
        setBrowserCaptureFps(0)
        setCaptureError(err)
      },
      onSample: (rgba, width, height) => {
        const worker = classWorkerRef.current
        if (worker === null) return
        const copy = rgba.slice()
        worker.postMessage({ type: 'frame', rgba: copy.buffer, width, height }, [copy.buffer])
      },
      onNeedsRepick: (reason) => {
        if (!mountedRef.current) return
        if (reason === null) {
          setRepickHint(null)
          return
        }
        setRepickHint(reason === 'muted'
          ? 'Kaynak boyanmıyor. Ekranı yeniden seçin.'
          : reason === 'black'
            ? 'Kare siyah. Küçültülmüş pencere Windows’ta boyanmaz; DRM film de siyah gelir. Monitörün tamamını seçin.'
            : 'Kare dondu. Kaynağı yeniden seçin.')
      }
    })
    browserCaptureRef.current = capture
    return capture
  }, [directSerialLink])

  useEffect(() => {
    browserCaptureRef.current?.setConfig(config)
  }, [config])

  useEffect(() => {
    try {
      setClassifyOn(localStorage.getItem('ambiflux.classify') === '1')
    } catch {
      setClassifyOn(false)
    }
  }, [])

  useEffect(() => {
    if (!classifyOn) {
      classWorkerRef.current?.terminate()
      classWorkerRef.current = null
      setContentKind(null)
      return
    }
    const worker = new Worker(new URL('../lib/content-class-worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (event: MessageEvent<{ type?: string, kind?: string }>) => {
      if (event.data.type === 'class' && event.data.kind !== undefined) setContentKind(event.data.kind)
    }
    worker.postMessage({ type: 'init' })
    classWorkerRef.current = worker
    return () => {
      worker.terminate()
      if (classWorkerRef.current === worker) classWorkerRef.current = null
    }
  }, [classifyOn])

  // Cloud Presets state
  const [presets, setPresets] = useState<LocalPreset[]>([])
  const [presetsLoading, setPresetsLoading] = useState(false)
  const [presetsError, setPresetsError] = useState<string | null>(null)
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null)
  const [presetName, setPresetName] = useState('')
  const [presetBusy, setPresetBusy] = useState<'save' | 'delete' | null>(null)

  const dispatchColorCommand = useCallback(async (command: SolidColorCommand) => {
    const seq = ++colorSeqRef.current
    const reply = await sendColorCommand(command)
    if (!mountedRef.current || seq !== colorSeqRef.current) return

    if (reply.ok) {
      if (reply.mode === 'solid') {
        setColorSyncNote({ tone: 'muted', text: 'Sabit renk eklentiye gönderildi.' })
      } else if (reply.mode === 'off') {
        setColorSyncNote({ tone: 'muted', text: 'Aydınlatma eklentide kapatıldı.' })
      } else {
        setColorSyncNote({ tone: 'muted', text: 'Ekran yakalama modu etkin.' })
      }
      return
    }

    const reason = reply.error ?? 'eklenti yanıt vermedi'
    if (isExtensionAbsentError(reason)) {
      if (directSerialLink.snapshot().connected) {
        if (browserCaptureRunningRef.current) {
          setColorSyncNote({
            tone: 'muted',
            text: command.mode === 'off'
              ? 'Tarayıcı yakalaması USB üzerinden kapatıldı.'
              : command.mode === 'solid'
                ? 'Sabit renk tarayıcı yakalama hattından USB’ye gönderildi.'
                : 'Canlı ekran yakalama doğrudan USB üzerinden çalışıyor.'
          })
          return
        }
        const linear: [number, number, number] = command.mode === 'off'
          ? [0, 0, 0]
          : (command.linear ?? [0, 0, 0])
        const frame = buildSolidAfxFrame(config, linear)
        const sent = directSerialLink.sendFrame(frame)
        setColorSyncNote({
          tone: sent ? 'muted' : 'danger',
          text: sent
            ? (command.mode === 'off' ? 'Aydınlatma USB üzerinden kapatıldı.' : 'Sabit renk doğrudan USB üzerinden gönderildi.')
            : 'USB portu şu an meşgul, kare atlandı.'
        })
        return
      }
      if (browserCaptureRunningRef.current) {
        setColorSyncNote({
          tone: 'muted',
          text: 'Tarayıcı yakalaması yalnızca önizlemede çalışıyor (USB bağlı değil).'
        })
        return
      }
      setColorSyncNote({
        tone: 'muted',
        text: 'Eklenti veya USB bağlı değil — renk yalnızca önizlemede gösteriliyor.'
      })
      return
    }

    setColorSyncNote({
      tone: 'danger',
      text: `Eklenti komutu kabul etmedi: ${reason}`
    })
  }, [config, directSerialLink])

  const commitSolid = useCallback((nextColor: Color, nextBrightness: number) => {
    const linear = toLinearTuple(nextColor, nextBrightness)
    setActiveMode('solid')
    setIsEnabled(true)
    browserCaptureRef.current?.setEnabled(true)
    browserCaptureRef.current?.setSolidLinear(linear)
    void dispatchColorCommand({ mode: 'solid', linear, brightness: nextBrightness })
  }, [dispatchColorCommand])

  const handleTogglePower = useCallback((nextEnabled: boolean) => {
    setIsEnabled(nextEnabled)
    browserCaptureRef.current?.setEnabled(nextEnabled)
    if (!nextEnabled) {
      void dispatchColorCommand({ mode: 'off', brightness })
    } else if (activeMode === 'solid') {
      const linear = toLinearTuple(color, brightness)
      browserCaptureRef.current?.setSolidLinear(linear)
      void dispatchColorCommand({ mode: 'solid', linear, brightness })
    } else {
      browserCaptureRef.current?.setSolidLinear(null)
      browserCaptureRef.current?.setBrightness(brightness)
      void dispatchColorCommand({ mode: 'capture', brightness })
    }
  }, [activeMode, brightness, color, dispatchColorCommand])

  const handleReturnToCapture = useCallback(() => {
    setActiveMode('capture')
    setIsEnabled(true)
    browserCaptureRef.current?.setEnabled(true)
    browserCaptureRef.current?.setSolidLinear(null)
    browserCaptureRef.current?.setBrightness(brightness)
    void dispatchColorCommand({ mode: 'capture', brightness })
  }, [brightness, dispatchColorCommand])

  const handleBrightnessChange = useCallback((value: number | number[]) => {
    const next = Array.isArray(value) ? (value[0] ?? 0) : value
    setBrightness(next)
    browserCaptureRef.current?.setBrightness(next)
    if (activeMode === 'solid' && isEnabled) {
      browserCaptureRef.current?.setSolidLinear(toLinearTuple(color, next))
    }
    const now = Date.now()
    if (now - brightnessThrottleRef.current >= 80) {
      brightnessThrottleRef.current = now
      if (activeMode === 'solid' && isEnabled) {
        void dispatchColorCommand({ mode: 'solid', linear: toLinearTuple(color, next), brightness: next })
      } else if (activeMode === 'capture' && isEnabled) {
        void dispatchColorCommand({ mode: 'capture', brightness: next })
      }
    }
  }, [activeMode, color, dispatchColorCommand, isEnabled])

  const handleBrightnessChangeEnd = useCallback((value: number | number[]) => {
    const next = Array.isArray(value) ? (value[0] ?? 0) : value
    brightnessThrottleRef.current = Date.now()
    if (activeMode === 'solid') {
      commitSolid(color, next)
    } else {
      browserCaptureRef.current?.setBrightness(next)
      if (isEnabled) {
        void dispatchColorCommand({ mode: 'capture', brightness: next })
      } else {
        void dispatchColorCommand({ mode: 'off', brightness: next })
      }
    }
  }, [activeMode, color, commitSolid, dispatchColorCommand, isEnabled])

  const handleToggleBrowserCapture = useCallback(async () => {
    setCaptureError(null)

    if (browserCaptureRunningRef.current) {
      browserCaptureRef.current?.stop()
      setBrowserCaptureRunning(false)
      setBrowserPreviewHex(null)
      setBrowserCaptureFps(0)
      return
    }

    const ownership = canStartCaptureOwner(
      { pageActive: false, extensionActive: extensionActiveRef.current },
      'page'
    )
    if (!ownership.ok) {
      setCaptureError(ownership.message)
      return
    }

    setBrowserCaptureStarting(true)
    const capture = await ensureBrowserCapture()
    if (!mountedRef.current) return
    capture.setConfig(config)
    capture.setBrightness(brightness)
    capture.setEnabled(true)
    capture.setSolidLinear(null)

    const result = await capture.start()
    if (!mountedRef.current) return
    setBrowserCaptureStarting(false)

    if (result.ok) {
      setActiveMode('capture')
      setIsEnabled(true)
      setBrowserCaptureRunning(true)
      return
    }
    if (!result.cancelled) {
      setCaptureError(result.error ?? 'Tarayıcı ekran yakalama başlatılamadı.')
    }
  }, [brightness, config, ensureBrowserCapture])

  const handleStartExtensionCapture = useCallback(async () => {
    setCaptureError(null)
    const ownership = canStartCaptureOwner(
      { pageActive: browserCaptureRunningRef.current, extensionActive: extensionActiveRef.current },
      'extension'
    )
    if (!ownership.ok) {
      setCaptureError(ownership.message)
      return
    }
    setExtStarting(true)
    const result = await startExtensionCapture()
    if (!mountedRef.current) return
    setExtStarting(false)
    if (result.ok) {
      setActiveMode('capture')
      setIsEnabled(true)
      void dispatchColorCommand({ mode: 'capture', brightness })
      return
    }
    if (!result.cancelled) {
      setCaptureError(result.error ?? 'Eklenti ekran yakalamayı başlatamadı.')
    }
  }, [brightness, dispatchColorCommand])

  useEffect(() => {
    try {
      const items = readLocalPresets()
      setPresets(items)
      setSelectedPresetId(items[0]?.id ?? null)
      setPresetsError(null)
    } catch (error) {
      setPresetsError(error instanceof Error ? error.message : 'Profiller yüklenemedi.')
    } finally {
      setPresetsLoading(false)
    }
  }, [])

  const handleApplyPreset = useCallback(() => {
    if (selectedPresetId === null) return
    const preset = presets.find((item) => item.id === selectedPresetId)
    if (preset === undefined) return

    const raw = 'config' in preset.payload && preset.payload.config !== undefined
      ? preset.payload.config
      : preset.payload

    try {
      const parsed = parseEngineConfig(raw)
      syncVersionRef.current += 1
      setExternalLayoutSync({ config: parsed, version: syncVersionRef.current })
      setPresetName(preset.name)
      toast.success('Profil yüklendi', {
        description: `"${preset.name}" düzenleyiciye aktarıldı. Motora göndermek için Uygula'ya basın.`
      })
    } catch (error) {
      toast.danger('Profil okunamadı', {
        description: error instanceof Error ? error.message : String(error)
      })
    }
  }, [presets, selectedPresetId])

  const handleSavePreset = useCallback(() => {
    const trimmed = presetName.trim()
    if (trimmed.length === 0) {
      toast.warning('Profil adı gerekli', {
        description: 'Kaydetmek için bir profil adı girin.'
      })
      return
    }

    const existing = presets.find((item) => item.name.trim().toLowerCase() === trimmed.toLowerCase())
    const id = existing?.id ?? toPresetId(trimmed)

    setPresetBusy('save')
    setPresetsError(null)
    try {
      const updated = upsertLocalPreset({ id, name: trimmed, payload: { schemaVersion: 1, config: draftConfig } })
      if (!mountedRef.current) return
      setPresets(updated)
      setSelectedPresetId(id)
      toast.success('Profil kaydedildi', {
        description: `"${trimmed}" bu tarayıcıya kaydedildi.`
      })
    } catch (error) {
      if (!mountedRef.current) return
      const message = error instanceof Error ? error.message : 'Profil kaydedilemedi.'
      setPresetsError(message)
      toast.danger('Profil kaydedilemedi', { description: message })
    } finally {
      if (mountedRef.current) setPresetBusy(null)
    }
  }, [draftConfig, presetName, presets])

  const handleDeletePreset = useCallback(() => {
    if (selectedPresetId === null) return
    const target = presets.find((item) => item.id === selectedPresetId)
    if (target === undefined) return

    setPresetBusy('delete')
    setPresetsError(null)
    try {
      const remaining = deleteLocalPreset(target.id)
      if (!mountedRef.current) return
      setPresets(remaining)
      setSelectedPresetId(remaining[0]?.id ?? null)
      toast.success('Profil silindi', {
        description: `"${target.name}" silindi.`
      })
    } catch (error) {
      if (!mountedRef.current) return
      const message = error instanceof Error ? error.message : 'Profil silinemedi.'
      setPresetsError(message)
      toast.danger('Profil silinemedi', { description: message })
    } finally {
      if (mountedRef.current) setPresetBusy(null)
    }
  }, [presets, selectedPresetId])

  const effectiveBrightness = isEnabled ? brightness : 0
  const browserNotice = capabilities !== null ? capabilityNotice(capabilities) : null
  const touchSized = capabilities?.isTouchPreferred === true
  const hideBrowserCaptureButton = capabilities !== null && !capabilities.displayMedia && !browserCaptureRunning
  const extensionAvailable = deviceStatus?.probe?.available === true && capabilities?.isTesla !== true
  const extensionRunning = extensionAvailable && deviceStatus.state === 'running'
  const extensionActive = extensionAvailable && (deviceStatus.state === 'running' || deviceStatus.state === 'starting')
  const livePreviewHex = browserCaptureRunning
    ? browserPreviewHex
    : (extensionRunning ? (deviceStatus.stats?.preview ?? null) : null)
  const liveSourceLabel = browserCaptureRunning
    ? 'Tarayıcı yakalama'
    : (extensionRunning ? 'Eklenti yakalama' : null)
  const liveFps = browserCaptureRunning
    ? browserCaptureFps
    : (extensionRunning ? (deviceStatus.stats?.outputFps ?? 0) : 0)

  // What would go on the wire. Shown because it is the fastest way to see that
  // the linear decode is doing something: a mid sRGB value lands far lower in
  // linear, and that is correct, not a bug.
  const wire = useMemo(() => toLinear16(color), [color])
  const srgb = useMemo(() => toRgb8(color), [color])

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 p-6">
      <Toast.Provider />
      <PanelHero
        activeMode={activeMode}
        browserCaptureFps={browserCaptureFps}
        browserCaptureRunning={browserCaptureRunning}
        browserCaptureStarting={browserCaptureStarting}
        capabilities={capabilities}
        deviceStatus={deviceStatus}
        directSerial={directSerial}
        displayCaptureSupported={displayCaptureSupported}
        isEnabled={isEnabled}
        onToggleBrowserCapture={() => { void handleToggleBrowserCapture() }}
        onTogglePower={handleTogglePower}
      />

      <main className="flex flex-col gap-6">
        {browserNotice !== null && (
          <Alert role="status" status="warning">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>{browserNotice.title}</Alert.Title>
              <Alert.Description>{browserNotice.description}</Alert.Description>
            </Alert.Content>
          </Alert>
        )}
        <div className="grid gap-6 lg:grid-cols-2">
          <Card variant="default">
            <Card.Header>
              <Card.Title render={(props) => <h2 {...props} />}>Renk</Card.Title>
              <Card.Description>
                Renk veya parlaklık seçildiğinde şeride canlı sabit renk gönderilir;
                istediğiniz zaman ekran yakalamaya dönebilirsiniz.
              </Card.Description>
            </Card.Header>
            <Card.Content className="flex flex-col gap-4">
              {/*
                ColorArea, ColorSlider, ColorField and ColorSwatch read the shared
                colour from ColorPicker's context, so none of them needs its own
                value/onChange. There is no ColorWheel in HeroUI v3 — a saturation
                x brightness area plus a hue slider is the supported shape.
              */}
              <ColorPicker value={color} onChange={setColor}>
                <ColorPicker.Trigger aria-label={`Renk seç (${toHex(color)})`}>
                  <ColorSwatch size="lg" />
                  <span className="text-sm font-medium">Renk seç</span>
                </ColorPicker.Trigger>
                <ColorPicker.Popover className="gap-2">
                  <ColorSwatchPicker
                    aria-label="Hazır renkler"
                    className="justify-center pt-2"
                    size="lg"
                    onChange={(next) => {
                      setColor(next)
                      commitSolid(next, brightness)
                    }}
                  >
                    {PRESET_COLORS.map((preset) => (
                      <ColorSwatchPicker.Item key={preset} color={preset}>
                        <ColorSwatchPicker.Swatch />
                      </ColorSwatchPicker.Item>
                    ))}
                  </ColorSwatchPicker>
                  <ColorArea
                    aria-label="Doygunluk ve parlaklık"
                    className="max-w-full"
                    colorSpace="hsb"
                    xChannel="saturation"
                    yChannel="brightness"
                    onChangeEnd={(next) => commitSolid(next, brightness)}
                  >
                    <ColorArea.Thumb />
                  </ColorArea>
                  <ColorSlider
                    aria-label="Renk tonu"
                    channel="hue"
                    colorSpace="hsb"
                    onChangeEnd={(next) => commitSolid(next, brightness)}
                  >
                    <ColorSlider.Track>
                      <ColorSlider.Thumb />
                    </ColorSlider.Track>
                  </ColorSlider>
                  <ColorField
                    aria-label="Onaltılık renk kodu"
                    onChange={(next) => {
                      if (next !== null) {
                        setColor(next)
                        commitSolid(next, brightness)
                      }
                    }}
                  >
                    <ColorField.Group variant="secondary">
                      <ColorField.Prefix>
                        <ColorSwatch size="xs" />
                      </ColorField.Prefix>
                      <ColorField.Input />
                    </ColorField.Group>
                  </ColorField>
                </ColorPicker.Popover>
              </ColorPicker>

              <Slider
                maxValue={100}
                minValue={0}
                step={1}
                value={brightness}
                onChange={handleBrightnessChange}
                onChangeEnd={handleBrightnessChangeEnd}
              >
                <Label>Parlaklık</Label>
                <Slider.Output>{`${brightness}%`}</Slider.Output>
                <Slider.Track>
                  <Slider.Fill />
                  <Slider.Thumb />
                </Slider.Track>
              </Slider>

              {activeMode === 'solid' && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="secondary" onPress={handleReturnToCapture}>
                    Ekran yakalamaya dön
                  </Button>
                </div>
              )}

              {colorSyncNote !== null && (
                <p
                  className={colorSyncNote.tone === 'danger' ? 'text-xs text-danger' : 'text-xs text-muted'}
                  role={colorSyncNote.tone === 'danger' ? 'alert' : 'status'}
                >
                  {colorSyncNote.text}
                </p>
              )}
            </Card.Content>
          </Card>

          <Card variant="default">
            <Card.Header>
              <Card.Title render={(props) => <h2 {...props} />}>Önizleme</Card.Title>
              <Card.Description>
                Şeridin fiziksel sırası. Masadakiyle eşleşmiyorsa yerleşim ayarı yanlış.
              </Card.Description>
            </Card.Header>
            <Card.Content className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {!hideBrowserCaptureButton && (
                    <Button
                      className={touchSized ? 'min-h-11' : undefined}
                      isDisabled={!browserCaptureRunning && (!displayCaptureSupported || extensionActive)}
                      isPending={browserCaptureStarting}
                      size={touchSized ? 'md' : 'sm'}
                      variant={browserCaptureRunning ? 'danger-soft' : 'primary'}
                      onPress={() => { void handleToggleBrowserCapture() }}
                    >
                      {browserCaptureRunning ? 'Yakalamayı Durdur' : 'Ekrandan Yakala (Tarayıcı)'}
                    </Button>
                  )}
                  {extensionAvailable && (
                    extensionRunning
                      ? (
                        <Button
                          className={touchSized ? 'min-h-11' : undefined}
                          size={touchSized ? 'md' : 'sm'}
                          variant="secondary"
                          onPress={() => { void stopEngine() }}
                        >
                          Eklentiyi Durdur
                        </Button>
                        )
                      : (
                        <Button
                          className={touchSized ? 'min-h-11' : undefined}
                          isDisabled={browserCaptureRunning}
                          isPending={extStarting}
                          size={touchSized ? 'md' : 'sm'}
                          variant="secondary"
                          onPress={() => { void handleStartExtensionCapture() }}
                        >
                          Eklentiyle Yakala
                        </Button>
                        )
                  )}
                </div>
                {capabilities !== null && !capabilities.displayMedia && !browserCaptureRunning && (
                  <p className="text-xs text-muted">
                    Ekran yakalama bu tarayıcıda desteklenmiyor; sabit renk ve önizleme etkin.
                  </p>
                )}
                {liveSourceLabel !== null && (
                  <Chip color={isEnabled ? 'success' : 'default'} size="sm" variant="soft">
                    <Chip.Label>
                      {`${liveSourceLabel} · ${Math.round(liveFps)} fps`}
                    </Chip.Label>
                  </Chip>
                )}
              </div>

              <Switch
                aria-label="İçerik sınıfı"
                className="min-h-11"
                isSelected={classifyOn}
                size="md"
                onChange={(on) => {
                  setClassifyOn(on)
                  try {
                    if (on) localStorage.setItem('ambiflux.classify', '1')
                    else localStorage.removeItem('ambiflux.classify')
                  } catch { /* ignore */ }
                }}
              >
                <Switch.Control>
                  <Switch.Thumb />
                </Switch.Control>
                <Switch.Content>
                  <Label>İçerik sınıfı</Label>
                </Switch.Content>
              </Switch>
              {contentKind !== null && (
                <Chip size="sm" variant="soft">
                  <Chip.Label>
                    {contentKind === 'game' ? 'Oyun' : contentKind === 'film' ? 'Film' : 'Masaüstü'}
                  </Chip.Label>
                </Chip>
              )}

              {repickHint !== null && (
                <Alert role="status" status="warning">
                  <Alert.Indicator />
                  <Alert.Content>
                    <Alert.Title>Kaynağı yeniden seçin</Alert.Title>
                    <Alert.Description>{repickHint}</Alert.Description>
                  </Alert.Content>
                </Alert>
              )}

              {captureError !== null && (
                <Alert role="alert" status="danger">
                  <Alert.Indicator />
                  <Alert.Content>
                    <Alert.Title>Yakalama hatası</Alert.Title>
                    <Alert.Description>{captureError}</Alert.Description>
                  </Alert.Content>
                </Alert>
              )}

              <StripPreview
                activeMode={activeMode}
                brightness={effectiveBrightness}
                color={color}
                config={config}
                isEnabled={isEnabled}
                livePreviewHex={livePreviewHex}
              />
              {effectiveBrightness === 0 && (
                <p className="text-xs text-muted" role="status">
                  Aydınlatma kapalı
                </p>
              )}
              <Surface className="rounded-xl p-3 font-mono text-xs" variant="secondary">
                <div className="flex justify-between">
                  <span className="text-muted">seçilen</span>
                  <span>{toHex(color)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">sRGB 8-bit</span>
                  <span>{srgb.r}, {srgb.g}, {srgb.b}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">tele giden (doğrusal 16-bit)</span>
                  <span>{wire.r}, {wire.g}, {wire.b}</span>
                </div>
              </Surface>
              <p className="text-xs text-muted">
                Doğrusal değerlerin sRGB&apos;den belirgin düşük olması beklenir: firmware
                hiçbir transfer fonksiyonu uygulamıyor, o yüzden kodlama burada çözülüyor.
              </p>
            </Card.Content>
          </Card>
        </div>

        <DeferredSection
          className="defer-below-fold"
          fallback={<SectionFallback title="Profiller" />}
          idleTimeoutMs={1200}
        >
          <Suspense fallback={<SectionFallback title="Profiller" />}>
            <LocalPresetsCard
              presetBusy={presetBusy}
              presetName={presetName}
              presets={presets}
              presetsError={presetsError}
              presetsLoading={presetsLoading}
              selectedPresetId={selectedPresetId}
              onApply={handleApplyPreset}
              onDelete={() => { void handleDeletePreset() }}
              onPresetNameChange={setPresetName}
              onSave={() => { void handleSavePreset() }}
              onSelectPreset={setSelectedPresetId}
            />
          </Suspense>
        </DeferredSection>

        <DeferredSection
          className="defer-below-fold"
          fallback={<SectionFallback title="Yerleşim" />}
          idleTimeoutMs={1500}
        >
          <Suspense fallback={<SectionFallback title="Yerleşim" />}>
            <LayoutCard
              externalConfig={externalLayoutSync}
              onConfig={setConfig}
              onDraftConfig={setDraftConfig}
            />
          </Suspense>
        </DeferredSection>

        <DeferredSection
          className="defer-below-fold"
          fallback={<SectionFallback title="Cihaz" />}
          idleTimeoutMs={1500}
        >
          <Suspense fallback={<SectionFallback title="Cihaz" />}>
            <DeviceCard
              browserCaptureRunning={browserCaptureRunning}
              browserCaptureSupported={displayCaptureSupported}
              capabilities={capabilities}
              directSerial={directSerial}
              onConnectSerial={(requestNew = true) => {
                void directSerialLink.connect(requestNew).then((ok) => {
                  if (ok && isEnabled && activeMode === 'solid') {
                    const frame = buildSolidAfxFrame(config, toLinearTuple(color, brightness))
                    directSerialLink.sendFrame(frame)
                  }
                })
              }}
              onDisconnectSerial={() => {
                if (directSerialLink.snapshot().connected) {
                  directSerialLink.sendFrame(buildSolidAfxFrame(config, [0, 0, 0]))
                }
                void directSerialLink.disconnect()
              }}
              onExtensionCaptureStarted={() => {
                if (browserCaptureRunningRef.current) {
                  browserCaptureRef.current?.stop()
                  setBrowserCaptureRunning(false)
                  setBrowserPreviewHex(null)
                  setBrowserCaptureFps(0)
                }
                setActiveMode('capture')
                setIsEnabled(true)
                void dispatchColorCommand({ mode: 'capture', brightness })
              }}
              onStatusChange={setDeviceStatus}
              onToggleBrowserCapture={() => { void handleToggleBrowserCapture() }}
            />
          </Suspense>
        </DeferredSection>
      </main>
    </div>
  )
}
