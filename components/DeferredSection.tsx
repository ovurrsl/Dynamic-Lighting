'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'

interface DeferredSectionProps {
  fallback: ReactNode
  children: ReactNode
  idleTimeoutMs?: number
  rootMargin?: string
  className?: string
}

/**
 * Defers mounting heavy below-the-fold client subtrees until the container
 * nears the viewport or the browser reaches an idle window, reducing initial
 * hydration work and Total Blocking Time while keeping layout reserved.
 */
export function DeferredSection ({
  fallback,
  children,
  idleTimeoutMs = 1500,
  rootMargin = '240px',
  className
}: DeferredSectionProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    if (ready) return

    let cancelled = false
    const activate = () => {
      if (!cancelled) setReady(true)
    }

    let observer: IntersectionObserver | null = null
    if (typeof IntersectionObserver === 'function' && hostRef.current !== null) {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            activate()
          }
        },
        { rootMargin }
      )
      observer.observe(hostRef.current)
    }

    const win = typeof window !== 'undefined' ? window : undefined
    let idleId: number | null = null
    let timerId: ReturnType<typeof setTimeout> | null = null

    if (win !== undefined && typeof win.requestIdleCallback === 'function') {
      idleId = win.requestIdleCallback(activate, { timeout: idleTimeoutMs })
    } else {
      timerId = setTimeout(activate, idleTimeoutMs)
    }

    return () => {
      cancelled = true
      observer?.disconnect()
      if (idleId !== null && win !== undefined && typeof win.cancelIdleCallback === 'function') {
        win.cancelIdleCallback(idleId)
      }
      if (timerId !== null) clearTimeout(timerId)
    }
  }, [idleTimeoutMs, ready, rootMargin])

  return (
    <div className={className} ref={hostRef}>
      {ready ? children : fallback}
    </div>
  )
}
