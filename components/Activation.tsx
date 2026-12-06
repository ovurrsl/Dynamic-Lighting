'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  Button,
  Description,
  FieldError,
  InputGroup,
  Label,
  Modal,
  TextField
} from '@heroui/react'

import { ApiError, activate, machineFingerprint, type LicenceGrant } from '#lib/client-api'

const APP_VERSION = '0.1.0'

/**
 * Turns a server error code into something a customer can act on.
 *
 * The server distinguishes these cases deliberately (not-found vs inactive vs
 * seat limit), so throwing that away and showing "activation failed" would waste
 * the design and generate support mail.
 */
function explain (error: unknown): string {
  if (!(error instanceof ApiError)) {
    return 'Sunucuya ulaşılamadı. Bağlantını kontrol edip tekrar dene.'
  }

  switch (error.code) {
    case 'licence_not_found':
      return 'Bu lisans anahtarı bulunamadı. Satın alma e-postandaki anahtarla karşılaştır.'
    case 'licence_inactive':
      return 'Bu lisans artık etkin değil. İade veya iptal edilmiş olabilir.'
    case 'seat_limit_reached':
      return 'Bu lisansın tüm cihaz hakları kullanılmış. Başka bir cihazdan çıkış yapman gerekiyor.'
    case 'rate_limited':
      return 'Çok fazla deneme yapıldı. Bir dakika bekleyip tekrar dene.'
    case 'validation_failed':
      return error.problems.length > 0
        ? `Girdi hatalı: ${error.problems.join(', ')}`
        : 'Girdiğin anahtar beklenen biçimde değil.'
    default:
      return 'Beklenmeyen bir hata oluştu. Sorun sürerse destek ile iletişime geç.'
  }
}

interface ActivationProps {
  onActivated: (grant: LicenceGrant) => void
  /** Present now that this screen is a modal destination rather than a gate. */
  onCancel?: () => void
}

export function Activation ({ onActivated, onCancel }: ActivationProps) {
  const [licenceKey, setLicenceKey] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isPending, setIsPending] = useState(false)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => () => {
    abortRef.current?.abort()
  }, [])

  const submit = async () => {
    const trimmed = licenceKey.trim()
    if (trimmed.length < 8) {
      setError('Lisans anahtarı en az 8 karakter olmalı.')
      return
    }

    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setError(null)
    setIsPending(true)
    try {
      const fingerprint = await machineFingerprint()
      if (controller.signal.aborted) return
      const grant = await activate(trimmed, fingerprint, APP_VERSION, { signal: controller.signal })
      if (controller.signal.aborted) return
      onActivated(grant)
    } catch (caught) {
      if (controller.signal.aborted) return
      setError(explain(caught))
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
        setIsPending(false)
      }
    }
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void submit()
  }

  const handleCancel = () => {
    abortRef.current?.abort()
    onCancel?.()
  }

  return (
    <form className="flex flex-col gap-5" noValidate onSubmit={handleSubmit}>
      <Modal.Header className="flex flex-col gap-1">
        <Modal.Heading level={2}>Lisans ekle</Modal.Heading>
        <p className="text-sm text-muted">
          Lisans anahtarını gir. Paneli kullanmak için gerekmiyor; anahtar
          tier&apos;ını ve özelliklerini açıyor.
        </p>
      </Modal.Header>

      <Modal.Body className="flex flex-col gap-4">
        <TextField
          isDisabled={isPending}
          isInvalid={error !== null}
          name="licenceKey"
          value={licenceKey}
          onChange={(next) => {
            setLicenceKey(next)
            if (error !== null) setError(null)
          }}
        >
          <Label>Lisans anahtarı</Label>
          {/* variant="secondary" because this sits inside a Surface/Dialog. */}
          <InputGroup variant="secondary">
            <InputGroup.Input
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              enterKeyHint="done"
              placeholder="AF-XXXX-XXXX-XXXX"
              spellCheck={false}
            />
          </InputGroup>
          <FieldError>{error}</FieldError>
          {/* Keep privacy note visible and linked via aria-describedby even when invalid. */}
          <Description className="block!">
            Anahtar yalnızca bu cihaz için kaydedilir. Makine adın ya da başka bir
            kimlik bilgisi gönderilmez.
          </Description>
        </TextField>
      </Modal.Body>

      <Modal.Footer className="flex flex-col gap-2 sm:flex-col">
        <Button
          fullWidth
          isPending={isPending}
          type="submit"
          variant="primary"
        >
          Etkinleştir
        </Button>

        {/*
          Always interactive when onCancel is supplied so the customer can
          abort an in-flight request and return to the panel.
        */}
        {onCancel !== undefined && (
          <Button
            fullWidth
            variant="ghost"
            onPress={handleCancel}
          >
            Panele dön
          </Button>
        )}
      </Modal.Footer>
    </form>
  )
}
