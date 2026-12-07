'use client'

import { useEffect, useRef, type CSSProperties } from 'react'

/**
 * Renders the active `getDisplayMedia` stream inside the unified monitor preview.
 * Pauses element playback while the document is hidden so a background tab does
 * not decode video for an invisible `<video>` while the Worker drives the strip.
 */
export function LiveScreenVideo ({
  stream,
  className,
  style,
  label = 'Canlı ekran yakalama önizlemesi'
}: {
  stream: MediaStream | null
  className?: string
  style?: CSSProperties
  label?: string
}) {
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const el = videoRef.current
    if (el === null) return

    el.srcObject = stream
    if (stream === null) return

    const syncPlayback = (): void => {
      if (document.hidden) {
        try { el.pause() } catch { /* ignore */ }
      } else {
        void el.play().catch(() => { /* muted autoplay may defer until ready */ })
      }
    }

    syncPlayback()
    document.addEventListener('visibilitychange', syncPlayback)
    return () => {
      document.removeEventListener('visibilitychange', syncPlayback)
      try { el.pause() } catch { /* ignore */ }
      el.srcObject = null
    }
  }, [stream])

  if (stream === null) return null

  return (
    <video
      ref={videoRef}
      aria-label={label}
      autoPlay
      className={className}
      muted
      playsInline
      style={style}
    />
  )
}
