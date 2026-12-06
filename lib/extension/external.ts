import type { EngineStats } from '#lib/extension/messages'

/**
 * Origins allowed to drive the strip from a web page.
 *
 * The manifest `externally_connectable.matches` is the browser's gate. This
 * list is the second check inside the service worker for `color` and `config`,
 * so a match that is wider than these origins still cannot change the strip.
 * Localhost is pinned to the Next dev port. A page on any other port is not
 * the panel.
 *
 * Keep this list and `extension/manifest.json` in step. The test reads both.
 */
export const EXTERNAL_PANEL_ORIGINS = [
  'https://amazing-honeydew-lapwing-20.hostingersite.com',
  'https://ambiflux-revor.vercel.app',
  'https://ambiflux.vercel.app',
  'http://localhost:3000',
  'http://127.0.0.1:3000'
] as const

export function isAllowedExternalOrigin (origin: string | undefined): boolean {
  if (origin === undefined || origin === '') return false
  return (EXTERNAL_PANEL_ORIGINS as readonly string[]).includes(origin)
}

/** External status must not carry the live LED colours. */
export function stripExternalPreview (stats: EngineStats): EngineStats {
  if (stats.preview === undefined) return stats
  const { preview: _preview, ...rest } = stats
  return rest
}
