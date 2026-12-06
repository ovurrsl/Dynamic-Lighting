import { enforceRateLimit, requireLicence } from '#lib/auth'
import {
  PRESET_MAX_BODY_BYTES,
  apiError,
  json,
  noContent,
  readJsonBody,
  validationError,
  withErrorHandling
} from '#lib/http'
import { presetIdParam, putPresetBody } from '#lib/schemas'
import { getContext } from '#lib/server'
import type { Storage } from '#lib/storage/types'

export const MAX_PRESETS_PER_LICENCE = 50

async function ensureActiveLicence (storage: Storage, licenceKey: string): Promise<Response | null> {
  const licence = await storage.getLicence(licenceKey)
  if (!licence) return apiError(404, 'licence_not_found')
  if (licence.status !== 'active') {
    return apiError(403, 'licence_revoked', { status: licence.status })
  }
  return null
}

export const listPresets = withErrorHandling(async (request: Request) => {
  const limited = enforceRateLimit(request, 'presets:list')
  if (limited) return limited

  const auth = requireLicence(request)
  if (!auth.ok) return auth.response

  const { storage } = getContext()
  const denied = await ensureActiveLicence(storage, auth.licence.key)
  if (denied) return denied

  const presets = await storage.listPresets(auth.licence.key)

  return json({
    presets: presets.map(({ id, name, payload, updatedAt }) => ({
      id,
      name,
      payload,
      updatedAt: updatedAt instanceof Date ? updatedAt.toISOString() : updatedAt
    }))
  })
})

export const putPreset = withErrorHandling(async (request: Request, rawId: string) => {
  const limited = enforceRateLimit(request, 'presets:put')
  if (limited) return limited

  const auth = requireLicence(request)
  if (!auth.ok) return auth.response

  const { storage } = getContext()
  const denied = await ensureActiveLicence(storage, auth.licence.key)
  if (denied) return denied

  const idCheck = presetIdParam.safeParse(rawId)
  if (!idCheck.success) return validationError(idCheck.error)

  const body = await readJsonBody(request, PRESET_MAX_BODY_BYTES)
  if (!body.ok) return body.response

  const parsed = putPresetBody.safeParse(body.value)
  if (!parsed.success) return validationError(parsed.error)

  const existing = await storage.listPresets(auth.licence.key)
  const isUpdate = existing.some((preset) => preset.id === idCheck.data)
  if (!isUpdate && existing.length >= MAX_PRESETS_PER_LICENCE) {
    return apiError(403, 'preset_limit_reached', { limit: MAX_PRESETS_PER_LICENCE })
  }

  const row = await storage.putPreset({
    licenceKey: auth.licence.key,
    id: idCheck.data,
    name: parsed.data.name,
    payload: parsed.data.payload as Record<string, unknown>
  })

  return json({
    id: row.id,
    name: row.name,
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : row.updatedAt
  })
})

export const deletePreset = withErrorHandling(async (request: Request, rawId: string) => {
  const limited = enforceRateLimit(request, 'presets:delete')
  if (limited) return limited

  const auth = requireLicence(request)
  if (!auth.ok) return auth.response

  const { storage } = getContext()
  const denied = await ensureActiveLicence(storage, auth.licence.key)
  if (denied) return denied

  const idCheck = presetIdParam.safeParse(rawId)
  if (!idCheck.success) return validationError(idCheck.error)

  const deleted = await storage.deletePreset({
    licenceKey: auth.licence.key,
    id: idCheck.data
  })

  if (!deleted) return apiError(404, 'preset_not_found')
  return noContent()
})
