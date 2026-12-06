'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Modal, Toast } from '@heroui/react'

import { Activation } from '#components/Activation'
import { ControlPanel } from '#components/ControlPanel'
import {
  isTokenInvalidError,
  readStoredToken,
  refresh,
  storeToken,
  type LicenceGrant
} from '#lib/client-api'

/**
 * The panel shell. Was App.tsx + main.tsx under Vite; the StrictMode wrapper and
 * the createRoot call are gone because Next owns mounting now.
 *
 * A client component on purpose: it reads localStorage and holds session state,
 * neither of which exists during a server render. Marking it any other way would
 * fail at build time during prerendering rather than at runtime, which is the
 * better of the two failures but still a failure.
 */
export default function Page () {
  const [grant, setGrant] = useState<LicenceGrant | null>(null)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [isActivating, setIsActivating] = useState(false)
  const refreshAbortRef = useRef<AbortController | null>(null)

  const accept = useCallback((next: LicenceGrant) => {
    refreshAbortRef.current?.abort()
    storeToken(next.token)
    setGrant(next)
    setIsActivating(false)
  }, [])

  /**
   * Restores the stored session silently in the background on load.
   *
   * The refresh is opportunistic and non-blocking by design: the panel shell
   * renders immediately (including during SSR), the server accepts expired
   * tokens, and the host it runs on may sleep when idle. Only definitive
   * rejection (401/403/404) clears the stored token; offline, timeout, 429,
   * and 5xx failures leave it intact for the next visit.
   */
  useEffect(() => {
    const stored = readStoredToken()
    if (stored === null) return

    const controller = new AbortController()
    refreshAbortRef.current = controller
    let cancelled = false
    setIsRefreshing(true)

    refresh(stored, { signal: controller.signal })
      .then((next) => {
        if (cancelled || controller.signal.aborted) return
        storeToken(next.token)
        setGrant(next)
      })
      .catch((error) => {
        if (cancelled || controller.signal.aborted) return
        // A 401/403/404 means the licence is genuinely gone (revoked, missing,
        // or the signing key rotated), so drop the token. Transient failures
        // keep the stored token so offline users are never locked out.
        if (isTokenInvalidError(error)) storeToken(null)
      })
      .finally(() => {
        if (!cancelled) setIsRefreshing(false)
        if (refreshAbortRef.current === controller) refreshAbortRef.current = null
      })

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [])

  /**
   * Activation is a modal destination rather than a gate or route swap:
   * ControlPanel stays mounted underneath so unsaved LayoutCard edits and
   * DeviceCard state survive opening and closing the modal.
   */
  return (
    <>
      {/* Mounted once. HeroUI v3 has no provider, but toasts need this. */}
      <Toast.Provider />
      <ControlPanel
        grant={grant}
        isRefreshing={isRefreshing}
        token={grant?.token ?? null}
        onActivate={() => setIsActivating(true)}
      />
      <Modal isOpen={isActivating} onOpenChange={setIsActivating}>
        <Modal.Backdrop>
          <Modal.Container placement="auto">
            <Modal.Dialog className="sm:max-w-md">
              <Modal.CloseTrigger />
              <Activation
                onActivated={accept}
                onCancel={() => setIsActivating(false)}
              />
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </>
  )
}
