'use client'

import { Button, Chip, Surface, Switch, Typography } from '@heroui/react'

import type { DeviceStatusSnapshot } from '#components/DeviceCard'
import type { LicenceGrant } from '#lib/client-api'
import type { ColorControlMode } from '#lib/extension/messages'
import type { DirectSerialSnapshot } from '#lib/web-serial'

/**
 * Hero of the control panel.
 *
 * Yorum / interpretation. This repository has no V3 hero specification.
 * DESIGN.md is the HeroUI v3 theme contract, not a hero mockup, and
 * docs, branches, issues, and review comments do not define a separate
 * "V3" layout. The band below applies that contract: one surface, the
 * type scale, a single primary action, and status colour that means
 * something. It is not a transcribed mockup.
 */
function StatusBadge ({
  deviceStatus,
  directSerial,
  activeMode,
  isEnabled,
  browserCaptureRunning,
  browserCaptureFps
}: {
  deviceStatus: DeviceStatusSnapshot | null
  directSerial: DirectSerialSnapshot
  activeMode: Exclude<ColorControlMode, 'off'>
  isEnabled: boolean
  browserCaptureRunning: boolean
  browserCaptureFps: number
}) {
  if (!isEnabled) {
    return (
      <Chip color="default" size="sm" variant="soft">
        <Chip.Label>Aydınlatma kapalı</Chip.Label>
      </Chip>
    )
  }

  if (browserCaptureRunning) {
    if (activeMode === 'solid') {
      return (
        <Chip color="accent" size="sm" variant="soft">
          <Chip.Label>Sabit renk etkin</Chip.Label>
        </Chip>
      )
    }
    const fps = browserCaptureFps > 0 ? ` · ${Math.round(browserCaptureFps)} fps` : ''
    const usb = directSerial.connected ? ' · USB' : ''
    return (
      <Chip color="success" size="sm" variant="soft">
        <Chip.Label>{`Tarayıcı yakalama${fps}${usb}`}</Chip.Label>
      </Chip>
    )
  }

  if (deviceStatus === null || deviceStatus.probe === null) {
    if (directSerial.connected) {
      return (
        <Chip color="success" size="sm" variant="soft">
          <Chip.Label>{`USB Bağlı · ${directSerial.portLabel ?? 'Arduino'}`}</Chip.Label>
        </Chip>
      )
    }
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
        <Chip.Label>{`Eklenti yakalama${fps}`}</Chip.Label>
      </Chip>
    )
  }

  if (directSerial.connected) {
    return (
      <Chip color="success" size="sm" variant="soft">
        <Chip.Label>{`USB Bağlı · ${directSerial.portLabel ?? 'Arduino'}`}</Chip.Label>
      </Chip>
    )
  }

  return (
    <Chip color="default" size="sm" variant="soft">
      <Chip.Label>Eklenti hazır · Beklemede</Chip.Label>
    </Chip>
  )
}

export function PanelHero ({
  grant,
  isRefreshing,
  onActivate,
  deviceStatus,
  directSerial,
  activeMode,
  isEnabled,
  browserCaptureRunning,
  browserCaptureFps,
  browserCaptureStarting,
  displayCaptureSupported,
  onToggleBrowserCapture,
  onTogglePower
}: {
  grant: LicenceGrant | null
  isRefreshing: boolean
  onActivate?: () => void
  deviceStatus: DeviceStatusSnapshot | null
  directSerial: DirectSerialSnapshot
  activeMode: Exclude<ColorControlMode, 'off'>
  isEnabled: boolean
  browserCaptureRunning: boolean
  browserCaptureFps: number
  browserCaptureStarting: boolean
  displayCaptureSupported: boolean
  onToggleBrowserCapture: () => void
  onTogglePower: (enabled: boolean) => void
}) {
  const licenceText = grant === null
    ? (isRefreshing ? 'Lisans doğrulanıyor…' : 'Lisanssız')
    : `${grant.tier} · ${grant.seats.used}/${grant.seats.max} cihaz`

  return (
    <header>
      <Surface
        className="flex flex-col gap-6 rounded-3xl border border-border p-6 shadow-surface"
        variant="default"
      >
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex min-w-0 max-w-xl flex-col gap-3">
            <Typography color="muted" type="body-sm">Kontrol paneli</Typography>
            <div className="flex flex-col gap-2">
              <Typography type="h1">AmbiFlux</Typography>
              <Typography color="muted" type="body-sm">
                Ekranı takip eden monitör arkası ambilight.
              </Typography>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Typography color="muted" type="body-sm">
                <span role="status">{licenceText}</span>
              </Typography>
              {grant === null && onActivate !== undefined && (
                <Button size="sm" variant="secondary" onPress={onActivate}>
                  Lisans ekle
                </Button>
              )}
            </div>
          </div>

          <div className="flex w-full flex-col items-start gap-3 lg:w-auto lg:items-end">
            <StatusBadge
              activeMode={activeMode}
              browserCaptureFps={browserCaptureFps}
              browserCaptureRunning={browserCaptureRunning}
              deviceStatus={deviceStatus}
              directSerial={directSerial}
              isEnabled={isEnabled}
            />
            <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center lg:justify-end">
              <Switch isSelected={isEnabled} size="md" onChange={onTogglePower}>
                <Switch.Content>
                  <Switch.Control>
                    <Switch.Thumb />
                  </Switch.Control>
                  Aydınlatma
                </Switch.Content>
              </Switch>
              <Button
                className="max-sm:w-full"
                isDisabled={!browserCaptureRunning && !displayCaptureSupported}
                isPending={browserCaptureStarting}
                size="sm"
                variant={browserCaptureRunning ? 'danger-soft' : 'primary'}
                onPress={onToggleBrowserCapture}
              >
                {browserCaptureRunning ? 'Yakalamayı Durdur' : 'Ekrandan Yakala (Tarayıcı)'}
              </Button>
            </div>
          </div>
        </div>
      </Surface>
    </header>
  )
}
