import { apiError, clientIp } from '#lib/http'
import { verifyToken } from '#lib/licence'
import { checkRateLimit, rateLimitHeaders } from '#lib/ratelimit'
import { getContext } from '#lib/server'

/**
 * Shared request gates.
 *
 * Fastify expressed these as an `addHook('preHandler')` registered once per
 * plugin. There is no hook here, so each handler calls these explicitly. That is
 * more typing and one better property: which gate applies to which route is
 * visible in the handler instead of inherited from registration order.
 */

export interface LicenceIdentity {
  key: string
  tier: string
  features: string[]
  expired: boolean
}

/**
 * Rate limit gate. Returns a response to send, or null to continue.
 *
 * Keyed by route as well as address so a burst of activations cannot exhaust the
 * budget for preset reads.
 */
export function enforceRateLimit (request: Request, route: string): Response | null {
  const { config } = getContext()
  const result = checkRateLimit(`${route}:${clientIp(request)}`, config.rateLimit)
  if (result.allowed) return null

  return apiError(
    429,
    'rate_limit_exceeded',
    { retryAfterSeconds: result.retryAfterSeconds },
    rateLimitHeaders(result)
  )
}

/**
 * Bearer-token gate for the preset endpoints.
 *
 * The licence token IS the credential - there is no separate session system. It
 * is already signed, already scoped to one licence, and the client already holds
 * it, so adding passwords on top would buy nothing.
 *
 * Tokens within the offline grace window are accepted so transient refresh
 * failures do not cut off active customers, while tokens expired past grace
 * are rejected.
 */
const BEARER_HEADER = /^Bearer\s+(\S+)$/i
const MIN_TOKEN_LENGTH = 32
const MAX_TOKEN_LENGTH = 4096

export function requireLicence (
  request: Request
): { ok: true, licence: LicenceIdentity } | { ok: false, response: Response } {
  const header = request.headers.get('authorization')?.trim() ?? ''
  const match = BEARER_HEADER.exec(header)

  if (!match) {
    return { ok: false, response: apiError(401, 'authorization_required') }
  }

  const token = match[1]!
  if (token.length < MIN_TOKEN_LENGTH || token.length > MAX_TOKEN_LENGTH) {
    return { ok: false, response: apiError(401, 'token_malformed') }
  }

  const { licenceKeys } = getContext()
  const result = verifyToken(licenceKeys.publicKey, token)
  if (!result.ok) {
    return { ok: false, response: apiError(401, result.reason) }
  }
  if (result.expired && !result.withinGrace) {
    return { ok: false, response: apiError(401, 'token_expired') }
  }

  return {
    ok: true,
    licence: {
      key: result.payload.key,
      tier: result.payload.tier,
      features: result.payload.features ?? [],
      expired: result.expired
    }
  }
}
