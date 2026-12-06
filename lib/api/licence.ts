import { enforceRateLimit } from '#lib/auth'
import type { AppConfig } from '#lib/config'
import { issueGrant } from '#lib/grant'
import { apiError, json, readJsonBody, validationError, withErrorHandling } from '#lib/http'
import { verifyToken } from '#lib/licence'
import { activateBody, refreshBody } from '#lib/schemas'
import { getContext, type LicenceKeys } from '#lib/server'
import type { Storage } from '#lib/storage/types'

async function claimAndIssueGrant ({
  storage,
  licenceKeys,
  config,
  licenceKey,
  fingerprint,
  appVersion
}: {
  storage: Storage
  licenceKeys: LicenceKeys
  config: AppConfig
  licenceKey: string
  fingerprint: string
  appVersion?: string | null
}): Promise<Response> {
  const licence = await storage.getLicence(licenceKey)
  if (!licence) return apiError(404, 'licence_not_found')
  if (licence.status !== 'active') {
    return apiError(403, 'licence_inactive', { status: licence.status })
  }

  const claim = await storage.claimActivation({ licenceKey, fingerprint, appVersion })
  if (claim.outcome === 'not_found') return apiError(404, 'licence_not_found')
  if (claim.outcome === 'inactive') {
    return apiError(403, 'licence_inactive', { status: claim.licenceStatus ?? 'inactive' })
  }
  if (claim.outcome === 'limit_reached') {
    return apiError(403, 'seat_limit_reached', {
      seats: { used: claim.seatCount, max: claim.maxSeats }
    })
  }

  return json({
    ...issueGrant(licenceKeys, config, licence, fingerprint),
    seats: { used: claim.seatCount, max: claim.maxSeats }
  })
}

export const activate = withErrorHandling(async (request: Request) => {
  const limited = enforceRateLimit(request, 'licence:activate')
  if (limited) return limited

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = activateBody.safeParse(body.value)
  if (!parsed.success) return validationError(parsed.error)

  const { licenceKey, fingerprint, appVersion } = parsed.data
  const { storage, licenceKeys, config } = getContext()

  return claimAndIssueGrant({
    storage,
    licenceKeys,
    config,
    licenceKey,
    fingerprint,
    appVersion
  })
})

/**
 * Refreshes a token. Deliberately accepts an *expired* token: expiry is how the
 * client knows to ask again, not a reason to refuse. The licence row is the
 * authority, which is what makes revocation work - a refunded key stops
 * refreshing and its last token ages out within one TTL.
 */
export const refresh = withErrorHandling(async (request: Request) => {
  const limited = enforceRateLimit(request, 'licence:refresh')
  if (limited) return limited

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = refreshBody.safeParse(body.value)
  if (!parsed.success) return validationError(parsed.error)

  const { storage, licenceKeys, config } = getContext()

  const result = verifyToken(licenceKeys.publicKey, parsed.data.token)
  if (!result.ok) return apiError(401, result.reason)

  const { key: licenceKey, fp: fingerprint } = result.payload
  return claimAndIssueGrant({
    storage,
    licenceKeys,
    config,
    licenceKey,
    fingerprint
  })
})
