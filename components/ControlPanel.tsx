'use client'

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import {
  Alert,
  Button,
  Card,
  ColorArea,
  ColorField,
  ColorPicker,
  ColorSlider,
  ColorSwatch,
  ColorSwatchPicker,
  Label,
  Slider,
  parseColor,
  Toast,
  toast,
  type Color
} from '@heroui/react'

import { DeferredSection } from '#components/DeferredSection'
import type { DeviceStatusSnapshot } from '#components/DeviceCard'
import type {
  AmbientEffectOption,
  MonitorPreviewProps,
  ScreenPreviewMode,
  SignalLossMode
} from '#components/LayoutCard'
import { PanelHero } from '#components/PanelHero'
import {
  capabilityNotice,
  detectCapabilities,
  probeWebGpuSupport,
  type BrowserCapabilities
} from '#lib/capabilities'
import { canStartCaptureOwner } from '#lib/capture-ownership'
import { srgbToLinear, toHex, toLinear16, toRgb8 } from '#lib/colour'
import type { ContentKind, SceneSignals } from '#lib/content-class'
import {
  CONTENT_POLICY_PRESETS,
  applyContentPolicy,
  resolveEffectiveContentKind,
  type AdaptiveMode,
  type InferenceBackend
} from '#lib/content-policy'
import type { WebNnProbeReason } from '#lib/content-webnn'
import {
  PRESET_SCHEMA_VERSION,
  deleteLocalPreset,
  readLocalPresets,
  upsertLocalPreset,
  type LocalPreset
} from '#lib/local-presets'
import {
  renderCalibrationColors,
  type CalibrationMode
} from '#lib/engine/calibration'
import {
  DEFAULT_ENGINE_CONFIG,
  configLedCount,
  resolveLayout,
  type EngineConfig
} from '#lib/engine/config'
import type { EffectParams } from '#lib/engine/effects'
import type { AudioCaptureController } from '#lib/audio-capture'
import type { AmbientOutputRunner, BrowserCapture, CaptureTelemetry } from '#lib/browser-capture'
import type { ColorControlMode, SolidColorCommand } from '#lib/extension/messages'
import { sendColorCommand, startExtensionCapture, stopEngine } from '#lib/extension-client'
import { clamp01 } from '#lib/light'
import { buildLedColorsAfxFrame, buildSolidAfxFrame, createDirectSerialLink, type DirectSerialSnapshot } from '#lib/web-serial'

const LocalPresetsCard = dynamic(
  () => import('#components/LocalPresetsCard').then((mod) => mod.LocalPresetsCard),
  { ssr: false, loading: () => <SectionFallback title="Profiller" /> }
)

const LayoutCard = dynamic(() => import('#components/LayoutCard').then((mod) => mod.LayoutCard), {
  ssr: false,
  loading: () => <SectionFallback title="Monitör ve canlı önizleme" />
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
  const [captureStream, setCaptureStream] = useState<MediaStream | null>(null)
  const [captureTelemetry, setCaptureTelemetry] = useState<CaptureTelemetry | null>(null)
  const [screenViewMode, setScreenViewMode] = useState<ScreenPreviewMode>('inset')
  const [extStarting, setExtStarting] = useState(false)
  const [captureError, setCaptureError] = useState<string | null>(null)
  const [repickHint, setRepickHint] = useState<string | null>(null)
  const [adaptiveMode, setAdaptiveMode] = useState<AdaptiveMode>('off')
  const [allowWebGpuInfer, setAllowWebGpuInfer] = useState(false)
  const [contentKind, setContentKind] = useState<ContentKind | null>(null)
  const [inferenceBackend, setInferenceBackend] = useState<InferenceBackend>('heuristic')
  const [inferenceLatencyMs, setInferenceLatencyMs] = useState<number | null>(null)
  const [npuAvailable, setNpuAvailable] = useState<boolean | null>(null)
  const [npuReason, setNpuReason] = useState<WebNnProbeReason | null>(null)
  const [npuDetail, setNpuDetail] = useState<string | null>(null)
  const mountedNpuProbeRef = useRef<{ available: boolean; reason: WebNnProbeReason; detail: string } | null>(null)
  const [ambientEffect, setAmbientEffect] = useState<AmbientEffectOption>('off')
  const [effectSpeed, setEffectSpeed] = useState(1)
  const [effectTemperature, setEffectTemperature] = useState(2700)
  const [audioReactiveEnabled, setAudioReactiveEnabled] = useState(false)
  const [audioCaptureSupported, setAudioCaptureSupported] = useState(false)
  const [ambientPreviewHex, setAmbientPreviewHex] = useState<string | null>(null)
  const [ambientFps, setAmbientFps] = useState(0)
  const [signalLossMode, setSignalLossMode] = useState<SignalLossMode>('off')
  const [signalTimeoutMs, setSignalTimeoutMs] = useState(5000)
  const [gpuCaptureEnabled, setGpuCaptureEnabled] = useState(false)
  const [subtitleMaskEnabled, setSubtitleMaskEnabled] = useState(false)
  const [smartLetterboxEnabled, setSmartLetterboxEnabled] = useState(false)
  const [flashGuardEnabled, setFlashGuardEnabled] = useState(false)
  const [calibrationMode, setCalibrationMode] = useState<CalibrationMode>('off')
  const [calibrationSingleIndex, setCalibrationSingleIndex] = useState(0)
  const [calibrationChaseStep, setCalibrationChaseStep] = useState(0)
  const classWorkerRef = useRef<Worker | null>(null)
  const calibrationModeRef = useRef<CalibrationMode>('off')
  calibrationModeRef.current = calibrationMode
  const prevCalibrationModeRef = useRef<CalibrationMode>('off')

  const mountedRef = useRef(true)
  const colorSeqRef = useRef(0)
  const brightnessThrottleRef = useRef(0)
  const browserCaptureRef = useRef<BrowserCapture | null>(null)
  const ambientRunnerRef = useRef<AmbientOutputRunner | null>(null)
  const standaloneActiveRef = useRef(false)
  const appliedStandaloneAudioRef = useRef<boolean | null>(null)
  const captureAudioRef = useRef<AudioCaptureController | null>(null)
  const captureAudioStartingRef = useRef(false)
  const firmwareFlashingRef = useRef(false)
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
    const hasAudioMedia = typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function'
    const hasAudioCtx =
      typeof AudioContext === 'function' ||
      typeof (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext === 'function'
    setAudioCaptureSupported(hasAudioMedia && hasAudioCtx)
    if (detected.webGpuApi) {
      void probeWebGpuSupport().then((gpuReady) => {
        if (!mountedRef.current) return
        setCapabilities((prev) => (prev === null ? null : { ...prev, webGpuDevice: gpuReady }))
      })
    }
    if (!detected.isTesla) {
      void import('#lib/content-webnn')
        .then(({ probeWebNnNpuDetailed }) => probeWebNnNpuDetailed())
        .then((probe) => {
          if (!mountedRef.current) return
          mountedNpuProbeRef.current = probe
          setNpuAvailable(probe.available)
          setNpuReason(probe.reason)
          setNpuDetail(probe.detail)
        })
        .catch(() => {})
    }
    const unsubscribe = directSerialLink.subscribe((snap) => {
      if (mountedRef.current) setDirectSerial(snap)
    })
    void directSerialLink.refreshPaired()
    return () => {
      mountedRef.current = false
      unsubscribe()
      void captureAudioRef.current?.stop()
      captureAudioRef.current = null
      ambientRunnerRef.current?.stop()
      ambientRunnerRef.current = null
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

  const backgroundLinear = useMemo<[number, number, number] | null>(() => {
    if (signalLossMode !== 'dim' || !isEnabled) return null
    return toLinearTuple(color, Math.max(8, Math.round(brightness * 0.18)))
  }, [brightness, color, isEnabled, signalLossMode])

  const effectParams = useMemo<EffectParams>(() => ({
    color: toLinearTuple(color, 100),
    speed: effectSpeed,
    intensity: 1,
    temperature: effectTemperature
  }), [color, effectSpeed, effectTemperature])

  const ensureBrowserCapture = useCallback(async (): Promise<BrowserCapture> => {
    if (browserCaptureRef.current !== null) return browserCaptureRef.current
    const { createBrowserCapture } = await import('#lib/browser-capture')
    if (browserCaptureRef.current !== null) return browserCaptureRef.current
    const capture = createBrowserCapture({
      config: DEFAULT_ENGINE_CONFIG as EngineConfig,
      brightness: 70,
      enabled: true,
      backgroundLinear,
      signalTimeoutMs,
      gpuCaptureEnabled,
      sceneOptions: {
        subtitleMaskEnabled,
        smartLetterboxEnabled,
        flashGuardEnabled
      },
      onWireFrame: (wireFrame, meta) => {
        if (!firmwareFlashingRef.current && calibrationModeRef.current === 'off' && directSerialLink.snapshot().connected) {
          if (meta?.urgent === true) {
            void directSerialLink.sendUrgentFrame(wireFrame)
          } else {
            directSerialLink.sendFrame(wireFrame)
          }
        }
      },
      onStream: (nextStream) => {
        if (!mountedRef.current) return
        setCaptureStream(nextStream)
      },
      onFrame: (frame) => {
        if (!mountedRef.current) return
        setBrowserPreviewHex(frame.previewHex)
        setBrowserCaptureFps(frame.fps)
        if (frame.telemetry !== undefined) {
          setCaptureTelemetry(frame.telemetry)
        }
      },
      onEnded: () => {
        if (!mountedRef.current) return
        setBrowserCaptureRunning(false)
        setBrowserPreviewHex(null)
        setBrowserCaptureFps(0)
        setCaptureStream(null)
        setCaptureTelemetry(null)
      },
      onError: (err) => {
        if (!mountedRef.current) return
        setBrowserCaptureRunning(false)
        setBrowserPreviewHex(null)
        setBrowserCaptureFps(0)
        setCaptureStream(null)
        setCaptureTelemetry(null)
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
  }, [
    backgroundLinear,
    directSerialLink,
    flashGuardEnabled,
    gpuCaptureEnabled,
    signalTimeoutMs,
    smartLetterboxEnabled,
    subtitleMaskEnabled
  ])

  const activeContentKind = useMemo(
    () => resolveEffectiveContentKind(adaptiveMode, contentKind),
    [adaptiveMode, contentKind]
  )

  const effectiveConfig = useMemo(
    () => applyContentPolicy(config, activeContentKind),
    [activeContentKind, config]
  )

  const targetOutputHz = activeContentKind !== null
    ? CONTENT_POLICY_PRESETS[activeContentKind].targetOutputHz
    : 120

  useEffect(() => {
    browserCaptureRef.current?.setConfig(effectiveConfig)
    browserCaptureRef.current?.setTargetOutputHz(targetOutputHz)
    ambientRunnerRef.current?.setConfig(effectiveConfig)
    ambientRunnerRef.current?.setTargetOutputHz(targetOutputHz)
    captureAudioRef.current?.setLedCount(configLedCount(effectiveConfig))
  }, [effectiveConfig, targetOutputHz])

  useEffect(() => {
    browserCaptureRef.current?.setBackgroundLinear(backgroundLinear)
  }, [backgroundLinear])

  useEffect(() => {
    browserCaptureRef.current?.setSignalTimeoutMs(signalTimeoutMs)
  }, [signalTimeoutMs])

  useEffect(() => {
    browserCaptureRef.current?.setGpuCaptureEnabled(gpuCaptureEnabled)
  }, [gpuCaptureEnabled])

  useEffect(() => {
    browserCaptureRef.current?.setSceneOptions({
      subtitleMaskEnabled,
      smartLetterboxEnabled,
      flashGuardEnabled
    })
  }, [flashGuardEnabled, smartLetterboxEnabled, subtitleMaskEnabled])

  useEffect(() => {
    try {
      const savedView = localStorage.getItem('ambiflux.screenViewMode')
      if (savedView === 'inset' || savedView === 'overlay' || savedView === 'glow' || savedView === 'off') {
        setScreenViewMode(savedView)
      }
      const savedMode = localStorage.getItem('ambiflux.adaptiveMode')
      if (
        savedMode === 'off' ||
        savedMode === 'auto' ||
        savedMode === 'game' ||
        savedMode === 'film' ||
        savedMode === 'browser-desktop'
      ) {
        setAdaptiveMode(savedMode)
      } else if (localStorage.getItem('ambiflux.classify') === '1') {
        setAdaptiveMode('auto')
      }
      setAllowWebGpuInfer(localStorage.getItem('ambiflux.allowWebGpuInfer') === '1')
      const savedSignalLoss = localStorage.getItem('ambiflux.signalLossMode')
      if (savedSignalLoss === 'off' || savedSignalLoss === 'dim') {
        setSignalLossMode(savedSignalLoss)
      }
      const savedTimeout = Number(localStorage.getItem('ambiflux.signalTimeoutMs'))
      if (Number.isFinite(savedTimeout) && savedTimeout >= 500 && savedTimeout <= 30000) {
        setSignalTimeoutMs(savedTimeout)
      }
      setGpuCaptureEnabled(localStorage.getItem('ambiflux.gpuCaptureEnabled') === '1')
      setSubtitleMaskEnabled(localStorage.getItem('ambiflux.subtitleMask') === '1')
      setSmartLetterboxEnabled(localStorage.getItem('ambiflux.smartLetterbox') === '1')
      setFlashGuardEnabled(localStorage.getItem('ambiflux.flashGuard') === '1')
    } catch {
      setAdaptiveMode('off')
    }
  }, [])

  useEffect(() => {
    if (adaptiveMode !== 'auto') {
      classWorkerRef.current?.terminate()
      classWorkerRef.current = null
      setContentKind(null)
      setInferenceBackend('heuristic')
      setInferenceLatencyMs(null)
      if (mountedNpuProbeRef.current !== null) {
        setNpuAvailable(mountedNpuProbeRef.current.available)
        setNpuReason(mountedNpuProbeRef.current.reason)
        setNpuDetail(mountedNpuProbeRef.current.detail)
      }
      return
    }
    const worker = new Worker(new URL('../lib/content-class-worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (event: MessageEvent<{
      type?: string
      kind?: ContentKind
      signals?: SceneSignals
      backend?: InferenceBackend
      npuAvailable?: boolean
      npuReason?: WebNnProbeReason
      npuDetail?: string
      latencyMs?: number
    }>) => {
      if (event.data.backend !== undefined) setInferenceBackend(event.data.backend)
      if (event.data.npuAvailable !== undefined) setNpuAvailable(event.data.npuAvailable)
      if (event.data.npuReason !== undefined) setNpuReason(event.data.npuReason)
      if (event.data.npuDetail !== undefined) setNpuDetail(event.data.npuDetail)
      if (event.data.latencyMs !== undefined) setInferenceLatencyMs(event.data.latencyMs)
      if (event.data.signals !== undefined) {
        browserCaptureRef.current?.setSceneSignals(event.data.signals)
      }
      if (event.data.type === 'class' && event.data.kind !== undefined) setContentKind(event.data.kind)
    }
    worker.postMessage({
      type: 'init',
      allowWebGpu: allowWebGpuInfer,
      isTesla: capabilities?.isTesla === true
    })
    classWorkerRef.current = worker
    return () => {
      worker.terminate()
      if (classWorkerRef.current === worker) classWorkerRef.current = null
    }
  }, [adaptiveMode, allowWebGpuInfer, capabilities?.isTesla])

  useEffect(() => {
    let cancelled = false
    const kind = ambientEffect === 'off' ? null : ambientEffect

    if (browserCaptureRunning) {
      if (ambientRunnerRef.current !== null) {
        ambientRunnerRef.current.stop()
        ambientRunnerRef.current = null
        appliedStandaloneAudioRef.current = null
        setAmbientPreviewHex(null)
        setAmbientFps(0)
      }
      browserCaptureRef.current?.setEffect(kind, effectParams)

      if (!audioReactiveEnabled) {
        captureAudioStartingRef.current = false
        if (captureAudioRef.current !== null) {
          void captureAudioRef.current.stop()
          captureAudioRef.current = null
        }
        browserCaptureRef.current?.setAudioActive(false)
        return () => { cancelled = true }
      }

      if (captureAudioRef.current === null && !captureAudioStartingRef.current && browserCaptureRef.current !== null) {
        const muxer = browserCaptureRef.current.getMuxer()
        const leds = configLedCount(effectiveConfig)
        captureAudioStartingRef.current = true
        void import('#lib/audio-capture').then(async ({ createAudioCapture }) => {
          try {
            if (cancelled || !mountedRef.current || !browserCaptureRunningRef.current) return
            const ctrl = createAudioCapture({
              leds,
              muxer,
              onError: (msg) => {
                if (mountedRef.current) setCaptureError(msg)
              }
            })
            captureAudioRef.current = ctrl
            const res = await ctrl.start()
            if (cancelled || !mountedRef.current) {
              await ctrl.stop()
              if (captureAudioRef.current === ctrl) captureAudioRef.current = null
              return
            }
            if (!res.ok) {
              captureAudioRef.current = null
              setAudioReactiveEnabled(false)
              if (res.error !== undefined) {
                if (res.cancelled) toast.warning('Ses tepkisi başlatılmadı', { description: res.error })
                else setCaptureError(res.error)
              }
            }
          } finally {
            captureAudioStartingRef.current = false
          }
        })
      }
      return () => { cancelled = true }
    }

    captureAudioStartingRef.current = false
    if (captureAudioRef.current !== null) {
      void captureAudioRef.current.stop()
      captureAudioRef.current = null
    }

    if (kind === null && !audioReactiveEnabled) {
      if (ambientRunnerRef.current !== null) {
        ambientRunnerRef.current.stop()
        ambientRunnerRef.current = null
        appliedStandaloneAudioRef.current = null
        setAmbientPreviewHex(null)
        setAmbientFps(0)
      }
      return () => { cancelled = true }
    }

    if (extensionActiveRef.current) {
      if (ambientRunnerRef.current !== null) {
        ambientRunnerRef.current.stop()
        ambientRunnerRef.current = null
        appliedStandaloneAudioRef.current = null
        setAmbientPreviewHex(null)
        setAmbientFps(0)
      }
      if (audioReactiveEnabled) setAudioReactiveEnabled(false)
      if (ambientEffect !== 'off') setAmbientEffect('off')
      setCaptureError('Eklenti yakalaması etkinken tarayıcı efekt/ses modu başlatılamaz.')
      return () => { cancelled = true }
    }

    const syncStandaloneRunner = async () => {
      let runner = ambientRunnerRef.current
      if (runner === null) {
        const { createAmbientOutputRunner } = await import('#lib/browser-capture')
        if (cancelled || !mountedRef.current || browserCaptureRunningRef.current) return
        if (ambientRunnerRef.current === null) {
          runner = createAmbientOutputRunner({
            config: effectiveConfig,
            brightness,
            enabled: isEnabled,
            solidLinear: activeMode === 'solid' ? toLinearTuple(color, brightness) : null,
            onWireFrame: (wireFrame, meta) => {
              if (!firmwareFlashingRef.current && calibrationModeRef.current === 'off' && directSerialLink.snapshot().connected) {
                if (meta?.urgent === true) {
                  void directSerialLink.sendUrgentFrame(wireFrame)
                } else {
                  directSerialLink.sendFrame(wireFrame)
                }
              }
            },
            onFrame: (frame) => {
              if (!mountedRef.current) return
              setAmbientPreviewHex(frame.previewHex)
              setAmbientFps(frame.fps)
            },
            onError: (msg) => {
              if (mountedRef.current) setCaptureError(msg)
            }
          })
          ambientRunnerRef.current = runner
          appliedStandaloneAudioRef.current = null
          runner.start()
        } else {
          runner = ambientRunnerRef.current
        }
      }

      runner.setConfig(effectiveConfig)
      runner.setTargetOutputHz(targetOutputHz)
      runner.setBrightness(brightness)
      runner.setEnabled(isEnabled)
      runner.setSolidLinear(activeMode === 'solid' ? toLinearTuple(color, brightness) : null)
      runner.setEffect(kind, effectParams)

      if (appliedStandaloneAudioRef.current !== audioReactiveEnabled) {
        appliedStandaloneAudioRef.current = audioReactiveEnabled
        const audioRes = await runner.setAudioEnabled(audioReactiveEnabled)
        if (cancelled || !mountedRef.current) return
        if (audioReactiveEnabled && !audioRes.ok) {
          appliedStandaloneAudioRef.current = false
          setAudioReactiveEnabled(false)
          if (audioRes.error !== undefined) {
            if (audioRes.cancelled) toast.warning('Ses tepkisi başlatılmadı', { description: audioRes.error })
            else setCaptureError(audioRes.error)
          }
        }
      }
    }

    void syncStandaloneRunner()
    return () => { cancelled = true }
  }, [
    activeMode,
    ambientEffect,
    audioReactiveEnabled,
    brightness,
    browserCaptureRunning,
    color,
    directSerialLink,
    effectParams,
    effectiveConfig,
    isEnabled,
    targetOutputHz
  ])

  useEffect(() => {
    if (calibrationMode !== 'chase') return
    let timer: number | null = null
    const start = () => {
      if (timer !== null) return
      timer = window.setInterval(() => {
        setCalibrationChaseStep((step) => (step + 1) % 10000)
      }, 120)
    }
    const stop = () => {
      if (timer !== null) {
        window.clearInterval(timer)
        timer = null
      }
    }
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') stop()
      else start()
    }
    handleVisibility()
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [calibrationMode])

  useEffect(() => {
    const prevMode = prevCalibrationModeRef.current
    prevCalibrationModeRef.current = calibrationMode
    if (firmwareFlashingRef.current || !directSerial.connected) return

    if (calibrationMode === 'off') {
      if (
        prevMode !== 'off' &&
        !browserCaptureRunningRef.current &&
        ambientRunnerRef.current === null &&
        !standaloneActiveRef.current
      ) {
        const linear: [number, number, number] = isEnabled && activeMode === 'solid'
          ? toLinearTuple(color, brightness)
          : [0, 0, 0]
        void directSerialLink.sendUrgentFrame(buildSolidAfxFrame(draftConfig, linear))
      }
      return
    }

    const rects = resolveLayout(draftConfig)
    const colors = renderCalibrationColors(
      rects,
      { mode: calibrationMode, singleIndex: calibrationSingleIndex, chaseStep: calibrationChaseStep },
      Math.max(0.15, brightness / 100)
    )
    const frame = buildLedColorsAfxFrame(draftConfig, colors)
    if (calibrationMode === 'chase' && prevMode === 'chase') {
      directSerialLink.sendFrame(frame)
    } else {
      void directSerialLink.sendUrgentFrame(frame)
    }
  }, [
    activeMode,
    brightness,
    calibrationChaseStep,
    calibrationMode,
    calibrationSingleIndex,
    color,
    directSerial.connected,
    directSerialLink,
    draftConfig,
    isEnabled
  ])

  // Cloud Presets state
  const [presets, setPresets] = useState<LocalPreset[]>([])
  const [presetsLoading, setPresetsLoading] = useState(false)
  const [presetsError, setPresetsError] = useState<string | null>(null)
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null)
  const [presetName, setPresetName] = useState('')
  const [presetBusy, setPresetBusy] = useState<'save' | 'delete' | 'export' | 'import' | null>(null)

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
      const pageRunnerActive =
        browserCaptureRunningRef.current ||
        ambientRunnerRef.current !== null ||
        standaloneActiveRef.current
      if (directSerialLink.snapshot().connected) {
        if (pageRunnerActive) {
          setColorSyncNote({
            tone: 'muted',
            text: command.mode === 'off'
              ? 'Tarayıcı çıkışı USB üzerinden kapatıldı.'
              : command.mode === 'solid'
                ? 'Sabit renk tarayıcı hattından USB’ye gönderildi.'
                : 'Canlı tarayıcı çıkışı doğrudan USB üzerinden çalışıyor.'
          })
          return
        }
        const linear: [number, number, number] = command.mode === 'off'
          ? [0, 0, 0]
          : (command.linear ?? [0, 0, 0])
        const frame = buildSolidAfxFrame(config, linear)
        const sent = command.mode === 'off'
          ? await directSerialLink.sendUrgentFrame(frame)
          : directSerialLink.sendFrame(frame)
        if (!mountedRef.current || seq !== colorSeqRef.current) return
        setColorSyncNote({
          tone: sent ? 'muted' : 'danger',
          text: sent
            ? (command.mode === 'off' ? 'Aydınlatma USB üzerinden kapatıldı.' : 'Sabit renk doğrudan USB üzerinden gönderildi.')
            : 'USB portu şu an meşgul, kare atlandı.'
        })
        return
      }
      if (pageRunnerActive) {
        setColorSyncNote({
          tone: 'muted',
          text: 'Tarayıcı çıkışı yalnızca önizlemede çalışıyor (USB bağlı değil).'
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
    ambientRunnerRef.current?.setEnabled(true)
    ambientRunnerRef.current?.setSolidLinear(linear)
    void dispatchColorCommand({ mode: 'solid', linear, brightness: nextBrightness })
  }, [dispatchColorCommand])

  const handleTogglePower = useCallback((nextEnabled: boolean) => {
    setIsEnabled(nextEnabled)
    browserCaptureRef.current?.setEnabled(nextEnabled)
    ambientRunnerRef.current?.setEnabled(nextEnabled)
    if (!nextEnabled) {
      void dispatchColorCommand({ mode: 'off', brightness })
    } else if (activeMode === 'solid') {
      const linear = toLinearTuple(color, brightness)
      browserCaptureRef.current?.setSolidLinear(linear)
      ambientRunnerRef.current?.setSolidLinear(linear)
      void dispatchColorCommand({ mode: 'solid', linear, brightness })
    } else {
      browserCaptureRef.current?.setSolidLinear(null)
      browserCaptureRef.current?.setBrightness(brightness)
      ambientRunnerRef.current?.setSolidLinear(null)
      ambientRunnerRef.current?.setBrightness(brightness)
      void dispatchColorCommand({ mode: 'capture', brightness })
    }
  }, [activeMode, brightness, color, dispatchColorCommand])

  const handleReturnToCapture = useCallback(() => {
    setActiveMode('capture')
    setIsEnabled(true)
    browserCaptureRef.current?.setEnabled(true)
    browserCaptureRef.current?.setSolidLinear(null)
    browserCaptureRef.current?.setBrightness(brightness)
    ambientRunnerRef.current?.setEnabled(true)
    ambientRunnerRef.current?.setSolidLinear(null)
    ambientRunnerRef.current?.setBrightness(brightness)
    void dispatchColorCommand({ mode: 'capture', brightness })
  }, [brightness, dispatchColorCommand])

  const handleBrightnessChange = useCallback((value: number | number[]) => {
    const next = Array.isArray(value) ? (value[0] ?? 0) : value
    setBrightness(next)
    browserCaptureRef.current?.setBrightness(next)
    ambientRunnerRef.current?.setBrightness(next)
    if (activeMode === 'solid' && isEnabled) {
      const linear = toLinearTuple(color, next)
      browserCaptureRef.current?.setSolidLinear(linear)
      ambientRunnerRef.current?.setSolidLinear(linear)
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
      // While the light is off the slider only stores the value; turning the
      // power back on applies it (handleTogglePower). Committing here would
      // switch the strip on (#83).
      if (isEnabled) commitSolid(color, next)
    } else {
      browserCaptureRef.current?.setBrightness(next)
      ambientRunnerRef.current?.setBrightness(next)
      if (isEnabled) {
        void dispatchColorCommand({ mode: 'capture', brightness: next })
      } else {
        void dispatchColorCommand({ mode: 'off', brightness: next })
      }
    }
  }, [activeMode, color, commitSolid, dispatchColorCommand, isEnabled])

  const stopPageOutputsForExtension = useCallback(() => {
    standaloneActiveRef.current = false
    if (browserCaptureRunningRef.current) {
      browserCaptureRef.current?.stop()
      setBrowserCaptureRunning(false)
      setBrowserPreviewHex(null)
      setBrowserCaptureFps(0)
      setCaptureStream(null)
      setCaptureTelemetry(null)
    }
    captureAudioStartingRef.current = false
    if (captureAudioRef.current !== null) {
      void captureAudioRef.current.stop()
      captureAudioRef.current = null
    }
    if (ambientRunnerRef.current !== null) {
      ambientRunnerRef.current.stop()
      ambientRunnerRef.current = null
      appliedStandaloneAudioRef.current = null
      setAmbientPreviewHex(null)
      setAmbientFps(0)
    }
    setAudioReactiveEnabled(false)
    setAmbientEffect('off')
    setActiveMode('capture')
    setIsEnabled(true)
  }, [])

  const handleToggleBrowserCapture = useCallback(async () => {
    setCaptureError(null)

    if (browserCaptureRunningRef.current) {
      browserCaptureRef.current?.stop()
      setBrowserCaptureRunning(false)
      setBrowserPreviewHex(null)
      setBrowserCaptureFps(0)
      setCaptureStream(null)
      setCaptureTelemetry(null)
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
    if (ambientRunnerRef.current !== null) {
      ambientRunnerRef.current.stop()
      ambientRunnerRef.current = null
      appliedStandaloneAudioRef.current = null
      setAmbientPreviewHex(null)
      setAmbientFps(0)
    }
    // A failed chunk load (after a deploy) or a throwing start() must not
    // leave both capture buttons pending forever (#79).
    let result: Awaited<ReturnType<BrowserCapture['start']>>
    try {
      const capture = await ensureBrowserCapture()
      if (!mountedRef.current) return
      capture.setConfig(effectiveConfig)
      capture.setTargetOutputHz(targetOutputHz)
      capture.setBrightness(brightness)
      capture.setEnabled(true)
      capture.setSolidLinear(null)
      capture.setBackgroundLinear(backgroundLinear)
      capture.setSignalTimeoutMs(signalTimeoutMs)
      capture.setGpuCaptureEnabled(gpuCaptureEnabled)
      capture.setSceneOptions({
        subtitleMaskEnabled,
        smartLetterboxEnabled,
        flashGuardEnabled
      })
      capture.setEffect(ambientEffect === 'off' ? null : ambientEffect, effectParams)
      result = await capture.start()
    } catch (error) {
      if (!mountedRef.current) return
      setCaptureError(error instanceof Error ? error.message : 'Tarayıcı ekran yakalama başlatılamadı.')
      return
    } finally {
      if (mountedRef.current) setBrowserCaptureStarting(false)
    }
    if (!mountedRef.current) return

    if (result.ok) {
      setActiveMode('capture')
      setIsEnabled(true)
      setBrowserCaptureRunning(true)
      return
    }
    if (!result.cancelled) {
      setCaptureError(result.error ?? 'Tarayıcı ekran yakalama başlatılamadı.')
    }
  }, [
    ambientEffect,
    backgroundLinear,
    brightness,
    effectParams,
    effectiveConfig,
    ensureBrowserCapture,
    flashGuardEnabled,
    gpuCaptureEnabled,
    signalTimeoutMs,
    smartLetterboxEnabled,
    subtitleMaskEnabled,
    targetOutputHz
  ])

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
      stopPageOutputsForExtension()
      void dispatchColorCommand({ mode: 'capture', brightness })
      return
    }
    if (!result.cancelled) {
      setCaptureError(result.error ?? 'Eklenti ekran yakalamayı başlatamadı.')
    }
  }, [brightness, dispatchColorCommand, stopPageOutputsForExtension])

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

  const handleApplyPreset = useCallback(async () => {
    if (selectedPresetId === null) return
    const preset = presets.find((item) => item.id === selectedPresetId)
    if (preset === undefined) return

    try {
      const { migratePresetPayload } = await import('#lib/local-presets-io')
      const { config: parsed } = migratePresetPayload(preset.payload)
      if (!mountedRef.current) return
      syncVersionRef.current += 1
      setExternalLayoutSync({ config: parsed, version: syncVersionRef.current })
      setPresetName(preset.name)
      toast.success('Profil yüklendi', {
        description: `"${preset.name}" düzenleyiciye aktarıldı. Motora göndermek için Uygula'ya basın.`
      })
    } catch (error) {
      if (!mountedRef.current) return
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
      const updated = upsertLocalPreset({
        id,
        name: trimmed,
        payload: { version: PRESET_SCHEMA_VERSION, config: draftConfig }
      })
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

  const handleExportPresets = useCallback(async () => {
    if (presets.length === 0) return
    setPresetBusy('export')
    setPresetsError(null)
    try {
      const [{ exportPresetsToJson }, { downloadJsonFile }] = await Promise.all([
        import('#lib/local-presets-io'),
        import('#lib/file-picker')
      ])
      const json = exportPresetsToJson(presets)
      downloadJsonFile('ambiflux-profiller-v2.json', json)
      toast.success('Profiller dışa aktarıldı', {
        description: `${presets.length} profil JSON dosyası olarak indirildi.`
      })
    } catch (error) {
      if (!mountedRef.current) return
      const message = error instanceof Error ? error.message : 'Profiller dışa aktarılamadı.'
      setPresetsError(message)
      toast.danger('Dışa aktarma başarısız', { description: message })
    } finally {
      if (mountedRef.current) setPresetBusy(null)
    }
  }, [presets])

  const handleImportPresets = useCallback(async () => {
    setPresetBusy('import')
    setPresetsError(null)
    try {
      const { pickJsonFile } = await import('#lib/file-picker')
      const picked = await pickJsonFile()
      if (picked === null || !mountedRef.current) return
      const { importPresetsIntoStorage } = await import('#lib/local-presets-io')
      const { presets: nextList, importedCount } = importPresetsIntoStorage(picked.text)
      if (!mountedRef.current) return
      setPresets(nextList)
      if (nextList.length > 0) {
        setSelectedPresetId((prev) => prev ?? nextList[0]!.id)
      }
      toast.success('Profiller içe aktarıldı', {
        description: `${importedCount} profil "${picked.name}" dosyasından aktarıldı.`
      })
    } catch (error) {
      if (!mountedRef.current) return
      const message = error instanceof Error ? error.message : 'Profiller içe aktarılamadı.'
      setPresetsError(message)
      toast.danger('İçe aktarma başarısız', { description: message })
    } finally {
      if (mountedRef.current) setPresetBusy(null)
    }
  }, [])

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
  const extensionAvailable = deviceStatus?.probe?.available === true && capabilities?.isTesla !== true
  const extensionRunning = extensionAvailable && deviceStatus.state === 'running'
  const extensionActive = extensionAvailable && (deviceStatus.state === 'running' || deviceStatus.state === 'starting')
  standaloneActiveRef.current = !browserCaptureRunning && (ambientEffect !== 'off' || audioReactiveEnabled)
  const standaloneActive = standaloneActiveRef.current
  const livePreviewHex = browserCaptureRunning
    ? browserPreviewHex
    : (standaloneActive
        ? ambientPreviewHex
        : (extensionRunning ? (deviceStatus.stats?.preview ?? null) : null))
  const liveSourceLabel = browserCaptureRunning
    ? 'Tarayıcı yakalama'
    : (standaloneActive
        ? (audioReactiveEnabled && ambientEffect === 'off' ? 'Ses tepkisi' : 'Ortam efekti')
        : (extensionRunning ? 'Eklenti yakalama' : null))
  const liveFps = browserCaptureRunning
    ? browserCaptureFps
    : (standaloneActive
        ? ambientFps
        : (extensionRunning ? (deviceStatus.stats?.outputFps ?? 0) : 0))

  // What would go on the wire. Shown because it is the fastest way to see that
  // the linear decode is doing something: a mid sRGB value lands far lower in
  // linear, and that is correct, not a bug.
  const wire = useMemo(() => toLinear16(color), [color])
  const srgb = useMemo(() => toRgb8(color), [color])
  const solidCss = useMemo(() => {
    const scale = effectiveBrightness / 100
    const hex = (v: number) => Math.max(0, Math.min(255, Math.round(v * scale))).toString(16).padStart(2, '0')
    return `#${hex(srgb.r)}${hex(srgb.g)}${hex(srgb.b)}`
  }, [effectiveBrightness, srgb])

  const handleScreenViewModeChange = useCallback((mode: ScreenPreviewMode) => {
    setScreenViewMode(mode)
    try {
      localStorage.setItem('ambiflux.screenViewMode', mode)
    } catch { /* ignore */ }
  }, [])

  const handleAdaptiveModeChange = useCallback((mode: AdaptiveMode) => {
    setAdaptiveMode(mode)
    try {
      localStorage.setItem('ambiflux.adaptiveMode', mode)
      if (mode === 'auto') localStorage.setItem('ambiflux.classify', '1')
      else localStorage.removeItem('ambiflux.classify')
    } catch { /* ignore */ }
  }, [])

  const handleAllowWebGpuInferChange = useCallback((allow: boolean) => {
    setAllowWebGpuInfer(allow)
    try {
      if (allow) localStorage.setItem('ambiflux.allowWebGpuInfer', '1')
      else localStorage.removeItem('ambiflux.allowWebGpuInfer')
    } catch { /* ignore */ }
  }, [])

  const handleSignalLossModeChange = useCallback((mode: SignalLossMode) => {
    setSignalLossMode(mode)
    try {
      localStorage.setItem('ambiflux.signalLossMode', mode)
    } catch { /* ignore */ }
  }, [])

  const handleSignalTimeoutMsChange = useCallback((ms: number) => {
    const clamped = Math.max(500, Math.min(30000, Math.round(ms)))
    setSignalTimeoutMs(clamped)
    try {
      localStorage.setItem('ambiflux.signalTimeoutMs', String(clamped))
    } catch { /* ignore */ }
  }, [])

  const handleGpuCaptureEnabledChange = useCallback((enabled: boolean) => {
    setGpuCaptureEnabled(enabled)
    try {
      if (enabled) localStorage.setItem('ambiflux.gpuCaptureEnabled', '1')
      else localStorage.removeItem('ambiflux.gpuCaptureEnabled')
    } catch { /* ignore */ }
  }, [])

  const handleSubtitleMaskChange = useCallback((enabled: boolean) => {
    setSubtitleMaskEnabled(enabled)
    try {
      if (enabled) localStorage.setItem('ambiflux.subtitleMask', '1')
      else localStorage.removeItem('ambiflux.subtitleMask')
    } catch { /* ignore */ }
  }, [])

  const handleSmartLetterboxChange = useCallback((enabled: boolean) => {
    setSmartLetterboxEnabled(enabled)
    try {
      if (enabled) localStorage.setItem('ambiflux.smartLetterbox', '1')
      else localStorage.removeItem('ambiflux.smartLetterbox')
    } catch { /* ignore */ }
  }, [])

  const handleFlashGuardChange = useCallback((enabled: boolean) => {
    setFlashGuardEnabled(enabled)
    try {
      if (enabled) localStorage.setItem('ambiflux.flashGuard', '1')
      else localStorage.removeItem('ambiflux.flashGuard')
    } catch { /* ignore */ }
  }, [])

  const handleAmbientEffectChange = useCallback((effect: AmbientEffectOption) => {
    setCaptureError(null)
    standaloneActiveRef.current = !browserCaptureRunningRef.current && (effect !== 'off' || audioReactiveEnabled)
    setAmbientEffect(effect)
    if (effect !== 'off') {
      setActiveMode('capture')
      setIsEnabled(true)
    }
  }, [audioReactiveEnabled])

  const handleAudioReactiveChange = useCallback((enabled: boolean) => {
    setCaptureError(null)
    standaloneActiveRef.current = !browserCaptureRunningRef.current && (ambientEffect !== 'off' || enabled)
    setAudioReactiveEnabled(enabled)
    if (enabled) {
      setActiveMode('capture')
      setIsEnabled(true)
    }
  }, [ambientEffect])

  const serialStats = directSerial.connected ? directSerialLink.writerStats() : null

  const monitorPreview: MonitorPreviewProps = {
    colorHex: toHex(color),
    srgb,
    wire,
    solidCss,
    effectiveBrightness,
    activeMode,
    isEnabled,
    livePreviewHex,
    liveSourceLabel,
    liveFps,
    captureStream,
    screenViewMode,
    onScreenViewModeChange: handleScreenViewModeChange,
    capabilities,
    displayCaptureSupported,
    browserCaptureRunning,
    browserCaptureStarting,
    extensionAvailable,
    extensionRunning,
    extensionActive,
    extStarting,
    adaptiveMode,
    activeContentKind,
    inferenceBackend,
    inferenceLatencyMs,
    npuAvailable,
    npuReason,
    npuDetail,
    allowWebGpuInfer,
    onAdaptiveModeChange: handleAdaptiveModeChange,
    onAllowWebGpuInferChange: handleAllowWebGpuInferChange,
    ambientEffect,
    effectSpeed,
    effectTemperature,
    onAmbientEffectChange: handleAmbientEffectChange,
    onEffectSpeedChange: setEffectSpeed,
    onEffectTemperatureChange: setEffectTemperature,
    audioReactiveEnabled,
    audioCaptureSupported,
    onAudioReactiveChange: handleAudioReactiveChange,
    signalLossMode,
    signalTimeoutMs,
    onSignalLossModeChange: handleSignalLossModeChange,
    onSignalTimeoutMsChange: handleSignalTimeoutMsChange,
    gpuCaptureEnabled,
    onGpuCaptureEnabledChange: handleGpuCaptureEnabledChange,
    subtitleMaskEnabled,
    smartLetterboxEnabled,
    flashGuardEnabled,
    onSubtitleMaskChange: handleSubtitleMaskChange,
    onSmartLetterboxChange: handleSmartLetterboxChange,
    onFlashGuardChange: handleFlashGuardChange,
    calibrationMode,
    calibrationSingleIndex,
    calibrationChaseStep,
    onCalibrationModeChange: setCalibrationMode,
    onCalibrationSingleIndexChange: setCalibrationSingleIndex,
    telemetry: browserCaptureRunning ? captureTelemetry : null,
    serialStats,
    repickHint,
    captureError,
    onToggleBrowserCapture: () => { void handleToggleBrowserCapture() },
    onStartExtensionCapture: () => { void handleStartExtensionCapture() },
    onStopExtension: () => { void stopEngine() }
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 p-6">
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
        <div className="grid items-start gap-6 lg:grid-cols-12">
          <div className="flex flex-col gap-6 lg:col-span-5">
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

                <p className="text-xs text-muted">
                  Doğrusal değerlerin sRGB&apos;den belirgin düşük olması beklenir: firmware
                  hiçbir transfer fonksiyonu uygulamıyor, o yüzden kodlama burada çözülüyor.
                </p>
              </Card.Content>
            </Card>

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
                  onApply={() => { void handleApplyPreset() }}
                  onDelete={() => { void handleDeletePreset() }}
                  onExport={() => { void handleExportPresets() }}
                  onImport={() => { void handleImportPresets() }}
                  onPresetNameChange={setPresetName}
                  onSave={() => { void handleSavePreset() }}
                  onSelectPreset={setSelectedPresetId}
                />
              </Suspense>
            </DeferredSection>
          </div>

          <div className="lg:col-span-7">
            <Suspense fallback={<SectionFallback title="Monitör ve canlı önizleme" />}>
              <LayoutCard
                externalConfig={externalLayoutSync}
                preview={monitorPreview}
                onConfig={setConfig}
                onDraftConfig={setDraftConfig}
              />
            </Suspense>
          </div>
        </div>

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
                    void directSerialLink.sendUrgentFrame(frame)
                  }
                })
              }}
              onDisconnectSerial={async () => {
                if (directSerialLink.snapshot().connected) {
                  await directSerialLink.sendUrgentFrame(buildSolidAfxFrame(config, [0, 0, 0]))
                }
                await directSerialLink.disconnect()
              }}
              onExtensionCaptureStarted={() => {
                stopPageOutputsForExtension()
                void dispatchColorCommand({ mode: 'capture', brightness })
              }}
              onFirmwareFlashingChange={(flashing) => {
                firmwareFlashingRef.current = flashing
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
