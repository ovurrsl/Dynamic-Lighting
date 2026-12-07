import type { EngineStats } from '#lib/extension/messages'

/**
 * Origins allowed to drive the strip from a web page.
 *
 * Localhost is always the Next dev server on port 3000. Any other origin
 * comes from `AMBIFLUX_EXTENSION_ORIGINS` (comma-separated) at build time.
 * The build writes that list into the manifest and onto `globalThis` so the
 * packed extension agrees with this check. Source manifests stay on localhost
 * only: a hosting name is not committed.
 */
export const LOCAL_PANEL_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000'
] as const

export function parseExtensionOrigins (raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === '') return []
  const out: string[] = []
  for (const part of raw.split(',')) {
    let origin = part.trim()
    if (origin.endsWith('/*')) origin = origin.slice(0, -2)
    origin = origin.replace(/\/+$/, '')
    if (origin.includes('*')) continue
    if (!/^https?:\/\/[^/\s]+$/.test(origin)) continue
    let parsed: URL
    try {
      parsed = new URL(origin)
    } catch {
      continue
    }
    if (parsed.origin !== origin) continue
    if (parsed.username !== '' || parsed.password !== '') continue
    const isLocalPanel = (LOCAL_PANEL_ORIGINS as readonly string[]).includes(origin)
    if (parsed.protocol !== 'https:' && !isLocalPanel) continue
    if (!out.includes(origin)) out.push(origin)
  }
  return out
}

export function configuredOriginRaw (): string {
  const injected = (globalThis as { __AMBIFLUX_EXTENSION_ORIGINS__?: unknown }).__AMBIFLUX_EXTENSION_ORIGINS__
  if (typeof injected === 'string' && injected.length > 0) return injected
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
  return env?.AMBIFLUX_EXTENSION_ORIGINS ?? ''
}

export function panelOrigins (raw: string | undefined = configuredOriginRaw()): string[] {
  const origins: string[] = [...LOCAL_PANEL_ORIGINS]
  for (const origin of parseExtensionOrigins(raw)) {
    if (!origins.includes(origin)) origins.push(origin)
  }
  return origins
}

export function isAllowedExternalOrigin (origin: string | undefined, raw?: string): boolean {
  if (origin === undefined || origin === '') return false
  return panelOrigins(raw).includes(origin)
}

/** External status must not carry the live LED colours. */
export function stripExternalPreview (stats: EngineStats): EngineStats {
  if (stats.preview === undefined) return stats
  const { preview: _preview, ...rest } = stats
  return rest
}
