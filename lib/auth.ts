import { apiError, clientIp } from '#lib/http'
import { checkRateLimit, rateLimitHeaders } from '#lib/ratelimit'
import { getContext } from '#lib/server'

/**
 * Shared request gates. Each handler calls the gate it needs; nothing is
 * inherited from registration order.
 */

/**
 * Rate limit gate. Returns a response to send, or null to continue.
 *
 * Keyed by route as well as address so a burst against one route cannot
 * exhaust the budget for another.
 */
export function enforceRateLimit (request: Request, route: string): Response | null {
  const { config } = getContext()
  const result = checkRateLimit(`${route}:${clientIp(request, config.clientIp)}`, config.rateLimit)
  if (result.allowed) return null

  return apiError(
    429,
    'rate_limit_exceeded',
    { retryAfterSeconds: result.retryAfterSeconds },
    rateLimitHeaders(result)
  )
}
