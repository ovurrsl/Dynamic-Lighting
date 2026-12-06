'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  InputGroup,
  Label,
  ListBox,
  Select,
  Slider,
  Surface,
  Switch,
  TextField,
  parseColor,
  toast,
  type Color
} from '@heroui/react'

import { DeviceCard, type DeviceStatusSnapshot } from '#components/DeviceCard'
import { LayoutCard } from '#components/LayoutCard'
import { LedFrame } from '#components/LedFrame'
import { srgbToLinear, toHex, toLinear16, toRgb8 } from '#lib/colour'
import {
  deletePreset,
  listPresets,
  savePreset,
  type LicenceGrant,
  type Preset
} from '#lib/client-api'
import {
  DEFAULT_ENGINE_CONFIG,
  parseEngineConfig,
  resolveLayout,
  type EngineConfig
} from '#lib/engine/config'
import type { ColorControlMode, SolidColorCommand } from '#lib/extension/messages'
import { sendColorCommand } from '#lib/extension-client'
import { clamp01 } from '#lib/light'
import { frameAspect } from '#lib/preview'
import { buildSolidAfxFrame, createDirectSerialLink, type DirectSerialSnapshot } from '#lib/web-serial'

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
function StripPreview ({ config, color, brightness }: { config: EngineConfig, color: Color, brightness: number }) {
  const css = useMemo(() => {
    const { r, g, b } = toRgb8(color)
    const scale = brightness / 100
    return `rgb(${Math.round(r * scale)} ${Math.round(g * scale)} ${Math.round(b * scale)})`
  }, [color, brightness])
  const rects = useMemo(() => resolveLayout(config), [config])

  return (
    <LedFrame
      aspectRatio={frameAspect(config.layout)}
      colorAt={() => css}
      glow={brightness > 0}
      label={brightness > 0 ? `${rects.length} LED önizlemesi` : `${rects.length} LED önizlemesi (aydınlatma kapalı)`}
      rects={rects}
    />
  )
}

function StatusBadge ({
  deviceStatus,
  directSerial,
  activeMode,
  isEnabled
}: {
  deviceStatus: DeviceStatusSnapshot | null
  directSerial: DirectSerialSnapshot
  activeMode: Exclude<ColorControlMode, 'off'>
  isEnabled: boolean
}) {
  if (deviceStatus === null || deviceStatus.probe === null) {
    return (
      <Chip size="sm" variant="soft">
        <Chip.Label>Eklenti aranıyor…</Chip.Label>
      </Chip>
    )
  }

  if (!deviceStatus.probe.available) {
    if (directSerial.connected) {
      return (
        <Chip color="success" size="sm" variant="soft">
          <Chip.Label>{`USB Bağlı · ${directSerial.portLabel ?? 'Arduino'}`}</Chip.Label>
        </Chip>
      )
    }
    return (
      <Chip color="warning" size="sm" variant="soft">
        <Chip.Label>Eklenti bağlı değil</Chip.Label>
      </Chip>
    )
  }

  if (!isEnabled) {
    return (
      <Chip color="default" size="sm" variant="soft">
        <Chip.Label>Aydınlatma kapalı</Chip.Label>
      </Chip>
    )
  }

  if (deviceStatus.state === 'error') {
    return (
      <Chip color="danger" size="sm" variant="soft">
        <Chip.Label>Motor hatası</Chip.Label>
      </Chip>
    )
  }

  if (deviceStatus.state === 'starting') {
    return (
      <Chip color="accent" size="sm" variant="soft">
        <Chip.Label>Yakalama başlıyor</Chip.Label>
      </Chip>
    )
  }

  if (activeMode === 'solid') {
    return (
      <Chip color="accent" size="sm" variant="soft">
        <Chip.Label>Sabit renk etkin</Chip.Label>
      </Chip>
    )
  }

  if (deviceStatus.state === 'running') {
    const fps = deviceStatus.stats !== null ? ` · ${deviceStatus.stats.outputFps.toFixed(0)} fps` : ''
    return (
      <Chip color="success" size="sm" variant="soft">
        <Chip.Label>{`Yakalama etkin${fps}`}</Chip.Label>
      </Chip>
    )
  }

  return (
    <Chip color="default" size="sm" variant="soft">
      <Chip.Label>Eklenti hazır · Beklemede</Chip.Label>
    </Chip>
  )
}

/**
 * The panel opens without a licence.
 *
 * Be clear about what this does: the wall is gone for EVERYONE, not just for the
 * owner. On a public page there is no way to recognise one person without a
 * credential, and the credential would be the licence key - which is the thing
 * we are trying not to ask for. So the licence stops guarding the door and
 * guards entitlements instead, which is how it was designed: `features` lives
 * inside the signed token and the client reads its rights from verified data.
 *
 * Nothing is weakened by this. No feature is gated in the UI today, and when one
 * is, it will read grant.features - which is null here and therefore grants
 * nothing.
 */
export function ControlPanel ({
  grant,
  token,
  isRefreshing = false,
  onActivate
}: {
  grant: LicenceGrant | null
  token?: string | null
  isRefreshing?: boolean
  onActivate?: () => void
}) {
  const authToken = token ?? grant?.token ?? null
  const [color, setColor] = useState<Color>(() => parseColor('#3b82f6'))
  const [brightness, setBrightness] = useState(70)
  const [isEnabled, setIsEnabled] = useState(true)
  const [activeMode, setActiveMode] = useState<Exclude<ColorControlMode, 'off'>>('capture')
  const [colorSyncNote, setColorSyncNote] = useState<{ tone: 'muted' | 'danger'; text: string } | null>(null)
  const [deviceStatus, setDeviceStatus] = useState<DeviceStatusSnapshot | null>(null)
  const directSerialLink = useMemo(() => createDirectSerialLink(), [])
  const [directSerial, setDirectSerial] = useState<DirectSerialSnapshot>(() => directSerialLink.snapshot())

  const mountedRef = useRef(true)
  const colorSeqRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    const unsubscribe = directSerialLink.subscribe((snap) => {
      if (mountedRef.current) setDirectSerial(snap)
    })
    void directSerialLink.refreshPaired()
    return () => {
      mountedRef.current = false
      unsubscribe()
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

  // Cloud Presets state
  const [presets, setPresets] = useState<Preset[]>([])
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
    setActiveMode('solid')
    setIsEnabled(true)
    void dispatchColorCommand({ mode: 'solid', linear: toLinearTuple(nextColor, nextBrightness) })
  }, [dispatchColorCommand])

  const handleTogglePower = useCallback((nextEnabled: boolean) => {
    setIsEnabled(nextEnabled)
    if (!nextEnabled) {
      void dispatchColorCommand({ mode: 'off' })
    } else if (activeMode === 'solid') {
      void dispatchColorCommand({ mode: 'solid', linear: toLinearTuple(color, brightness) })
    } else {
      void dispatchColorCommand({ mode: 'capture' })
    }
  }, [activeMode, brightness, color, dispatchColorCommand])

  const handleReturnToCapture = useCallback(() => {
    setActiveMode('capture')
    setIsEnabled(true)
    void dispatchColorCommand({ mode: 'capture' })
  }, [dispatchColorCommand])

  useEffect(() => {
    if (authToken === null) {
      setPresets([])
      setSelectedPresetId(null)
      setPresetsError(null)
      return
    }

    let cancelled = false
    setPresetsLoading(true)
    setPresetsError(null)

    listPresets(authToken)
      .then((items) => {
        if (cancelled) return
        setPresets(items)
        setSelectedPresetId((current) =>
          current !== null && items.some((item) => item.id === current)
            ? current
            : (items[0]?.id ?? null)
        )
      })
      .catch((error) => {
        if (cancelled) return
        setPresetsError(error instanceof Error ? error.message : 'Profiller yüklenemedi.')
      })
      .finally(() => {
        if (!cancelled) setPresetsLoading(false)
      })

    return () => { cancelled = true }
  }, [authToken])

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

  const handleSavePreset = useCallback(async () => {
    if (authToken === null) return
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
      await savePreset(authToken, id, trimmed, { schemaVersion: 1, config: draftConfig })
      const updated = await listPresets(authToken)
      if (!mountedRef.current) return
      setPresets(updated)
      setSelectedPresetId(id)
      toast.success('Profil kaydedildi', {
        description: `"${trimmed}" bulut hesabınıza kaydedildi.`
      })
    } catch (error) {
      if (!mountedRef.current) return
      const message = error instanceof Error ? error.message : 'Profil kaydedilemedi.'
      setPresetsError(message)
      toast.danger('Profil kaydedilemedi', { description: message })
    } finally {
      if (mountedRef.current) setPresetBusy(null)
    }
  }, [authToken, draftConfig, presetName, presets])

  const handleDeletePreset = useCallback(async () => {
    if (authToken === null || selectedPresetId === null) return
    const target = presets.find((item) => item.id === selectedPresetId)
    if (target === undefined) return

    setPresetBusy('delete')
    setPresetsError(null)
    try {
      await deletePreset(authToken, target.id)
      const remaining = presets.filter((item) => item.id !== target.id)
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
  }, [authToken, presets, selectedPresetId])

  const effectiveBrightness = isEnabled ? brightness : 0

  // What would go on the wire. Shown because it is the fastest way to see that
  // the linear decode is doing something: a mid sRGB value lands far lower in
  // linear, and that is correct, not a bug.
  const wire = useMemo(() => toLinear16(color), [color])
  const srgb = useMemo(() => toRgb8(color), [color])

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">AmbiFlux</h1>
          {grant === null
            ? (
              <p className="flex items-center gap-2 text-sm text-muted">
                <span>{isRefreshing ? 'Lisans doğrulanıyor…' : 'Lisanssız'}</span>
                {onActivate !== undefined && (
                  <Button size="sm" variant="secondary" onPress={onActivate}>
                    Lisans ekle
                  </Button>
                )}
              </p>
              )
            : (
              <p className="text-sm text-muted">
                {grant.tier} · {grant.seats.used}/{grant.seats.max} cihaz
              </p>
              )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <StatusBadge activeMode={activeMode} deviceStatus={deviceStatus} directSerial={directSerial} isEnabled={isEnabled} />
          <Switch isSelected={isEnabled} size="md" onChange={handleTogglePower}>
            <Switch.Content>
              <Switch.Control>
                <Switch.Thumb />
              </Switch.Control>
              Aydınlatma
            </Switch.Content>
          </Switch>
        </div>
      </header>

      <main className="flex flex-col gap-6">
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
                    size="md"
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
                onChange={(value) => setBrightness(value as number)}
                onChangeEnd={(value) => commitSolid(color, value as number)}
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
              <StripPreview brightness={effectiveBrightness} color={color} config={config} />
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

        <Card variant="default">
          <Card.Header>
            <Card.Title render={(props) => <h2 {...props} />}>Profiller</Card.Title>
            <Card.Description>
              Monitör yerleşimini ve kalibrasyon ayarlarını bulut hesabınıza kaydedin veya geri yükleyin.
            </Card.Description>
          </Card.Header>
          <Card.Content className="flex flex-col gap-4">
            {authToken === null
              ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-default/40 p-3 text-sm">
                  <span className="text-muted">
                    Profilleri cihazlar arasında eşitlemek için lisansınızı etkinleştirin.
                  </span>
                  {onActivate !== undefined && (
                    <Button size="sm" variant="secondary" onPress={onActivate}>
                      Lisans ekle
                    </Button>
                  )}
                </div>
                )
              : (
                <>
                  <div className="flex flex-wrap items-end gap-3">
                    <Select
                      className="min-w-52 flex-1"
                      isDisabled={presetsLoading || presets.length === 0}
                      placeholder={presetsLoading ? 'Yükleniyor…' : 'Kayıtlı profil yok'}
                      value={selectedPresetId}
                      variant="secondary"
                      onChange={(value) => setSelectedPresetId(value === null ? null : String(value))}
                    >
                      <Label>Kayıtlı profiller</Label>
                      <Select.Trigger>
                        <Select.Value />
                        <Select.Indicator />
                      </Select.Trigger>
                      <Select.Popover>
                        <ListBox>
                          {presets.map((preset) => (
                            <ListBox.Item id={preset.id} key={preset.id} textValue={preset.name}>
                              {preset.name}
                              <ListBox.ItemIndicator />
                            </ListBox.Item>
                          ))}
                        </ListBox>
                      </Select.Popover>
                    </Select>
                    <Button
                      isDisabled={selectedPresetId === null || presetBusy !== null}
                      size="sm"
                      variant="secondary"
                      onPress={handleApplyPreset}
                    >
                      Yükle
                    </Button>
                    <Button
                      isDisabled={selectedPresetId === null || presetBusy !== null}
                      isPending={presetBusy === 'delete'}
                      size="sm"
                      variant="danger-soft"
                      onPress={() => { void handleDeletePreset() }}
                    >
                      Sil
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-end gap-3">
                    <TextField
                      className="min-w-52 flex-1"
                      isDisabled={presetBusy !== null}
                      name="presetName"
                      value={presetName}
                      onChange={setPresetName}
                    >
                      <Label>Geçerli yapılandırmayı kaydet</Label>
                      <InputGroup variant="secondary">
                        <InputGroup.Input placeholder="Örn. Oyun 27 inç" />
                      </InputGroup>
                    </TextField>
                    <Button
                      isDisabled={presetBusy !== null}
                      isPending={presetBusy === 'save'}
                      size="sm"
                      variant="primary"
                      onPress={() => { void handleSavePreset() }}
                    >
                      Kaydet
                    </Button>
                  </div>

                  {presetsError !== null && (
                    <Alert role="alert" status="danger">
                      <Alert.Indicator />
                      <Alert.Content>
                        <Alert.Description>{presetsError}</Alert.Description>
                      </Alert.Content>
                    </Alert>
                  )}
                </>
                )}
          </Card.Content>
        </Card>

        <LayoutCard
          externalConfig={externalLayoutSync}
          onConfig={setConfig}
          onDraftConfig={setDraftConfig}
        />

        <DeviceCard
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
          onStatusChange={setDeviceStatus}
        />
      </main>
    </div>
  )
}
