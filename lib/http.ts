import type { ZodError } from 'zod'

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

export function noContent (): Response {
  return new Response(null, {
    status: 204,
    headers: { 'cache-control': 'no-store, max-age=0' }
  })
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

export const DEFAULT_MAX_BODY_BYTES = 8192
export const PRESET_MAX_BODY_BYTES = 65536

/**
 * Parses a JSON body with a strict byte cap without letting malformed input
 * become a 500.
 *
 * Fastify rejected bad JSON before a handler ran. Here `request.json()` throws,
 * and an unhandled throw in a route handler is a 500 - which would tell a client
 * author "the server is broken" when the truth is "your body is not JSON".
 */
export async function readJsonBody (
  request: Request,
  maxBytes: number = DEFAULT_MAX_BODY_BYTES
): Promise<{ ok: true, value: unknown } | { ok: false, response: Response }> {
  const contentLength = request.headers.get('content-length')
  if (contentLength !== null) {
    const declared = Number(contentLength)
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, response: apiError(413, 'payload_too_large') }
    }
  }

  if (!request.body) {
    return { ok: false, response: apiError(400, 'invalid_json') }
  }

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      totalBytes += value.byteLength
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {})
        return { ok: false, response: apiError(413, 'payload_too_large') }
      }
      chunks.push(value)
    }
  } catch {
    return { ok: false, response: apiError(400, 'invalid_json') }
  }

  const combined = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }

  try {
    const text = new TextDecoder().decode(combined)
    return { ok: true, value: JSON.parse(text) }
  } catch {
    return { ok: false, response: apiError(400, 'invalid_json') }
  }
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

/**
 * Wraps a handler so an unexpected throw becomes a logged 500 with an opaque
 * body, never a stack trace on the wire.
 */
export function withErrorHandling<C> (
  handler: (request: Request, context: C) => Promise<Response>
) {
  return async (request: Request, context: C): Promise<Response> => {
    try {
      return await handler(request, context)
    } catch (error) {
      console.error(JSON.stringify({
        level: 'error',
        msg: 'request failed',
        url: request.url,
        method: request.method,
        err: error instanceof Error ? { message: error.message, stack: error.stack } : String(error)
      }))
      return apiError(500, 'internal_error')
    }
  }
}
