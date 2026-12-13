'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Button,
  Card,
  Chip,
  Label,
  ListBox,
  NumberField,
  Select,
  Slider,
  Surface,
  Switch,
  Tabs
} from '@heroui/react'

import { LedColorPreview } from '#components/LedColorPreview'
import { LedFrame } from '#components/LedFrame'
import { LiveScreenVideo } from '#components/LiveScreenVideo'
import type { CaptureTelemetry } from '#lib/browser-capture'
import type { BrowserCapabilities } from '#lib/capabilities'
import { loadStoredConfig, storeConfig } from '#lib/config-store'
import type { ContentKind } from '#lib/content-class'
import {
  formatInferenceBackendLabel,
  type AdaptiveMode,
  type InferenceBackend
} from '#lib/content-policy'
import type { WebNnDeviceBenchmarkResult, WebNnProbeReason } from '#lib/content-webnn'
import type { SerialWriterStats } from '#lib/engine/serial'
import { TEMPERATURE_MAX, TEMPERATURE_MIN } from '#lib/engine/adjust'
import { BORDER_DEFAULTS, BORDER_MODES, type BorderMode } from '#lib/engine/border'
import {
  ADJUSTMENT_DEFAULTS,
  DEFAULT_ENGINE_CONFIG,
  MATRIX_ENGINE_CONFIG,
  SMOOTHING_MODES,
  parseEngineConfig,
  resolveLayout,
  type AdjustmentConfig,
  type BorderConfig,
  type EngineConfig,
  type LayoutConfig,
  type SmoothingConfig
} from '#lib/engine/config'
import {
  MONITOR_SIZE_PRESETS,
  applyMonitorPreset,
  applyQuickStart,
  calibrationCssAt,
  makeLedIndexStart,
  mirrorRearMount,
  nudgeStartOffset,
  reverseDirection,
  type CalibrationMode,
  type CalibrationState,
  type LedStripDensity,
  type MonitorSizePresetId
} from '#lib/engine/calibration'
import type { EffectKind } from '#lib/engine/effects'
import {
  CORNERS,
  LAYOUT_DEFAULTS,
  NO_KEYSTONE,
  type BlacklistRange,
  type Corner,
  type Keystone
} from '#lib/engine/layout'
import { COLOR_ORDERS, deriveColorOrder, type ColorOrder, type SeenChannel } from '#lib/engine/order'
import { SAMPLE_MODES, type SampleMode } from '#lib/engine/sample'
import type { SmoothingMode } from '#lib/engine/smooth'
import type { CropRect, LedRect } from '#lib/engine/types'
import type { ColorControlMode } from '#lib/extension/messages'
import { fetchConfig, saveConfig } from '#lib/extension-client'
import { frameAspect, wireOrderColor } from '#lib/preview'

/**
 * The layout editor: which LED looks where.
 *
 * The picture comes from `resolveLayout`, the same function the capture engine
 * calls to decide what each LED samples. That is the whole point of this card
 * and the reason the layout generators live under lib/engine/ rather than in
 * the extension: a preview drawn by its own code is a preview that can be
 * right while the engine is wrong, which is worse than no preview.
 *
 * Nothing here is applied as you drag. The engine is running on a strip on
 * someone's desk; a half-typed edge count must not reach it. Edits build a
 * candidate, the candidate is validated by `parseEngineConfig`, and only
 * "Uygula" sends it.
 */

const CORNER_LABEL: Record<Corner, string> = {
  'top-left': 'sol üst',
  'top-right': 'sağ üst',
  'bottom-right': 'sağ alt',
  'bottom-left': 'sol alt'
}

const KEYSTONE_CORNER_LABEL: ReadonlyArray<{ key: keyof Keystone; label: string }> = [
  { key: 'topLeft', label: 'Sol üst' },
  { key: 'topRight', label: 'Sağ üst' },
  { key: 'bottomRight', label: 'Sağ alt' },
  { key: 'bottomLeft', label: 'Sol alt' }
]

/** Hyperion's names read as the ORDER OF THE WIRE, which is the output spelling. */
const ORDER_LABEL: Record<ColorOrder, string> = {
  rgb: 'RGB (standart WS2812B)',
  rbg: 'RBG',
  grb: 'GRB',
  gbr: 'GBR',
  brg: 'BRG',
  bgr: 'BGR'
}

const SEEN_CHANNEL_LABEL: ReadonlyArray<{ channel: SeenChannel; label: string }> = [
  { channel: 'red', label: 'Kırmızı' },
  { channel: 'green', label: 'Yeşil' },
  { channel: 'blue', label: 'Mavi' }
]

const SAMPLE_MODE_LABEL: Record<SampleMode, string> = {
  mean: 'Ortalama (önerilen)',
  meanSquared: 'Kare ortalama (RMS)',
  unicolorMean: 'Tek renk ortalama (tüm ekran)',
  dominant: 'Baskın renk',
  unicolorDominant: 'Tek renk baskın (tüm ekran)',
  dominantAdvanced: 'Baskın renk (k-means)',
  unicolorDominantAdvanced: 'Tek renk baskın (k-means)'
}

const SMOOTHING_MODE_LABEL: Record<SmoothingMode, string> = {
  asymmetric: 'Asimetrik (hızlı yükseliş, yumuşak sönüm)',
  linear: 'Doğrusal',
  decay: 'Ağırlıklı ortalama (decay)'
}

const BORDER_MODE_LABEL: Record<BorderMode, string> = {
  default: 'Varsayılan',
  classic: 'Klasik',
  osd: 'OSD korumalı',
  letterbox: 'Yalnızca üst/alt (Letterbox)'
}

interface Resolved {
  config: EngineConfig
  rects: LedRect[]
}

interface Notice {
  status: 'accent' | 'success' | 'warning' | 'danger'
  text: string
}

function isExtensionAbsentError (error: string): boolean {
  return error === 'no-runtime' || /receiving end does not exist/i.test(error)
}

function cloneKeystone (source: Keystone = NO_KEYSTONE): Keystone {
  return {
    topLeft: { ...source.topLeft },
    topRight: { ...source.topRight },
    bottomRight: { ...source.bottomRight },
    bottomLeft: { ...source.bottomLeft }
  }
}

function EdgeCount ({
  label,
  value,
  minValue = 0,
  onChange
}: {
  label: string
  value: number
  minValue?: number
  onChange: (value: number) => void
}) {
  return (
    <NumberField
      maxValue={512}
      minValue={minValue}
      value={value}
      variant="secondary"
      // A cleared input reports NaN; that is a keystroke, not a layout.
      onChange={(next) => { if (Number.isFinite(next)) onChange(next) }}
    >
      <Label>{label}</Label>
      <NumberField.Group>
        <NumberField.DecrementButton />
        <NumberField.Input className="w-14" />
        <NumberField.IncrementButton />
      </NumberField.Group>
    </NumberField>
  )
}

function Fraction ({
  label,
  value,
  maxValue,
  step = 0.005,
  onChange
}: {
  label: string
  value: number
  maxValue: number
  step?: number
  onChange: (value: number) => void
}) {
  return (
    <Slider
      maxValue={maxValue}
      minValue={0}
      step={step}
      value={value}
      onChange={(next) => onChange(next as number)}
    >
      <Label>{label}</Label>
      <Slider.Output>{`${(value * 100).toFixed(1)}%`}</Slider.Output>
      <Slider.Track>
        <Slider.Fill />
        <Slider.Thumb />
      </Slider.Track>
    </Slider>
  )
}

export type ScreenPreviewMode = 'inset' | 'overlay' | 'glow' | 'off'
export type AmbientEffectOption = 'off' | EffectKind
export type SignalLossMode = 'off' | 'dim'

const EFFECT_LABELS: Record<AmbientEffectOption, string> = {
  off: 'Kapalı',
  breathing: 'Nefes',
  'warm-white': 'Sıcak beyaz',
  rainbow: 'Gökkuşağı',
  fireplace: 'Şömine'
}

const SIGNAL_LOSS_LABELS: Record<SignalLossMode, string> = {
  off: 'Kapat',
  dim: 'Loş arka plan rengi'
}

const SCREEN_VIEW_LABELS: Record<ScreenPreviewMode, string> = {
  inset: 'İç ekran (LED çerçeve)',
  overlay: 'Üst üste (yarı saydam LED)',
  glow: 'Duvar parıltısı (Ambilight)',
  off: 'Yalnız LED'
}

const ADAPTIVE_MODE_LABELS: Record<AdaptiveMode, string> = {
  off: 'Kapalı',
  auto: 'Otomatik (NPU)',
  game: 'Oyun (elle)',
  film: 'Film (elle)',
  'browser-desktop': 'Masaüstü (elle)'
}

const CONTENT_KIND_LABEL: Record<ContentKind, string> = {
  game: 'Oyun',
  film: 'Film',
  'browser-desktop': 'Masaüstü'
}

const BACKEND_LABEL: Record<InferenceBackend, string> = {
  'webnn-npu': 'WebNN NPU',
  wasm: 'WASM/CPU',
  webgpu: 'WebGPU (opt-in)',
  heuristic: 'Sezgisel (GPU %0)'
}

const CALIBRATION_MODES: readonly CalibrationMode[] = ['off', 'marker', 'chase', 'edges', 'single']

const CALIBRATION_MODE_LABEL: Record<CalibrationMode, string> = {
  off: 'Kapalı',
  marker: 'İşaretçi (0→1→2)',
  chase: 'Koşan ışık',
  edges: '4 Kenar rengi',
  single: 'Tek LED'
}

const CALIBRATION_LEGEND: Record<Exclude<CalibrationMode, 'off'>, string> = {
  marker: 'Beyaz = LED 0 · Yeşil = 1–3 · Kırmızı = 4–6 · Mavi = Son LED',
  chase: 'Hareket eden beyaz başlık şeridin fiziksel akış yönünü gösterir.',
  edges: 'Üst = Kırmızı · Sağ = Yeşil · Alt = Mavi · Sol = Sarı (kenar hizası kontrolü)',
  single: 'Seçilen tek LED beyaz, komşuları kehribar yanar; tıkladığınız veya kaydırdığınız piksel hemen yanar.'
}

export interface MonitorPreviewProps {
  colorHex: string
  srgb: { r: number, g: number, b: number }
  wire: { r: number, g: number, b: number }
  solidCss: string
  effectiveBrightness: number
  activeMode: Exclude<ColorControlMode, 'off'>
  isEnabled: boolean
  livePreviewHex: string | null
  liveSourceLabel: string | null
  liveFps: number
  captureStream: MediaStream | null
  screenViewMode: ScreenPreviewMode
  onScreenViewModeChange: (mode: ScreenPreviewMode) => void
  capabilities: BrowserCapabilities | null
  displayCaptureSupported: boolean
  browserCaptureRunning: boolean
  browserCaptureStarting: boolean
  extensionAvailable: boolean
  extensionRunning: boolean
  extensionActive: boolean
  extStarting: boolean
  adaptiveMode: AdaptiveMode
  activeContentKind: ContentKind | null
  inferenceBackend: InferenceBackend
  inferenceLatencyMs: number | null
  npuAvailable: boolean | null
  npuReason: WebNnProbeReason | null
  npuDetail: string | null
  allowWebGpuInfer: boolean
  onAdaptiveModeChange: (mode: AdaptiveMode) => void
  onAllowWebGpuInferChange: (allow: boolean) => void
  ambientEffect: AmbientEffectOption
  effectSpeed: number
  effectTemperature: number
  onAmbientEffectChange: (effect: AmbientEffectOption) => void
  onEffectSpeedChange: (speed: number) => void
  onEffectTemperatureChange: (temperature: number) => void
  audioReactiveEnabled: boolean
  audioCaptureSupported: boolean
  onAudioReactiveChange: (enabled: boolean) => void
  signalLossMode: SignalLossMode
  signalTimeoutMs: number
  onSignalLossModeChange: (mode: SignalLossMode) => void
  onSignalTimeoutMsChange: (ms: number) => void
  gpuCaptureEnabled: boolean
  onGpuCaptureEnabledChange: (enabled: boolean) => void
  subtitleMaskEnabled: boolean
  smartLetterboxEnabled: boolean
  flashGuardEnabled: boolean
  onSubtitleMaskChange: (enabled: boolean) => void
  onSmartLetterboxChange: (enabled: boolean) => void
  onFlashGuardChange: (enabled: boolean) => void
  calibrationMode: CalibrationMode
  calibrationSingleIndex: number
  calibrationChaseStep: number
  onCalibrationModeChange: (mode: CalibrationMode) => void
  onCalibrationSingleIndexChange: (index: number) => void
  telemetry: CaptureTelemetry | null
  serialStats: SerialWriterStats | null
  repickHint: string | null
  captureError: string | null
  onToggleBrowserCapture: () => void
  onStartExtensionCapture: () => void
  onStopExtension: () => void
}

export function LayoutCard ({
  onConfig,
  onDraftConfig,
  externalConfig,
  preview
}: {
  onConfig?: (config: EngineConfig) => void
  onDraftConfig?: (config: EngineConfig) => void
  externalConfig?: { config: EngineConfig; version: number } | null
  preview?: MonitorPreviewProps
}) {
  /**
   * Held in a ref so the seeding effect below depends on nothing at all. As a
   * dependency it would re-run - and re-query the extension - on every render
   * for any caller that passes an inline function, which is most of them.
   */
  const report = useRef(onConfig)
  report.current = onConfig
  const reportDraft = useRef(onDraftConfig)
  reportDraft.current = onDraftConfig

  const dirtyRef = useRef(false)
  const mountedRef = useRef(true)
  const appliedExternalVersionRef = useRef(0)

  const [draft, setDraft] = useState<EngineConfig>(DEFAULT_ENGINE_CONFIG as EngineConfig)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [saving, setSaving] = useState(false)
  const [activeTab, setActiveTab] = useState<'live' | 'wizard' | 'advanced'>('live')
  const [presetMonitor, setPresetMonitor] = useState<MonitorSizePresetId>('27-16x9')
  const [presetDensity, setPresetDensity] = useState<LedStripDensity>(60)
  const [showWireOrder, setShowWireOrder] = useState(false)

  // 2-step colour-order wizard state
  const [wizardOpen, setWizardOpen] = useState(false)
  const [sawWhenRed, setSawWhenRed] = useState<SeenChannel | null>(null)
  const [sawWhenGreen, setSawWhenGreen] = useState<SeenChannel | null>(null)
  const [wizardError, setWizardError] = useState<string | null>(null)

  const [webnnBenchRunning, setWebnnBenchRunning] = useState(false)
  const [webnnBenchResults, setWebnnBenchResults] = useState<readonly WebNnDeviceBenchmarkResult[] | null>(null)

  const handleRunWebNnBenchmark = useCallback(async () => {
    setWebnnBenchRunning(true)
    try {
      const { benchmarkWebNnDevices } = await import('#lib/content-webnn')
      const results = await benchmarkWebNnDevices({ iterations: 10 })
      if (mountedRef.current) {
        setWebnnBenchResults(results)
      }
    } finally {
      if (mountedRef.current) {
        setWebnnBenchRunning(false)
      }
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  /**
   * Where the starting configuration comes from, in order: the extension, then
   * this browser's stored copy, then the reference rig. The extension first
   * because it is the one that is actually driving LEDs - opening the editor on
   * a stale local copy and pressing Apply would silently undo whatever the
   * strip is running.
   *
   * Read after mount, never during render: the server has no localStorage and
   * no extension, so reading either while rendering would make the server's
   * HTML and the client's first paint disagree.
   */
  useEffect(() => {
    let cancelled = false
    const stored = loadStoredConfig()
    if (stored.source === 'stored') {
      setDraft(stored.config)
      report.current?.(stored.config)
    } else if (stored.problem !== undefined) {
      setNotice({
        status: 'warning',
        text: `Kayıtlı yapılandırma okunamadı: ${stored.problem}`
      })
    }
    void fetchConfig().then((live) => {
      if (cancelled || live === null || dirtyRef.current) return
      setDraft(live)
      report.current?.(live)
    })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (externalConfig == null) return
    if (externalConfig.version === appliedExternalVersionRef.current) return
    appliedExternalVersionRef.current = externalConfig.version
    dirtyRef.current = true
    // Draft only: the notice promises nothing reaches the strip before Apply,
    // so the live config is reported from apply(), not here (#76).
    setDraft(externalConfig.config)
    setNotice({ status: 'accent', text: 'Profil yüklendi. Motora göndermek için Uygula.' })
  }, [externalConfig])

  /**
   * The candidate, validated the same way the extension will validate it. The
   * last drawable layout is kept so that a momentarily impossible edit shows
   * its error without the picture disappearing - a preview that blinks out
   * while you type is a preview you stop trusting.
   */
  const lastGood = useRef<Resolved | null>(null)
  const resolved = useMemo<{ ok: true, value: Resolved } | { ok: false, message: string }>(() => {
    try {
      const config = parseEngineConfig(draft)
      const value = { config, rects: resolveLayout(config) }
      lastGood.current = value
      return { ok: true, value }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  }, [draft])

  useEffect(() => {
    if (resolved.ok) {
      reportDraft.current?.(resolved.value.config)
    }
  }, [resolved])

  const shown = resolved.ok ? resolved.value : lastGood.current
  const layout = draft.layout

  const patchDraft = useCallback((updater: (current: EngineConfig) => EngineConfig) => {
    dirtyRef.current = true
    setNotice(null)
    setDraft(updater)
  }, [])

  const patchLayout = useCallback((partial: Partial<LayoutConfig>) => {
    patchDraft((current) => ({ ...current, layout: { ...current.layout, ...partial } as LayoutConfig }))
  }, [patchDraft])

  const patchMatrixGap = useCallback((side: 'top' | 'right' | 'bottom' | 'left', value: number) => {
    patchDraft((current) => {
      if (current.layout.kind !== 'matrix') return current
      return {
        ...current,
        layout: {
          ...current.layout,
          gap: { ...current.layout.gap, [side]: value }
        }
      }
    })
  }, [patchDraft])

  const patchSmoothing = useCallback((partial: Partial<SmoothingConfig>) => {
    patchDraft((current) => ({
      ...current,
      smoothing: { mode: current.smoothing?.mode ?? 'asymmetric', ...current.smoothing, ...partial }
    }))
  }, [patchDraft])

  const patchBorder = useCallback((partial: Partial<BorderConfig>) => {
    patchDraft((current) => ({
      ...current,
      border: { ...current.border, ...partial }
    }))
  }, [patchDraft])

  const patchAdjustment = useCallback((partial: Partial<AdjustmentConfig>) => {
    patchDraft((current) => ({
      ...current,
      adjustment: { ...current.adjustment, ...partial }
    }))
  }, [patchDraft])

  const patchCrop = useCallback((partial: Partial<CropRect>) => {
    patchDraft((current) => {
      const base: CropRect = current.crop ?? { xMin: 0, xMax: 1, yMin: 0, yMax: 1 }
      return {
        ...current,
        crop: { ...base, ...partial }
      }
    })
  }, [patchDraft])

  const apply = useCallback(() => {
    if (!resolved.ok) return
    const config = resolved.value.config
    setSaving(true)
    void saveConfig(config).then((error) => {
      if (!mountedRef.current) return
      setSaving(false)

      if (error === null) {
        const failure = storeConfig(config)
        report.current?.(config)
        dirtyRef.current = false
        setNotice(failure === null
          ? { status: 'success', text: 'Uygulandı ve kaydedildi.' }
          : { status: 'warning', text: `Motora gönderildi, ama bu tarayıcıya kaydedilemedi: ${failure}` })
        return
      }

      if (isExtensionAbsentError(error)) {
        const failure = storeConfig(config)
        report.current?.(config)
        dirtyRef.current = false
        setNotice(failure === null
          ? { status: 'accent', text: 'Eklenti bağlı değil; yapılandırma yalnızca bu tarayıcıya kaydedildi.' }
          : { status: 'danger', text: `Eklenti bağlı değil ve tarayıcıya kaydedilemedi: ${failure}` })
        return
      }

      setNotice({ status: 'danger', text: `Eklenti kabul etmedi: ${error}` })
    })
  }, [resolved])

  const reset = useCallback((to: EngineConfig) => {
    dirtyRef.current = true
    // Draft only (#76): the strip and the stored copy stay as they are until
    // Apply, which stores the new config over the old one.
    setDraft(to)
    setNotice({ status: 'accent', text: 'Varsayılana döndü. Motora göndermek için Uygula.' })
  }, [])

  const handleWizardGreen = useCallback((greenSeen: SeenChannel) => {
    setSawWhenGreen(greenSeen)
    if (sawWhenRed === null) return
    try {
      const order = deriveColorOrder(sawWhenRed, greenSeen)
      setWizardError(null)
      patchDraft((current) => ({
        ...current,
        colorOrder: { ...current.colorOrder, order }
      }))
    } catch (error) {
      setWizardError(error instanceof Error ? error.message : String(error))
    }
  }, [patchDraft, sawWhenRed])

  const aspectRatio = frameAspect(layout)
  const smoothingMode: SmoothingMode = draft.smoothing?.mode ?? 'asymmetric'
  const borderEnabled = draft.border?.enabled ?? BORDER_DEFAULTS.enabled
  const borderMode: BorderMode = draft.border?.mode ?? BORDER_DEFAULTS.mode
  const borderThreshold = draft.border?.threshold ?? BORDER_DEFAULTS.threshold
  const borderBlurRemovePx = draft.border?.blurRemovePx ?? BORDER_DEFAULTS.blurRemovePx

  const adjTemperature = draft.adjustment?.temperature ?? ADJUSTMENT_DEFAULTS.temperature
  const adjSaturation = draft.adjustment?.saturationGain ?? ADJUSTMENT_DEFAULTS.saturationGain
  const adjTaper = draft.adjustment?.taper ?? ADJUSTMENT_DEFAULTS.taper
  const adjBacklightThreshold = draft.adjustment?.backlightThreshold ?? ADJUSTMENT_DEFAULTS.backlightThreshold
  const adjBacklightColored = draft.adjustment?.backlightColored ?? ADJUSTMENT_DEFAULTS.backlightColored

  const touchSized = preview?.capabilities?.isTouchPreferred === true
  const hideCaptureButton = preview !== undefined && preview.capabilities !== null && !preview.capabilities.displayMedia && !preview.browserCaptureRunning
  const safeAspect = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 16 / 9
  const overlayWidth = 1000
  const overlayHeight = Math.max(1, Math.round(overlayWidth / safeAspect))
  const useLivePreview =
    preview !== undefined &&
    shown !== null &&
    preview.activeMode === 'capture' &&
    preview.isEnabled &&
    preview.livePreviewHex !== null &&
    preview.livePreviewHex.length === shown.rects.length * 6
  const countMismatch =
    preview !== undefined &&
    shown !== null &&
    preview.activeMode === 'capture' &&
    preview.livePreviewHex !== null &&
    preview.livePreviewHex.length !== shown.rects.length * 6

  const insetTopPct = layout.kind === 'classic'
    ? Math.max(4, Math.min(45, layout.depthTopBottom * 100))
    : 10
  const insetSidePct = layout.kind === 'classic'
    ? Math.max(4, Math.min(45, layout.depthLeftRight * 100))
    : 10

  const renderLedCanvas = () => {
    if (preview === undefined || shown === null) return null
    return (
      <LedColorPreview
        aspectRatio={aspectRatio}
        colorAt={(index) => {
          if (useLivePreview && preview.livePreviewHex !== null) {
            const off = index * 6
            return `#${preview.livePreviewHex.slice(off, off + 6)}`
          }
          return preview.solidCss
        }}
        label={
          preview.effectiveBrightness > 0
            ? (useLivePreview ? `${shown.rects.length} LED canlı ekran önizlemesi` : `${shown.rects.length} LED önizlemesi`)
            : `${shown.rects.length} LED önizlemesi (aydınlatma kapalı)`
        }
        rects={shown.rects}
      />
    )
  }

  const renderLedOutlineOverlay = (opacityClass = '') => {
    if (shown === null) return null
    return (
      <svg
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 h-full w-full rounded-lg ${opacityClass}`}
        viewBox={`0 0 ${overlayWidth} ${overlayHeight}`}
      >
        {shown.rects.map((rect, at) => {
          const w = (rect.xMax - rect.xMin) * overlayWidth
          const h = (rect.yMax - rect.yMin) * overlayHeight
          if (w <= 0 || h <= 0) return null
          const isFirst = layout.kind === 'classic' && at === 0
          return (
            <rect
              fill="none"
              height={h}
              key={at}
              stroke={isFirst ? 'white' : 'rgb(255 255 255 / 0.16)'}
              strokeWidth={isFirst ? 3 : 1}
              width={w}
              x={rect.xMin * overlayWidth}
              y={rect.yMin * overlayHeight}
            />
          )
        })}
      </svg>
    )
  }

  const renderMonitorStage = () => {
    if (shown === null) return null
    const handleLedClick = layout.kind === 'classic'
      ? (index: number) => {
          patchLayout(makeLedIndexStart(layout, index))
          setNotice({
            status: 'accent',
            text: `LED ${index} artık başlangıç noktası (LED 0). Kaydetmek için Uygula'ya basın.`
          })
        }
      : undefined

    if (preview !== undefined && preview.calibrationMode !== 'off') {
      const calState: CalibrationState = {
        mode: preview.calibrationMode,
        singleIndex: preview.calibrationSingleIndex,
        chaseStep: preview.calibrationChaseStep
      }
      const clampedSingle = Math.max(0, Math.min(Math.max(0, shown.rects.length - 1), preview.calibrationSingleIndex))
      return (
        <LedFrame
          aspectRatio={aspectRatio}
          colorAt={(index, count) => calibrationCssAt(index, count, shown.rects[index], calState)}
          highlightedIndex={preview.calibrationMode === 'single' ? clampedSingle : null}
          label={`${shown.rects.length} LED kalibrasyon testi`}
          outlineFirst
          rects={shown.rects}
          showDirectionOverlay
          onSelectLed={handleLedClick}
        />
      )
    }

    if (showWireOrder || preview === undefined) {
      return (
        <LedFrame
          aspectRatio={aspectRatio}
          colorAt={wireOrderColor}
          label={`${shown.rects.length} LED'in kablo sırası ve örnekleme bölgeleri`}
          outlineFirst
          rects={shown.rects}
          showDirectionOverlay={showWireOrder}
          onSelectLed={showWireOrder ? handleLedClick : undefined}
        />
      )
    }

    const emptyScreenPrompt = preview.captureStream === null && (
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4 text-center">
        <span className="rounded-md bg-black/70 px-3 py-1.5 text-xs text-muted">
          Ekrandan Yakala (Tarayıcı) başlatıldığında canlı ekran burada görünür
        </span>
      </div>
    )

    switch (preview.screenViewMode) {
      case 'inset':
        return (
          <div className="relative w-full overflow-hidden rounded-lg bg-black" data-screen-mode="inset">
            {renderLedCanvas()}
            {renderLedOutlineOverlay()}
            <div
              className="pointer-events-none absolute overflow-hidden rounded-sm border border-white/15 bg-black/95"
              style={{
                top: `${insetTopPct}%`,
                bottom: `${insetTopPct}%`,
                left: `${insetSidePct}%`,
                right: `${insetSidePct}%`
              }}
            >
              <LiveScreenVideo
                className="h-full w-full object-contain"
                stream={preview.captureStream}
              />
              {emptyScreenPrompt}
            </div>
          </div>
        )

      case 'overlay':
        return (
          <div
            className="relative w-full overflow-hidden rounded-lg bg-black"
            data-screen-mode="overlay"
            style={{ aspectRatio: String(safeAspect) }}
          >
            <LiveScreenVideo
              className="absolute inset-0 h-full w-full object-contain"
              stream={preview.captureStream}
            />
            {emptyScreenPrompt}
            <div className="pointer-events-none absolute inset-0 opacity-55">
              {renderLedCanvas()}
            </div>
            {renderLedOutlineOverlay('opacity-90')}
          </div>
        )

      case 'glow':
        return (
          <div
            className="relative w-full overflow-hidden rounded-2xl border border-border/60 bg-black/95 p-5 sm:p-7"
            data-screen-mode="glow"
          >
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 scale-105 opacity-85 blur-2xl">
              {renderLedCanvas()}
            </div>
            <div
              className="relative w-full overflow-hidden rounded-lg border border-white/15 bg-black shadow-2xl"
              style={{ aspectRatio: String(safeAspect) }}
            >
              <LiveScreenVideo
                className="h-full w-full object-contain"
                stream={preview.captureStream}
              />
              {emptyScreenPrompt}
              {renderLedOutlineOverlay('opacity-65')}
            </div>
          </div>
        )

      case 'off':
        return (
          <div className="relative w-full" data-screen-mode="off">
            {renderLedCanvas()}
            {renderLedOutlineOverlay()}
          </div>
        )
    }
  }

  return (
    <Card variant="default">
      <Card.Header>
        <Card.Title render={(props) => <h2 {...props} />}>Monitör ve canlı önizleme</Card.Title>
        <Card.Description>
          Canlı ekran renkleri ve LED yerleşimi tek monitörde: yaptığınız kenar, köşe ve renk değişiklikleri anında buraya yansır.
        </Card.Description>
      </Card.Header>
      <Card.Content className="flex flex-col gap-5">
        {preview !== undefined && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {!hideCaptureButton && (
                  <Button
                    className={touchSized ? 'min-h-11' : undefined}
                    isDisabled={!preview.browserCaptureRunning && (!preview.displayCaptureSupported || preview.extensionActive)}
                    isPending={preview.browserCaptureStarting}
                    size={touchSized ? 'md' : 'sm'}
                    variant={preview.browserCaptureRunning ? 'danger-soft' : 'primary'}
                    onPress={preview.onToggleBrowserCapture}
                  >
                    {preview.browserCaptureRunning ? 'Yakalamayı Durdur' : 'Ekrandan Yakala (Tarayıcı)'}
                  </Button>
                )}
                {preview.extensionAvailable && (
                  preview.extensionRunning
                    ? (
                      <Button
                        className={touchSized ? 'min-h-11' : undefined}
                        size={touchSized ? 'md' : 'sm'}
                        variant="secondary"
                        onPress={preview.onStopExtension}
                      >
                        Eklentiyi Durdur
                      </Button>
                      )
                    : (
                      <Button
                        className={touchSized ? 'min-h-11' : undefined}
                        isDisabled={preview.browserCaptureRunning}
                        isPending={preview.extStarting}
                        size={touchSized ? 'md' : 'sm'}
                        variant="secondary"
                        onPress={preview.onStartExtensionCapture}
                      >
                        Eklentiyle Yakala
                      </Button>
                      )
                )}
              </div>
              {preview.liveSourceLabel !== null && (
                <Chip color={preview.isEnabled ? 'success' : 'default'} size="sm" variant="soft">
                  <Chip.Label className="tabular-nums">
                    {`${preview.liveSourceLabel} · ${Math.round(preview.liveFps)} fps`}
                  </Chip.Label>
                </Chip>
              )}
            </div>

            {preview.capabilities !== null && !preview.capabilities.displayMedia && !preview.browserCaptureRunning && (
              <p className="text-xs text-muted">
                Ekran yakalama bu tarayıcıda desteklenmiyor; sabit renk ve önizleme etkin.
              </p>
            )}

            {preview.repickHint !== null && (
              <Alert role="status" status="warning">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Title>Kaynağı yeniden seçin</Alert.Title>
                  <Alert.Description>{preview.repickHint}</Alert.Description>
                </Alert.Content>
              </Alert>
            )}

            {preview.captureError !== null && (
              <Alert role="alert" status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Title>Yakalama hatası</Alert.Title>
                  <Alert.Description>{preview.captureError}</Alert.Description>
                </Alert.Content>
              </Alert>
            )}
          </div>
        )}

        {renderMonitorStage()}

        {preview !== undefined && (preview.effectiveBrightness === 0 || countMismatch) && (
          <div className="flex flex-col gap-1">
            {preview.effectiveBrightness === 0 && (
              <p className="text-xs text-muted" role="status">
                Aydınlatma kapalı
              </p>
            )}
            {countMismatch && (
              <p className="text-xs text-warning" role="status">
                Yeni LED sayısını canlı yakalamaya aktarmak için Uygula&apos;ya basın.
              </p>
            )}
          </div>
        )}

        <Tabs
          selectedKey={activeTab}
          onSelectionChange={(key) => {
            if (key === 'live' || key === 'wizard' || key === 'advanced') {
              setActiveTab(key)
            }
          }}
        >
          <Tabs.ListContainer>
            <Tabs.List aria-label="Monitör kontrol sekmeleri">
              <Tabs.Tab id="live">
                Canlı ve Sahne
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="wizard">
                LED Sihirbazı ve Yerleşim
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="advanced">
                Gelişmiş ve Renk
                <Tabs.Indicator />
              </Tabs.Tab>
            </Tabs.List>
          </Tabs.ListContainer>

          <Tabs.Panel className="flex flex-col gap-4 pt-4" id="live">
            {preview !== undefined
              ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Select
                      value={preview.screenViewMode}
                      variant="secondary"
                      onChange={(value) => {
                        if (value !== null) preview.onScreenViewModeChange(value as ScreenPreviewMode)
                      }}
                    >
                      <Label>Canlı ekran görünümü</Label>
                      <Select.Trigger>
                        <Select.Value />
                        <Select.Indicator />
                      </Select.Trigger>
                      <Select.Popover>
                        <ListBox>
                          {(['inset', 'overlay', 'glow', 'off'] as const).map((mode) => (
                            <ListBox.Item id={mode} key={mode} textValue={SCREEN_VIEW_LABELS[mode]}>
                              {SCREEN_VIEW_LABELS[mode]}
                              <ListBox.ItemIndicator />
                            </ListBox.Item>
                          ))}
                        </ListBox>
                      </Select.Popover>
                    </Select>

                    <Select
                      value={preview.adaptiveMode}
                      variant="secondary"
                      onChange={(value) => {
                        if (value !== null) preview.onAdaptiveModeChange(value as AdaptiveMode)
                      }}
                    >
                      <Label>Sahne uyarlama (NPU)</Label>
                      <Select.Trigger>
                        <Select.Value />
                        <Select.Indicator />
                      </Select.Trigger>
                      <Select.Popover>
                        <ListBox>
                          {(['off', 'auto', 'game', 'film', 'browser-desktop'] as const).map((mode) => (
                            <ListBox.Item id={mode} key={mode} textValue={ADAPTIVE_MODE_LABELS[mode]}>
                              {ADAPTIVE_MODE_LABELS[mode]}
                              <ListBox.ItemIndicator />
                            </ListBox.Item>
                          ))}
                        </ListBox>
                      </Select.Popover>
                    </Select>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <Select
                      value={preview.ambientEffect}
                      variant="secondary"
                      onChange={(value) => {
                        if (value !== null) preview.onAmbientEffectChange(value as AmbientEffectOption)
                      }}
                    >
                      <Label>Ortam efekti</Label>
                      <Select.Trigger className="min-h-11">
                        <Select.Value />
                        <Select.Indicator />
                      </Select.Trigger>
                      <Select.Popover>
                        <ListBox>
                          {(['off', 'breathing', 'warm-white', 'rainbow', 'fireplace'] as const).map((effect) => (
                            <ListBox.Item id={effect} key={effect} textValue={EFFECT_LABELS[effect]}>
                              {EFFECT_LABELS[effect]}
                              <ListBox.ItemIndicator />
                            </ListBox.Item>
                          ))}
                        </ListBox>
                      </Select.Popover>
                    </Select>

                    <Select
                      value={preview.signalLossMode}
                      variant="secondary"
                      onChange={(value) => {
                        if (value !== null) preview.onSignalLossModeChange(value as SignalLossMode)
                      }}
                    >
                      <Label>Sinyal kesilince</Label>
                      <Select.Trigger className="min-h-11">
                        <Select.Value />
                        <Select.Indicator />
                      </Select.Trigger>
                      <Select.Popover>
                        <ListBox>
                          {(['off', 'dim'] as const).map((mode) => (
                            <ListBox.Item id={mode} key={mode} textValue={SIGNAL_LOSS_LABELS[mode]}>
                              {SIGNAL_LOSS_LABELS[mode]}
                              <ListBox.ItemIndicator />
                            </ListBox.Item>
                          ))}
                        </ListBox>
                      </Select.Popover>
                    </Select>
                  </div>

                  {(preview.ambientEffect !== 'off' || preview.signalLossMode === 'dim') && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {preview.ambientEffect !== 'off' && (
                        <Slider
                          maxValue={3}
                          minValue={0.2}
                          step={0.1}
                          value={preview.effectSpeed}
                          onChange={(value) => preview.onEffectSpeedChange(value as number)}
                        >
                          <Label>Efekt hızı</Label>
                          <Slider.Output>{`${preview.effectSpeed.toFixed(1)}×`}</Slider.Output>
                          <Slider.Track>
                            <Slider.Fill />
                            <Slider.Thumb />
                          </Slider.Track>
                        </Slider>
                      )}
                      {preview.ambientEffect === 'warm-white' && (
                        <Slider
                          maxValue={6500}
                          minValue={2000}
                          step={100}
                          value={preview.effectTemperature}
                          onChange={(value) => preview.onEffectTemperatureChange(value as number)}
                        >
                          <Label>Sıcak beyaz sıcaklığı</Label>
                          <Slider.Output>{`${preview.effectTemperature} K`}</Slider.Output>
                          <Slider.Track>
                            <Slider.Fill />
                            <Slider.Thumb />
                          </Slider.Track>
                        </Slider>
                      )}
                      {preview.signalLossMode === 'dim' && (
                        <NumberField
                          maxValue={30000}
                          minValue={500}
                          step={500}
                          value={preview.signalTimeoutMs}
                          variant="secondary"
                          onChange={(ms) => { if (Number.isFinite(ms)) preview.onSignalTimeoutMsChange(ms) }}
                        >
                          <Label>Sinyal zaman aşımı (ms)</Label>
                          <NumberField.Group>
                            <NumberField.DecrementButton />
                            <NumberField.Input className="w-20" />
                            <NumberField.IncrementButton />
                          </NumberField.Group>
                        </NumberField>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <Switch
                      aria-label="Kablo sırası (LED 0)"
                      className="min-h-11"
                      isSelected={showWireOrder}
                      size="md"
                      onChange={setShowWireOrder}
                    >
                      <Switch.Control>
                        <Switch.Thumb />
                      </Switch.Control>
                      <Switch.Content>
                        <Label>Kablo sırası (LED 0)</Label>
                      </Switch.Content>
                    </Switch>

                    <Switch
                      aria-label="Ses tepkisi"
                      className="min-h-11"
                      isDisabled={!preview.audioCaptureSupported && !preview.audioReactiveEnabled}
                      isSelected={preview.audioReactiveEnabled}
                      size="md"
                      onChange={preview.onAudioReactiveChange}
                    >
                      <Switch.Control>
                        <Switch.Thumb />
                      </Switch.Control>
                      <Switch.Content>
                        <Label>Ses tepkisi</Label>
                      </Switch.Content>
                    </Switch>

                    <Switch
                      aria-label="WebGPU yakalama hızlandırma"
                      className="min-h-11"
                      isSelected={preview.gpuCaptureEnabled}
                      size="md"
                      onChange={preview.onGpuCaptureEnabledChange}
                    >
                      <Switch.Control>
                        <Switch.Thumb />
                      </Switch.Control>
                      <Switch.Content>
                        <Label>WebGPU yakalama hızlandırma</Label>
                      </Switch.Content>
                    </Switch>

                    {preview.adaptiveMode === 'auto' && (
                      <Switch
                        aria-label="WebGPU çıkarımına izin ver"
                        className="min-h-11"
                        isSelected={preview.allowWebGpuInfer}
                        size="md"
                        onChange={preview.onAllowWebGpuInferChange}
                      >
                        <Switch.Control>
                          <Switch.Thumb />
                        </Switch.Control>
                        <Switch.Content>
                          <Label>WebGPU çıkarımına izin ver</Label>
                        </Switch.Content>
                      </Switch>
                    )}

                    {preview.adaptiveMode !== 'off' && (
                      <Chip color={preview.activeContentKind !== null ? 'accent' : 'default'} size="sm" variant="soft">
                        <Chip.Label>
                          {preview.adaptiveMode === 'auto'
                            ? `${preview.activeContentKind !== null ? CONTENT_KIND_LABEL[preview.activeContentKind] : 'Sınıf bekleniyor'} · ${BACKEND_LABEL[preview.inferenceBackend]}`
                            : `${CONTENT_KIND_LABEL[preview.adaptiveMode]} · Elle`}
                        </Chip.Label>
                      </Chip>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <Switch
                      aria-label="Altyazı / HUD maskeleme"
                      className="min-h-11"
                      isSelected={preview.subtitleMaskEnabled}
                      size="md"
                      onChange={preview.onSubtitleMaskChange}
                    >
                      <Switch.Control>
                        <Switch.Thumb />
                      </Switch.Control>
                      <Switch.Content>
                        <Label>Altyazı / HUD maskeleme</Label>
                      </Switch.Content>
                    </Switch>

                    <Switch
                      aria-label="Akıllı siyah kenar ayrımı"
                      className="min-h-11"
                      isSelected={preview.smartLetterboxEnabled}
                      size="md"
                      onChange={preview.onSmartLetterboxChange}
                    >
                      <Switch.Control>
                        <Switch.Thumb />
                      </Switch.Control>
                      <Switch.Content>
                        <Label>Akıllı siyah kenar ayrımı</Label>
                      </Switch.Content>
                    </Switch>

                    <Switch
                      aria-label="Flaş / strobe göz koruması"
                      className="min-h-11"
                      isSelected={preview.flashGuardEnabled}
                      size="md"
                      onChange={preview.onFlashGuardChange}
                    >
                      <Switch.Control>
                        <Switch.Thumb />
                      </Switch.Control>
                      <Switch.Content>
                        <Label>Flaş / strobe göz koruması</Label>
                      </Switch.Content>
                    </Switch>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-mono text-xs text-muted tabular-nums" data-testid="npu-diagnostic-readout" role="status">
                      {`Çıkarım: ${formatInferenceBackendLabel(preview.inferenceBackend)} · ${preview.inferenceLatencyMs !== null ? `${preview.inferenceLatencyMs.toFixed(1)} ms` : '0.0 ms'} · WebNN NPU: ${preview.npuAvailable === true ? 'hazır' : preview.npuAvailable === false ? 'yok' : 'beklemede'}`}
                    </p>
                    <Button
                      isDisabled={webnnBenchRunning}
                      size="sm"
                      variant="secondary"
                      onPress={() => { void handleRunWebNnBenchmark() }}
                    >
                      {webnnBenchRunning ? 'Ölçülüyor…' : 'NPU / WebNN testi'}
                    </Button>
                  </div>

                  {webnnBenchResults !== null && (
                    <Surface className="flex flex-col gap-1.5 rounded-xl p-3 font-mono text-xs tabular-nums" data-testid="webnn-benchmark-results" variant="secondary">
                      <span className="text-muted">WebNN donanım tanılaması (10 geçiş ort.)</span>
                      {webnnBenchResults.map((row) => (
                        <div key={row.deviceType} className="flex flex-wrap items-center justify-between gap-2">
                          <span className="uppercase">{row.deviceType}</span>
                          <span>
                            {row.available
                              ? `${row.latencyMs !== null ? `${row.latencyMs.toFixed(2)} ms` : 'hazır'}${row.supportedOps.length > 0 ? ` · ${row.supportedOps.length} op` : ''}`
                              : row.reason === 'no-api'
                                ? 'API kapalı'
                                : 'kullanılamıyor'}
                          </span>
                        </div>
                      ))}
                    </Surface>
                  )}

                  {preview.npuAvailable === false && preview.npuDetail !== null && (
                    <Alert role="status" status="accent">
                      <Alert.Indicator />
                      <Alert.Content>
                        <Alert.Title>
                          {preview.npuReason === 'no-api'
                            ? 'WebNN NPU tarayıcı bayrağı kapalı'
                            : 'WebNN NPU bağlamı kullanılamıyor'}
                        </Alert.Title>
                        <Alert.Description>{preview.npuDetail}</Alert.Description>
                      </Alert.Content>
                    </Alert>
                  )}

                  {preview.npuAvailable === true && (
                    <Alert role="status" status="success">
                      <Alert.Indicator />
                      <Alert.Content>
                        <Alert.Title>WebNN NPU bağlamı hazır</Alert.Title>
                        <Alert.Description>
                          Sahne uyarlama &quot;Otomatik (NPU)&quot; seçildiğinde yerel WebNN NPU grafı harici GPU yükü olmadan (~%0) çalışır.
                        </Alert.Description>
                      </Alert.Content>
                    </Alert>
                  )}

                  <Surface className="rounded-xl p-3 font-mono text-xs tabular-nums" variant="secondary">
                    <div className="flex justify-between">
                      <span className="text-muted">seçilen</span>
                      <span>{preview.colorHex}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted">sRGB 8-bit</span>
                      <span>{preview.srgb.r}, {preview.srgb.g}, {preview.srgb.b}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted">tele giden (doğrusal 16-bit)</span>
                      <span>{preview.wire.r}, {preview.wire.g}, {preview.wire.b}</span>
                    </div>
                    {preview.telemetry !== null && (
                      <>
                        <div className="flex justify-between">
                          <span className="text-muted">gecikme p50 / p95</span>
                          <span>{`${preview.telemetry.latencyP50Ms.toFixed(1)} / ${preview.telemetry.latencyP95Ms.toFixed(1)} ms`}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted">jitter / hedef hız</span>
                          <span>{`${preview.telemetry.jitterMs.toFixed(1)} ms · ${preview.telemetry.targetOutputHz} Hz`}</span>
                        </div>
                      </>
                    )}
                    {preview.serialStats !== null && (
                      <div className="flex justify-between">
                        <span className="text-muted">seri yazılan / adımlanan / düşen</span>
                        <span>{`${preview.serialStats.written} / ${preview.serialStats.paced} / ${preview.serialStats.dropped}`}</span>
                      </div>
                    )}
                  </Surface>
                </>
                )
              : (
                <p className="text-xs text-muted">
                  Canlı önizleme denetimleri bağlı değil; LED yerleşimini ve renk ayarlarını diğer sekmelerden düzenleyebilirsiniz.
                </p>
                )}
          </Tabs.Panel>

          <Tabs.Panel className="flex flex-col gap-5 pt-4" id="wizard">

        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <span className="text-muted">
            {shown === null ? '—' : `${shown.rects.length} LED`}
            {layout.kind === 'classic' && ' · beyaz çerçeveli olan LED 0'}
          </span>
          <Select
            className="w-44"
            value={layout.kind}
            variant="secondary"
            onChange={(value) => {
              if (value === null) return
              dirtyRef.current = true
              const hadExtras =
                draft.blacklist.length > 0 ||
                (draft.layout.kind === 'classic' && draft.layout.keystone !== undefined)
              setNotice(hadExtras
                ? { status: 'warning', text: 'Yerleşim türü değiştiği için kara liste veya yamukluk ayarı sıfırlandı; kanal sırası ve motor ayarları korundu.' }
                : null)
              setDraft((current) => {
                const base = (value === 'matrix' ? MATRIX_ENGINE_CONFIG : DEFAULT_ENGINE_CONFIG) as EngineConfig
                return {
                  ...base,
                  colorOrder: current.colorOrder,
                  ...(current.sampleMode !== undefined ? { sampleMode: current.sampleMode } : {}),
                  ...(current.smoothing !== undefined ? { smoothing: current.smoothing } : {}),
                  ...(current.border !== undefined ? { border: current.border } : {}),
                  ...(current.adjustment !== undefined ? { adjustment: current.adjustment } : {}),
                  ...(current.crop !== undefined ? { crop: current.crop } : {})
                }
              })
            }}
          >
            <Label>Yerleşim türü</Label>
            <Select.Trigger>
              <Select.Value />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                <ListBox.Item id="classic" textValue="Kenar çerçevesi">
                  Kenar çerçevesi
                  <ListBox.ItemIndicator />
                </ListBox.Item>
                <ListBox.Item id="matrix" textValue="Matris">
                  Matris
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              </ListBox>
            </Select.Popover>
          </Select>
        </div>

        {layout.kind === 'classic'
          ? (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <EdgeCount label="Üst" value={layout.top} onChange={(top) => patchLayout({ top })} />
                <EdgeCount label="Sağ" value={layout.right} onChange={(right) => patchLayout({ right })} />
                <EdgeCount label="Alt" value={layout.bottom} onChange={(bottom) => patchLayout({ bottom })} />
                <EdgeCount label="Sol" value={layout.left} onChange={(left) => patchLayout({ left })} />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Fraction
                  label="Üst/alt bant derinliği (yüksekliğin oranı)"
                  maxValue={0.5}
                  value={layout.depthTopBottom}
                  onChange={(depthTopBottom) => patchLayout({ depthTopBottom })}
                />
                <Fraction
                  label="Yan bant derinliği (genişliğin oranı)"
                  maxValue={0.5}
                  value={layout.depthLeftRight}
                  onChange={(depthLeftRight) => patchLayout({ depthLeftRight })}
                />
              </div>

              <Surface className="flex flex-col gap-3 rounded-xl border border-border/50 p-4" variant="secondary">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium">Kolay Başlangıç ve Yön Sihirbazı</span>
                  <Chip color="default" size="sm" variant="soft">
                    <Chip.Label>
                      {`${CORNER_LABEL[layout.start]} · ${layout.clockwise ? 'Saat yönünde ↻' : 'Saat yönü tersi ↺'} · kaydırma ${layout.offset ?? 0}`}
                    </Chip.Label>
                  </Chip>
                </div>

                {preview !== undefined && (
                  <div className="flex flex-col gap-2">
                    <span className="text-xs text-muted">Canlı şerit testi (önizleme + bağlı USB şerit)</span>
                    <div className="flex flex-wrap gap-2">
                      {CALIBRATION_MODES.map((mode) => (
                        <Button
                          className={touchSized ? 'min-h-11' : undefined}
                          key={mode}
                          size="sm"
                          variant={preview.calibrationMode === mode ? 'primary' : 'secondary'}
                          onPress={() => preview.onCalibrationModeChange(mode)}
                        >
                          {CALIBRATION_MODE_LABEL[mode]}
                        </Button>
                      ))}
                    </div>
                    {preview.calibrationMode !== 'off' && (
                      <p className="text-xs text-muted" role="status">
                        {CALIBRATION_LEGEND[preview.calibrationMode]}
                      </p>
                    )}
                    {preview.calibrationMode === 'single' && shown !== null && shown.rects.length > 0 && (
                      <div className="flex flex-wrap items-end gap-3 pt-1">
                        <Slider
                          className="min-w-48 flex-1"
                          maxValue={Math.max(0, shown.rects.length - 1)}
                          minValue={0}
                          step={1}
                          value={Math.max(0, Math.min(shown.rects.length - 1, preview.calibrationSingleIndex))}
                          onChange={(value) => preview.onCalibrationSingleIndexChange(value as number)}
                        >
                          <Label>Tek LED konumu</Label>
                          <Slider.Output>
                            {`LED ${Math.max(0, Math.min(shown.rects.length - 1, preview.calibrationSingleIndex))}`}
                          </Slider.Output>
                          <Slider.Track>
                            <Slider.Fill />
                            <Slider.Thumb />
                          </Slider.Track>
                        </Slider>
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="secondary"
                            onPress={() => {
                              const count = shown.rects.length
                              preview.onCalibrationSingleIndexChange(
                                ((preview.calibrationSingleIndex - 1) % count + count) % count
                              )
                            }}
                          >
                            ◀ -1
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onPress={() => {
                              const count = shown.rects.length
                              preview.onCalibrationSingleIndexChange((preview.calibrationSingleIndex + 1) % count)
                            }}
                          >
                            +1 ▶
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-col gap-2">
                  <span className="text-xs text-muted">Hızlı monitör boyutu hesaplayıcı</span>
                  <div className="flex flex-wrap items-end gap-2">
                    <Select
                      className="min-w-44 flex-1"
                      value={presetMonitor}
                      variant="secondary"
                      onChange={(value) => {
                        if (value !== null) setPresetMonitor(value as MonitorSizePresetId)
                      }}
                    >
                      <Label>Monitör boyutu</Label>
                      <Select.Trigger>
                        <Select.Value />
                        <Select.Indicator />
                      </Select.Trigger>
                      <Select.Popover>
                        <ListBox>
                          {MONITOR_SIZE_PRESETS.map((preset) => (
                            <ListBox.Item id={preset.id} key={preset.id} textValue={preset.label}>
                              {preset.label}
                              <ListBox.ItemIndicator />
                            </ListBox.Item>
                          ))}
                        </ListBox>
                      </Select.Popover>
                    </Select>

                    <Select
                      className="w-40"
                      value={String(presetDensity)}
                      variant="secondary"
                      onChange={(value) => {
                        if (value !== null) setPresetDensity(Number(value) as LedStripDensity)
                      }}
                    >
                      <Label>Şerit yoğunluğu</Label>
                      <Select.Trigger>
                        <Select.Value />
                        <Select.Indicator />
                      </Select.Trigger>
                      <Select.Popover>
                        <ListBox>
                          <ListBox.Item id="30" textValue="30 LED/m">
                            30 LED/m
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                          <ListBox.Item id="60" textValue="60 LED/m (önerilen)">
                            60 LED/m (önerilen)
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                          <ListBox.Item id="144" textValue="144 LED/m">
                            144 LED/m
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                        </ListBox>
                      </Select.Popover>
                    </Select>

                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() => {
                        const next = applyMonitorPreset(layout, presetMonitor, presetDensity)
                        patchLayout(next)
                        const total = next.top + next.right + next.bottom + next.left
                        setNotice({
                          status: 'accent',
                          text: `Hesaplanan yerleşim: Üst ${next.top}, Sağ ${next.right}, Alt ${next.bottom}, Sol ${next.left} (toplam ${total} LED). Kaydetmek için Uygula'ya basın.`
                        })
                      }}
                    >
                      Kenar sayılarını doldur
                    </Button>
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <span className="text-xs text-muted">Hızlı başlangıç noktası (LED 0)</span>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() => patchLayout(applyQuickStart(layout, layout.clockwise ? 'top-left-cw' : 'top-left-ccw'))}
                    >
                      Sol üst
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() => patchLayout(applyQuickStart(layout, layout.clockwise ? 'top-right-cw' : 'top-right-ccw'))}
                    >
                      Sağ üst
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() => patchLayout(applyQuickStart(layout, layout.clockwise ? 'bottom-right-cw' : 'bottom-right-ccw'))}
                    >
                      Sağ alt
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() => patchLayout(applyQuickStart(layout, layout.clockwise ? 'bottom-left-cw' : 'bottom-left-ccw'))}
                    >
                      Sol alt
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() => patchLayout(applyQuickStart(layout, layout.clockwise ? 'bottom-center-cw' : 'bottom-center-ccw'))}
                    >
                      Alt orta
                    </Button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={() => patchLayout(reverseDirection(layout))}
                  >
                    Yönü ters çevir (↻ ↔ ↺)
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={() => patchLayout(mirrorRearMount(layout))}
                  >
                    Arkadan montaj yaptım (Sol ↔ Sağ)
                  </Button>
                  <div className="flex items-center gap-1.5">
                    {([-5, -1, 1, 5] as const).map((delta) => (
                      <Button
                        key={delta}
                        size="sm"
                        variant="secondary"
                        onPress={() => patchLayout(nudgeStartOffset(layout, delta))}
                      >
                        {delta > 0 ? `+${delta}` : `${delta}`}
                      </Button>
                    ))}
                  </div>
                </div>

                <p className="text-xs text-muted">
                  Önizlemede herhangi bir LED&apos;e tıklayarak onu doğrudan LED 0 yapabilirsiniz (ekrana önden bakış).
                </p>
              </Surface>

              <div className="flex flex-wrap items-end gap-4">
                <Select
                  className="w-40"
                  value={layout.start}
                  variant="secondary"
                  onChange={(value) => {
                    if (value === null) return
                    patchLayout({ start: value as Corner })
                  }}
                >
                  <Label>Şeridin başladığı köşe</Label>
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      {CORNERS.map((corner) => (
                        <ListBox.Item id={corner} key={corner} textValue={CORNER_LABEL[corner]}>
                          {CORNER_LABEL[corner]}
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                      ))}
                    </ListBox>
                  </Select.Popover>
                </Select>

                <NumberField
                  className="w-36"
                  value={layout.offset ?? LAYOUT_DEFAULTS.offset}
                  variant="secondary"
                  onChange={(offset) => { if (Number.isFinite(offset)) patchLayout({ offset }) }}
                >
                  <Label>Köşeden kaç LED sonra</Label>
                  <NumberField.Group>
                    <NumberField.DecrementButton />
                    <NumberField.Input className="w-12" />
                    <NumberField.IncrementButton />
                  </NumberField.Group>
                </NumberField>

                <Switch
                  aria-label="Saat yönünde"
                  className="min-h-11"
                  isSelected={layout.clockwise}
                  size="md"
                  onChange={(clockwise) => patchLayout({ clockwise })}
                >
                  <Switch.Control>
                    <Switch.Thumb />
                  </Switch.Control>
                  <Switch.Content>
                    <Label>Saat yönünde</Label>
                  </Switch.Content>
                </Switch>
              </div>
            </>
            )
          : (
            <div className="flex flex-col gap-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <EdgeCount label="Kolon" minValue={1} value={layout.columns} onChange={(columns) => patchLayout({ columns })} />
                <EdgeCount label="Satır" minValue={1} value={layout.rows} onChange={(rows) => patchLayout({ rows })} />
                <Select
                  value={layout.cabling}
                  variant="secondary"
                  onChange={(value) => {
                    if (value === null) return
                    patchLayout({ cabling: value as 'snake' | 'parallel' })
                  }}
                >
                  <Label>Kablolama</Label>
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      <ListBox.Item id="snake" textValue="Yılan (sıra sonunda geri döner)">
                        Yılan (sıra sonunda geri döner)
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                      <ListBox.Item id="parallel" textValue="Paralel (her sıra aynı yönde)">
                        Paralel (her sıra aynı yönde)
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                    </ListBox>
                  </Select.Popover>
                </Select>
                <Select
                  value={layout.direction}
                  variant="secondary"
                  onChange={(value) => {
                    if (value === null) return
                    patchLayout({ direction: value as 'horizontal' | 'vertical' })
                  }}
                >
                  <Label>Tarama yönü</Label>
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      <ListBox.Item id="horizontal" textValue="Yatay">
                        Yatay
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                      <ListBox.Item id="vertical" textValue="Dikey">
                        Dikey
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                    </ListBox>
                  </Select.Popover>
                </Select>
                <Select
                  value={layout.start}
                  variant="secondary"
                  onChange={(value) => {
                    if (value === null) return
                    patchLayout({ start: value as Corner })
                  }}
                >
                  <Label>Başlangıç köşesi</Label>
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      {CORNERS.map((corner) => (
                        <ListBox.Item id={corner} key={corner} textValue={CORNER_LABEL[corner]}>
                          {CORNER_LABEL[corner]}
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                      ))}
                    </ListBox>
                  </Select.Popover>
                </Select>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Fraction
                  label="Üst boşluk"
                  maxValue={0.5}
                  step={0.01}
                  value={layout.gap?.top ?? 0}
                  onChange={(v) => patchMatrixGap('top', v)}
                />
                <Fraction
                  label="Sağ boşluk"
                  maxValue={0.5}
                  step={0.01}
                  value={layout.gap?.right ?? 0}
                  onChange={(v) => patchMatrixGap('right', v)}
                />
                <Fraction
                  label="Alt boşluk"
                  maxValue={0.5}
                  step={0.01}
                  value={layout.gap?.bottom ?? 0}
                  onChange={(v) => patchMatrixGap('bottom', v)}
                />
                <Fraction
                  label="Sol boşluk"
                  maxValue={0.5}
                  step={0.01}
                  value={layout.gap?.left ?? 0}
                  onChange={(v) => patchMatrixGap('left', v)}
                />
              </div>
            </div>
            )}

          </Tabs.Panel>

          <Tabs.Panel className="flex flex-col gap-5 pt-4" id="advanced">
              {layout.kind === 'classic' && (
                <div className="flex flex-col gap-4">
                  <h4 className="text-sm font-semibold">Kenar ve yamukluk geometrisi</h4>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Fraction
                      label="Bant örtüşmesi"
                      maxValue={0.5}
                      step={0.01}
                      value={layout.overlap ?? LAYOUT_DEFAULTS.overlap}
                      onChange={(overlap) => patchLayout({ overlap })}
                    />
                    <Fraction
                      label="Köşe boşluğu (şerit köşeye yetişmiyorsa)"
                      maxValue={0.25}
                      value={layout.edgeGap ?? LAYOUT_DEFAULTS.edgeGap}
                      onChange={(edgeGap) => patchLayout({ edgeGap })}
                    />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <NumberField
                      formatOptions={{ maximumFractionDigits: 3 }}
                      minValue={0.2}
                      step={0.01}
                      value={layout.aspectRatio ?? LAYOUT_DEFAULTS.aspectRatio}
                      variant="secondary"
                      onChange={(aspect) => { if (Number.isFinite(aspect)) patchLayout({ aspectRatio: aspect }) }}
                    >
                      <Label>En/boy oranı</Label>
                      <NumberField.Group>
                        <NumberField.DecrementButton />
                        <NumberField.Input className="w-16" />
                        <NumberField.IncrementButton />
                      </NumberField.Group>
                    </NumberField>
                    <NumberField
                      minValue={0}
                      value={layout.gap?.position ?? 0}
                      variant="secondary"
                      onChange={(position) => {
                        if (!Number.isFinite(position)) return
                        patchLayout({ gap: { position, length: layout.gap?.length ?? 0 } })
                      }}
                    >
                      <Label>Eksik bölüm başlangıcı</Label>
                      <NumberField.Group>
                        <NumberField.DecrementButton />
                        <NumberField.Input className="w-14" />
                        <NumberField.IncrementButton />
                      </NumberField.Group>
                    </NumberField>
                    <NumberField
                      minValue={0}
                      value={layout.gap?.length ?? 0}
                      variant="secondary"
                      onChange={(length) => {
                        if (!Number.isFinite(length)) return
                        patchLayout({ gap: { position: layout.gap?.position ?? 0, length } })
                      }}
                    >
                      <Label>Eksik LED sayısı</Label>
                      <NumberField.Group>
                        <NumberField.DecrementButton />
                        <NumberField.Input className="w-14" />
                        <NumberField.IncrementButton />
                      </NumberField.Group>
                    </NumberField>
                  </div>
                  <p className="text-xs text-muted">
                    Köşe boşluğu yükseklik oranı olarak veriliyor ve yatayda en/boy
                    oranıyla ölçekleniyor, böylece dört kenarda da aynı fiziksel
                    mesafe oluyor. Eksik bölüm, şeridin hiç uğramadığı yeri geometrik
                    sırada anlatır: sonraki LED&apos;ler öne kayar, çünkü kabloda da kayıyorlar.
                  </p>

                  <div className="flex flex-col gap-3 border-t border-default/30 pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Switch
                        aria-label="Yamukluk (Keystone) köşe düzeltmesi"
                        className="min-h-11"
                        isSelected={layout.keystone !== undefined}
                        size="md"
                        onChange={(enabled) => {
                          if (enabled) {
                            patchLayout({ keystone: cloneKeystone() })
                          } else {
                            patchDraft((current) => {
                              if (current.layout.kind !== 'classic') return current
                              const { keystone: _removed, ...rest } = current.layout
                              return { ...current, layout: { ...rest } }
                            })
                          }
                        }}
                      >
                        <Switch.Control>
                          <Switch.Thumb />
                        </Switch.Control>
                        <Switch.Content>
                          <Label>Yamukluk (Keystone) köşe düzeltmesi</Label>
                        </Switch.Content>
                      </Switch>
                      {layout.keystone !== undefined && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onPress={() => patchLayout({ keystone: cloneKeystone() })}
                        >
                          Köşeleri sıfırla
                        </Button>
                      )}
                    </div>

                    {layout.keystone !== undefined && (
                      <div className="grid gap-3 sm:grid-cols-2">
                        {KEYSTONE_CORNER_LABEL.map(({ key, label }) => {
                          const pt = layout.keystone![key]
                          return (
                            <div className="flex flex-col gap-2 rounded-lg border border-default/30 p-3" key={key}>
                              <span className="text-xs font-medium">{label}</span>
                              <div className="flex flex-wrap gap-3">
                                <NumberField
                                  formatOptions={{ maximumFractionDigits: 3 }}
                                  maxValue={1}
                                  minValue={0}
                                  step={0.005}
                                  value={pt.x}
                                  variant="secondary"
                                  onChange={(x) => {
                                    if (!Number.isFinite(x)) return
                                    const next = cloneKeystone(layout.keystone)
                                    next[key].x = x
                                    patchLayout({ keystone: next })
                                  }}
                                >
                                  <Label>{`${label} X`}</Label>
                                  <NumberField.Group>
                                    <NumberField.DecrementButton />
                                    <NumberField.Input className="w-16" />
                                    <NumberField.IncrementButton />
                                  </NumberField.Group>
                                </NumberField>
                                <NumberField
                                  formatOptions={{ maximumFractionDigits: 3 }}
                                  maxValue={1}
                                  minValue={0}
                                  step={0.005}
                                  value={pt.y}
                                  variant="secondary"
                                  onChange={(y) => {
                                    if (!Number.isFinite(y)) return
                                    const next = cloneKeystone(layout.keystone)
                                    next[key].y = y
                                    patchLayout({ keystone: next })
                                  }}
                                >
                                  <Label>{`${label} Y`}</Label>
                                  <NumberField.Group>
                                    <NumberField.DecrementButton />
                                    <NumberField.Input className="w-16" />
                                    <NumberField.IncrementButton />
                                  </NumberField.Group>
                                </NumberField>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className={layout.kind === 'classic' ? 'flex flex-col gap-3 border-t border-default/30 pt-4' : 'flex flex-col gap-3'}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold">Kara liste (Blacklist)</h4>
                    <p className="text-xs text-muted">
                      Kabloda bağlı olup hiç yanmaması gereken LED aralıkları (tel sırasına göre).
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={() => {
                      patchDraft((current) => ({
                        ...current,
                        blacklist: [...current.blacklist, { start: 0, length: 1 }]
                      }))
                    }}
                  >
                    Aralık ekle
                  </Button>
                </div>

                {draft.blacklist.length === 0
                  ? <p className="text-xs text-muted">Kara liste aralığı yok.</p>
                  : (
                    <div className="flex flex-col gap-2">
                      {draft.blacklist.map((range: BlacklistRange, index: number) => (
                        <div className="flex flex-wrap items-end gap-3 rounded-lg border border-default/30 p-3" key={index}>
                          <NumberField
                            minValue={0}
                            value={range.start}
                            variant="secondary"
                            onChange={(start) => {
                              if (!Number.isFinite(start)) return
                              patchDraft((current) => ({
                                ...current,
                                blacklist: current.blacklist.map((item, i) => (i === index ? { ...item, start } : item))
                              }))
                            }}
                          >
                            <Label>{`Aralık ${index + 1} başlangıç`}</Label>
                            <NumberField.Group>
                              <NumberField.DecrementButton />
                              <NumberField.Input className="w-16" />
                              <NumberField.IncrementButton />
                            </NumberField.Group>
                          </NumberField>
                          <NumberField
                            minValue={1}
                            value={range.length}
                            variant="secondary"
                            onChange={(length) => {
                              if (!Number.isFinite(length)) return
                              patchDraft((current) => ({
                                ...current,
                                blacklist: current.blacklist.map((item, i) => (i === index ? { ...item, length } : item))
                              }))
                            }}
                          >
                            <Label>LED sayısı</Label>
                            <NumberField.Group>
                              <NumberField.DecrementButton />
                              <NumberField.Input className="w-16" />
                              <NumberField.IncrementButton />
                            </NumberField.Group>
                          </NumberField>
                          <Button
                            aria-label={`Kara liste aralığı ${index + 1} kaldır`}
                            size="sm"
                            variant="danger-soft"
                            onPress={() => {
                              patchDraft((current) => ({
                                ...current,
                                blacklist: current.blacklist.filter((_, i) => i !== index)
                              }))
                            }}
                          >
                            Kaldır
                          </Button>
                        </div>
                      ))}
                    </div>
                    )}
              </div>

              <div className="flex flex-col gap-4 border-t border-default/30 pt-4">
                <h4 className="text-sm font-semibold">Örnekleme ve yumuşatma</h4>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Select
                    value={draft.sampleMode ?? 'mean'}
                    variant="secondary"
                    onChange={(value) => {
                      if (value === null) return
                      patchDraft((current) => ({ ...current, sampleMode: value as SampleMode }))
                    }}
                  >
                    <Label>Örnekleme modu</Label>
                    <Select.Trigger>
                      <Select.Value />
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        {SAMPLE_MODES.map((mode) => (
                          <ListBox.Item id={mode} key={mode} textValue={SAMPLE_MODE_LABEL[mode]}>
                            {SAMPLE_MODE_LABEL[mode]}
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                        ))}
                      </ListBox>
                    </Select.Popover>
                  </Select>

                  <Select
                    value={smoothingMode}
                    variant="secondary"
                    onChange={(value) => {
                      if (value === null) return
                      const mode = value as SmoothingMode
                      // Decay needs a non-zero window (#59): lift a 0 ms setting to 1 ms.
                      const lift = mode === 'decay' && draft.smoothing?.settlingMs === 0 ? { settlingMs: 1 } : {}
                      patchSmoothing({ mode, ...lift })
                    }}
                  >
                    <Label>Yumuşatma modu</Label>
                    <Select.Trigger>
                      <Select.Value />
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        {SMOOTHING_MODES.map((mode) => (
                          <ListBox.Item id={mode} key={mode} textValue={SMOOTHING_MODE_LABEL[mode]}>
                            {SMOOTHING_MODE_LABEL[mode]}
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                        ))}
                      </ListBox>
                    </Select.Popover>
                  </Select>
                </div>

              <div className="flex flex-wrap items-end gap-4">
                  {smoothingMode !== 'asymmetric' && (
                    <NumberField
                      maxValue={5000}
                      minValue={smoothingMode === 'decay' ? 1 : 0}
                      step={10}
                      value={draft.smoothing?.settlingMs ?? 150}
                      variant="secondary"
                      onChange={(settlingMs) => { if (Number.isFinite(settlingMs)) patchSmoothing({ settlingMs }) }}
                    >
                      <Label>Yerleşme süresi (ms)</Label>
                      <NumberField.Group>
                        <NumberField.DecrementButton />
                        <NumberField.Input className="w-20" />
                        <NumberField.IncrementButton />
                      </NumberField.Group>
                    </NumberField>
                  )}
                  {smoothingMode === 'decay' && (
                    <NumberField
                      formatOptions={{ maximumFractionDigits: 1 }}
                      maxValue={50}
                      minValue={1}
                      step={0.5}
                      value={draft.smoothing?.decay ?? 1}
                      variant="secondary"
                      onChange={(decay) => { if (Number.isFinite(decay)) patchSmoothing({ decay }) }}
                    >
                      <Label>Decay ağırlığı</Label>
                      <NumberField.Group>
                        <NumberField.DecrementButton />
                        <NumberField.Input className="w-16" />
                        <NumberField.IncrementButton />
                      </NumberField.Group>
                    </NumberField>
                  )}
                  <Switch
                    aria-label="Zamansal dither (16-bit, firmware)"
                    className="min-h-11"
                    isSelected={draft.smoothing?.dither ?? false}
                    size="md"
                    onChange={(dither) => patchSmoothing({ dither })}
                  >
                    <Switch.Control>
                      <Switch.Thumb />
                    </Switch.Control>
                    <Switch.Content>
                      <Label>Zamansal dither (16-bit, firmware)</Label>
                    </Switch.Content>
                  </Switch>

                  <Switch
                    aria-label="Algısal yumuşatma (OKLab/OKLCH)"
                    className="min-h-11"
                    isSelected={draft.smoothing?.colorSpace === 'oklab'}
                    size="md"
                    onChange={(oklab) => patchSmoothing({ colorSpace: oklab ? 'oklab' : 'linear' })}
                  >
                    <Switch.Control>
                      <Switch.Thumb />
                    </Switch.Control>
                    <Switch.Content>
                      <Label>Algısal yumuşatma (OKLab/OKLCH)</Label>
                    </Switch.Content>
                  </Switch>
                </div>
              </div>

              <div className="flex flex-col gap-4 border-t border-default/30 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold">Ekran kırpma alanı (Crop)</h4>
                    <p className="text-xs text-muted">
                      Ultra-geniş veya pencere içi içerikte örnekleme bölgesini [0, 1] normalize koordinatlarla daraltın.
                    </p>
                  </div>
                  {draft.crop !== undefined && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() => {
                        patchDraft((current) => {
                          const { crop: _removed, ...rest } = current
                          return rest
                        })
                      }}
                    >
                      Kırpmayı sıfırla
                    </Button>
                  )}
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Slider
                    maxValue={0.99}
                    minValue={0}
                    step={0.01}
                    value={draft.crop?.xMin ?? 0}
                    onChange={(value) => patchCrop({ xMin: value as number })}
                  >
                    <Label>Sol (xMin)</Label>
                    <Slider.Output>{`${((draft.crop?.xMin ?? 0) * 100).toFixed(0)}%`}</Slider.Output>
                    <Slider.Track>
                      <Slider.Fill />
                      <Slider.Thumb />
                    </Slider.Track>
                  </Slider>

                  <Slider
                    maxValue={1}
                    minValue={0.01}
                    step={0.01}
                    value={draft.crop?.xMax ?? 1}
                    onChange={(value) => patchCrop({ xMax: value as number })}
                  >
                    <Label>Sağ (xMax)</Label>
                    <Slider.Output>{`${((draft.crop?.xMax ?? 1) * 100).toFixed(0)}%`}</Slider.Output>
                    <Slider.Track>
                      <Slider.Fill />
                      <Slider.Thumb />
                    </Slider.Track>
                  </Slider>

                  <Slider
                    maxValue={0.99}
                    minValue={0}
                    step={0.01}
                    value={draft.crop?.yMin ?? 0}
                    onChange={(value) => patchCrop({ yMin: value as number })}
                  >
                    <Label>Üst (yMin)</Label>
                    <Slider.Output>{`${((draft.crop?.yMin ?? 0) * 100).toFixed(0)}%`}</Slider.Output>
                    <Slider.Track>
                      <Slider.Fill />
                      <Slider.Thumb />
                    </Slider.Track>
                  </Slider>

                  <Slider
                    maxValue={1}
                    minValue={0.01}
                    step={0.01}
                    value={draft.crop?.yMax ?? 1}
                    onChange={(value) => patchCrop({ yMax: value as number })}
                  >
                    <Label>Alt (yMax)</Label>
                    <Slider.Output>{`${((draft.crop?.yMax ?? 1) * 100).toFixed(0)}%`}</Slider.Output>
                    <Slider.Track>
                      <Slider.Fill />
                      <Slider.Thumb />
                    </Slider.Track>
                  </Slider>
                </div>
              </div>

              <div className="flex flex-col gap-4 border-t border-default/30 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold">Siyah kenar (Letterbox)</h4>
                  <Switch
                    aria-label="Algılama etkin"
                    className="min-h-11"
                    isSelected={borderEnabled}
                    size="md"
                    onChange={(enabled) => patchBorder({ enabled })}
                  >
                    <Switch.Control>
                      <Switch.Thumb />
                    </Switch.Control>
                    <Switch.Content>
                      <Label>Algılama etkin</Label>
                    </Switch.Content>
                  </Switch>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Select
                    isDisabled={!borderEnabled}
                    value={borderMode}
                    variant="secondary"
                    onChange={(value) => {
                      if (value === null) return
                      patchBorder({ mode: value as BorderMode })
                    }}
                  >
                    <Label>Kenar algılama modu</Label>
                    <Select.Trigger>
                      <Select.Value />
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        {BORDER_MODES.map((mode) => (
                          <ListBox.Item id={mode} key={mode} textValue={BORDER_MODE_LABEL[mode]}>
                            {BORDER_MODE_LABEL[mode]}
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                        ))}
                      </ListBox>
                    </Select.Popover>
                  </Select>

                  <NumberField
                    isDisabled={!borderEnabled}
                    maxValue={32}
                    minValue={0}
                    step={1}
                    value={borderBlurRemovePx}
                    variant="secondary"
                    onChange={(blurRemovePx) => { if (Number.isFinite(blurRemovePx)) patchBorder({ blurRemovePx }) }}
                  >
                    <Label>Kenar yumuşatma payı (px)</Label>
                    <NumberField.Group>
                      <NumberField.DecrementButton />
                      <NumberField.Input className="w-16" />
                      <NumberField.IncrementButton />
                    </NumberField.Group>
                  </NumberField>
                </div>

                <Slider
                  isDisabled={!borderEnabled}
                  maxValue={0.5}
                  minValue={0}
                  step={0.005}
                  value={borderThreshold}
                  onChange={(value) => patchBorder({ threshold: value as number })}
                >
                  <Label>Siyah eşiği</Label>
                  <Slider.Output>{`${(borderThreshold * 100).toFixed(1)}%`}</Slider.Output>
                  <Slider.Track>
                    <Slider.Fill />
                    <Slider.Thumb />
                  </Slider.Track>
                </Slider>
              </div>

              <div className="flex flex-col gap-4 border-t border-default/30 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold">Renk kalibrasyonu</h4>
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={() => {
                      patchDraft((current) => {
                        const { adjustment: _removed, ...rest } = current
                        return rest
                      })
                    }}
                  >
                    Varsayılanlara sıfırla
                  </Button>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Slider
                    maxValue={TEMPERATURE_MAX}
                    minValue={TEMPERATURE_MIN}
                    step={100}
                    value={adjTemperature}
                    onChange={(value) => patchAdjustment({ temperature: value as number })}
                  >
                    <Label>Renk sıcaklığı</Label>
                    <Slider.Output>{`${adjTemperature} K`}</Slider.Output>
                    <Slider.Track>
                      <Slider.Fill />
                      <Slider.Thumb />
                    </Slider.Track>
                  </Slider>

                  <Slider
                    maxValue={3}
                    minValue={0}
                    step={0.05}
                    value={adjSaturation}
                    onChange={(value) => patchAdjustment({ saturationGain: value as number })}
                  >
                    <Label>Doygunluk kazancı</Label>
                    <Slider.Output>{`${adjSaturation.toFixed(2)}×`}</Slider.Output>
                    <Slider.Track>
                      <Slider.Fill />
                      <Slider.Thumb />
                    </Slider.Track>
                  </Slider>

                  <Slider
                    maxValue={2.5}
                    minValue={0.5}
                    step={0.05}
                    value={adjTaper}
                    onChange={(value) => patchAdjustment({ taper: value as number })}
                  >
                    <Label>Karanlık eğrisi (taper)</Label>
                    <Slider.Output>{adjTaper.toFixed(2)}</Slider.Output>
                    <Slider.Track>
                      <Slider.Fill />
                      <Slider.Thumb />
                    </Slider.Track>
                  </Slider>

                  <Slider
                    maxValue={100}
                    minValue={0}
                    step={1}
                    value={adjBacklightThreshold}
                    onChange={(value) => patchAdjustment({ backlightThreshold: value as number })}
                  >
                    <Label>Taban ışığı eşiği</Label>
                    <Slider.Output>{`${adjBacklightThreshold}%`}</Slider.Output>
                    <Slider.Track>
                      <Slider.Fill />
                      <Slider.Thumb />
                    </Slider.Track>
                  </Slider>
                </div>

                <Switch
                  aria-label="Taban ışığında rengi koru"
                  className="min-h-11"
                  isSelected={adjBacklightColored}
                  size="md"
                  onChange={(backlightColored) => patchAdjustment({ backlightColored })}
                >
                  <Switch.Control>
                    <Switch.Thumb />
                  </Switch.Control>
                  <Switch.Content>
                    <Label>Taban ışığında rengi koru</Label>
                  </Switch.Content>
                </Switch>
              </div>
          <div className="flex flex-col gap-3 border-t border-default/30 pt-4">
            <h4 className="text-sm font-semibold">Kablo renk kanalı sırası</h4>
            <div className="flex flex-wrap items-end gap-3">
            <Select
              className="w-64"
              value={draft.colorOrder.order}
              variant="secondary"
              onChange={(value) => {
                if (value === null) return
                patchDraft((current) => ({
                  ...current,
                  colorOrder: { ...current.colorOrder, order: value as ColorOrder }
                }))
              }}
            >
              <Label>Kanal sırası</Label>
              <Select.Trigger>
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  {COLOR_ORDERS.map((order) => (
                    <ListBox.Item id={order} key={order} textValue={ORDER_LABEL[order]}>
                      {ORDER_LABEL[order]}
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>

            <Button
              aria-expanded={wizardOpen}
              size="sm"
              variant="secondary"
              onPress={() => {
                setWizardOpen((open) => !open)
                setWizardError(null)
              }}
            >
              {wizardOpen ? 'Sihirbazı kapat' : 'Kanal sırası sihirbazı'}
            </Button>
          </div>

          {wizardOpen && (
            <div className="flex flex-col gap-3 rounded-xl border border-default/40 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">2 adımlı kanal sırası sihirbazı</p>
                {(sawWhenRed !== null || sawWhenGreen !== null) && (
                  <Button
                    size="sm"
                    variant="tertiary"
                    onPress={() => {
                      setSawWhenRed(null)
                      setSawWhenGreen(null)
                      setWizardError(null)
                    }}
                  >
                    Sıfırla
                  </Button>
                )}
              </div>

              <div className="flex flex-col gap-2">
                <span className="text-xs text-muted">
                  1. Şeride saf KIRMIZI gönderildiğinde hangi renk yandı?
                </span>
                <div className="flex flex-wrap gap-2">
                  {SEEN_CHANNEL_LABEL.map(({ channel, label }) => (
                    <Button
                      key={channel}
                      size="sm"
                      variant={sawWhenRed === channel ? 'primary' : 'secondary'}
                      onPress={() => {
                        setSawWhenRed(channel)
                        setWizardError(null)
                        if (sawWhenGreen === channel) {
                          setSawWhenGreen(null)
                        } else if (sawWhenGreen !== null) {
                          try {
                            const order = deriveColorOrder(channel, sawWhenGreen)
                            patchDraft((current) => ({
                              ...current,
                              colorOrder: { ...current.colorOrder, order }
                            }))
                          } catch (error) {
                            setWizardError(error instanceof Error ? error.message : String(error))
                          }
                        }
                      }}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <span className="text-xs text-muted">
                  2. Şeride saf YEŞİL gönderildiğinde hangi renk yandı?
                </span>
                <div className="flex flex-wrap gap-2">
                  {SEEN_CHANNEL_LABEL.map(({ channel, label }) => (
                    <Button
                      isDisabled={sawWhenRed === null || sawWhenRed === channel}
                      key={channel}
                      size="sm"
                      variant={sawWhenGreen === channel ? 'primary' : 'secondary'}
                      onPress={() => handleWizardGreen(channel)}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              </div>

              {wizardError !== null && (
                <p className="text-xs text-danger" role="alert">
                  {wizardError}
                </p>
              )}

              {sawWhenRed !== null && sawWhenGreen !== null && wizardError === null && (
                <p className="text-xs text-success" role="status">
                  Bulunan sıra: <strong>{ORDER_LABEL[draft.colorOrder.order]}</strong> — kanal sırası güncellendi. Motora göndermek için Uygula&apos;ya basın.
                </p>
              )}
            </div>
          )}

          <p className="text-xs text-muted">
            Kırmızı isteyip yeşil yanıyorsa sıra yanlış. İsim, kabloya çıkan
            sıralamayı okur: GRB, kırmızının ikinci kanala gittiği şerittir.
          </p>
        </div>
          </Tabs.Panel>
        </Tabs>

        {!resolved.ok && (
          <Alert role="alert" status="danger">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>Geçersiz yerleşim</Alert.Title>
              <Alert.Description>
                {resolved.message} (Resim, çizilebilen son yerleşimi gösteriyor.)
              </Alert.Description>
            </Alert.Content>
          </Alert>
        )}
        {notice !== null && (
          <Alert
            aria-live="polite"
            role={notice.status === 'danger' ? 'alert' : 'status'}
            status={notice.status}
          >
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Description>{notice.text}</Alert.Description>
            </Alert.Content>
          </Alert>
        )}

        <div className="flex flex-wrap gap-2">
          <Button isDisabled={!resolved.ok || saving} isPending={saving} onPress={apply}>
            {saving ? 'Uygulanıyor…' : 'Uygula'}
          </Button>
          <Button
            variant="secondary"
            onPress={() => reset((layout.kind === 'matrix' ? MATRIX_ENGINE_CONFIG : DEFAULT_ENGINE_CONFIG) as EngineConfig)}
          >
            Varsayılana dön
          </Button>
        </div>
        <p className="text-xs text-muted">
          Uygula basılana kadar hiçbir şey şeride gitmez: yarısı yazılmış bir
          kenar sayısı masadaki motora ulaşmamalı.
        </p>
      </Card.Content>
    </Card>
  )
}
