import { enforceRateLimit } from '#lib/auth'
import { configProblems } from '#lib/config'
import { json, withErrorHandling } from '#lib/http'
import { getContext } from '#lib/server'

/**
 * Liveness. Does not read configuration beyond constructing a response, so a
 * sleeping host can use it as a cheap warm-up ping.
 */
export const healthz = withErrorHandling(async (): Promise<Response> => json({ status: 'ok' }))

/**
 * Readiness. Reports configuration problems. There is no database to ping.
 */
export const readyz = withErrorHandling(async (request: Request): Promise<Response> => {
  const problems = configProblems()
  if (problems) {
    return json({ status: 'misconfigured', problems }, 503)
  }

  const limited = enforceRateLimit(request, 'readyz')
  if (limited) return limited

  return json({ status: 'ok' })
})

export const version = withErrorHandling(async (): Promise<Response> => {
  const { appVersion } = getContext()
  return json({
    name: 'ambiflux',
    version: appVersion
  })
})
