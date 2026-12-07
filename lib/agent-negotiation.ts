export const MARKDOWN_PATHS = new Set(['/', '/about', '/contact', '/terms'])

/**
 * Normalizes page paths by collapsing trailing slashes (except root `/`).
 */
export function normalizePagePath (pathname: string): string {
  if (pathname.length > 1) {
    const trimmed = pathname.replace(/\/+$/, '')
    return trimmed.length === 0 ? '/' : trimmed
  }
  return pathname || '/'
}

function parseQuality (params: string[]): number {
  for (const param of params) {
    const trimmed = param.trim().toLowerCase()
    if (!trimmed.startsWith('q=')) continue
    const parsed = Number(trimmed.slice(2))
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) return 0
    return parsed
  }
  return 1
}

/**
 * Returns true when an HTTP `Accept` header explicitly asks for `text/markdown`
 * with positive quality greater than or equal to any explicit `text/html` preference.
 */
export function prefersMarkdown (acceptHeader: string | null): boolean {
  if (!acceptHeader) return false

  let markdownQ = -1
  let htmlQ = -1

  for (const rawEntry of acceptHeader.split(',')) {
    const parts = rawEntry.split(';')
    const mediaType = parts[0]?.trim().toLowerCase()
    if (!mediaType) continue
    const q = parseQuality(parts.slice(1))

    if (mediaType === 'text/markdown') {
      if (q > markdownQ) markdownQ = q
    } else if (mediaType === 'text/html') {
      if (q > htmlQ) htmlQ = q
    }
  }

  if (markdownQ <= 0) return false
  if (htmlQ > markdownQ) return false
  return true
}

/**
 * Builds the RFC 8288 `Link` header advertising `llms.txt`, the Markdown
 * alternate representation, and the MCP server card.
 */
export function buildAgentLinkHeader (pathname: string): string {
  const normalized = normalizePagePath(pathname)
  const encodedPath = encodeURIComponent(normalized)
  return [
    '</llms.txt>; rel="describedby"; type="text/plain"',
    `</api/markdown?path=${encodedPath}>; rel="alternate"; type="text/markdown"`,
    '</.well-known/mcp/server-card.json>; rel="service-desc"; type="application/json"'
  ].join(', ')
}
