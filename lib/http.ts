import type { ZodError } from 'zod'

import { getContext } from '#lib/server'

/**
 * Response helpers, so every endpoint answers in one shape.
 *
 * The Fastify app had a single error handler that guaranteed this. Route handlers
 * have no equivalent hook, so the guarantee has to come from everything going
 * through these functions.
 *
 * These return a plain web `Response`, not `NextResponse`. Next accepts either,
 * and avoiding the `next/server` import keeps this module - and therefore every
 * handler built on it - importable by the test runner directly, with no build
 * step and no bundler in the loop.
 */

const NO_STORE = {
  // Next caches aggressively by default. API responses here are live status,
  // not documents, so a cache hit would be a stale read.
  'cache-control': 'no-store, max-age=0',
  'content-type': 'application/json; charset=utf-8'
} as const

export function json (body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...NO_STORE, ...headers }
  })
}

export function apiError (
  status: number,
  code: string,
  extra: Record<string, unknown> = {},
  headers: Record<string, string> = {}
): Response {
  return json({ error: code, ...extra }, status, headers)
}

/**
 * Turns a Zod failure into the 400 body.
 *
 * `problems` is a flat array of "field: message" strings, which fixes a mismatch
 * carried over from the Fastify version: the server sent `{error, message}` while
 * the web client read `detail.problems`, so validation detail never actually
 * reached the user - they saw the bare code. The client always expected this
 * shape; now it gets it.
 */
export function validationError (error: ZodError): Response {
  const problems = error.issues.map((issue) => {
    const path = issue.path.join('.')
    return path ? `${path}: ${issue.message}` : issue.message
  })
  return json({ error: 'validation_failed', problems }, 400)
}

export interface ClientIpOptions {
  /** Header the trusted proxy writes. Empty means do not trust any forwarded address. */
  header: string
  /**
   * How many proxies on the right of the list are trusted. 1 takes the
   * rightmost entry, which a single proxy appended and the client cannot set.
   * The leftmost entry is the one a client can spoof.
   */
  hops: number
}

/**
 * The client address from a configured proxy header.
 *
 * The socket peer is the proxy, so the only client address is one the proxy
 * wrote. Which header that is, and how many hops to count from the right, come
 * from the environment (`CLIENT_IP_HEADER`, `CLIENT_IP_HOPS`). No platform
 * header is special-cased.
 */
export function clientIp (request: Request, options: ClientIpOptions): string {
  const header = options.header.trim().toLowerCase()
  if (header === '' || !Number.isInteger(options.hops) || options.hops < 1) return 'unknown'
  const raw = request.headers.get(header)
  if (raw === null) return 'unknown'
  const parts = raw.split(',').map((part) => part.trim()).filter((part) => part.length > 0)
  const index = parts.length - options.hops
  if (index < 0 || index >= parts.length) return 'unknown'
  return parts[index] ?? 'unknown'
}

function configuredCorsOrigins (): readonly string[] {
  try {
    return getContext().config.corsOrigins
  } catch {
    return []
  }
}

function appendVary (headers: Headers, token: string): void {
  const existing = headers.get('vary')
  if (existing === null || existing.trim() === '') {
    headers.set('vary', token)
    return
  }
  const parts = existing.split(',').map((item) => item.trim().toLowerCase())
  if (!parts.includes(token.toLowerCase())) {
    headers.append('vary', token)
  }
}

/**
 * Applies explicit CORS allowlist headers when `CORS_ORIGINS` is configured.
 * Empty allowlist remains same-origin; `*` is never emitted.
 */
export function applyCorsHeaders (
  request: Request | undefined,
  response: Response,
  allowedOrigins: readonly string[] = configuredCorsOrigins()
): Response {
  if (allowedOrigins.length === 0) return response

  appendVary(response.headers, 'Origin')
  const origin = request?.headers.get('origin')
  if (origin !== null && origin !== undefined && origin !== '*' && allowedOrigins.includes(origin)) {
    response.headers.set('access-control-allow-origin', origin)
  }
  return response
}

/**
 * Handles CORS preflight (`OPTIONS`) requests using the configured allowlist.
 */
export function corsPreflight (
  request: Request,
  methods = 'GET, HEAD, OPTIONS',
  allowedOrigins: readonly string[] = configuredCorsOrigins()
): Response {
  const headers = new Headers({
    'cache-control': 'no-store, max-age=0',
    vary: 'Origin'
  })
  const origin = request.headers.get('origin')
  if (origin !== null && origin !== '*' && allowedOrigins.includes(origin)) {
    headers.set('access-control-allow-origin', origin)
    headers.set('access-control-allow-methods', methods)
    headers.set('access-control-allow-headers', 'Content-Type, Accept')
    headers.set('access-control-max-age', '600')
  }
  return new Response(null, { status: 204, headers })
}

/**
 * Wraps a handler so an unexpected throw becomes a logged 500 with an opaque
 * body, never a stack trace on the wire, and applies configured CORS headers.
 */
export function withErrorHandling<C = unknown> (
  handler: (request: Request, context: C) => Promise<Response>
) {
  return async (request?: Request, context?: C): Promise<Response> => {
    try {
      const response = await handler(request as Request, context as C)
      return applyCorsHeaders(request, response)
    } catch (error) {
      console.error(JSON.stringify({
        level: 'error',
        msg: 'request failed',
        url: request?.url ?? 'unknown',
        method: request?.method ?? 'unknown',
        err: error instanceof Error ? { message: error.message, stack: error.stack } : String(error)
      }))
      return applyCorsHeaders(request, apiError(500, 'internal_error'))
    }
  }
}
