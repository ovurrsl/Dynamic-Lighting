/**
 * Monitor profiles stored in this browser.
 *
 * The app is free and has no account. A profile is a name plus an opaque
 * engine payload, kept in localStorage so it survives a reload on this
 * machine and never leaves it. Storage can throw (private windows, blocked
 * site data); callers surface that as a save error.
 */

export interface LocalPreset {
  id: string
  name: string
  payload: Record<string, unknown>
  updatedAt: string
}

const STORAGE_KEY = 'ambiflux.presets'
const MAX_PRESETS = 50

function storage (): Storage {
  if (typeof localStorage === 'undefined') {
    throw new Error('Bu tarayıcı profilleri saklayamıyor.')
  }
  return localStorage
}

export function readLocalPresets (): LocalPreset[] {
  try {
    const raw = storage().getItem(STORAGE_KEY)
    if (raw === null || raw === '') return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isPreset)
  } catch (error) {
    if (error instanceof SyntaxError) return []
    throw error
  }
}

export function upsertLocalPreset (input: { id: string, name: string, payload: Record<string, unknown> }): LocalPreset[] {
  const current = readLocalPresets()
  const existing = current.find((preset) => preset.id === input.id)
  if (existing === undefined && current.length >= MAX_PRESETS) {
    throw new Error(`En fazla ${MAX_PRESETS} profil saklanabilir.`)
  }
  const next: LocalPreset = {
    id: input.id,
    name: input.name,
    payload: input.payload,
    updatedAt: new Date().toISOString()
  }
  const presets = existing === undefined
    ? [...current, next]
    : current.map((preset) => preset.id === input.id ? next : preset)
  storage().setItem(STORAGE_KEY, JSON.stringify(presets))
  return presets
}

export function deleteLocalPreset (id: string): LocalPreset[] {
  const presets = readLocalPresets().filter((preset) => preset.id !== id)
  storage().setItem(STORAGE_KEY, JSON.stringify(presets))
  return presets
}

function isPreset (value: unknown): value is LocalPreset {
  if (typeof value !== 'object' || value === null) return false
  const row = value as Record<string, unknown>
  return typeof row.id === 'string' &&
    typeof row.name === 'string' &&
    typeof row.updatedAt === 'string' &&
    typeof row.payload === 'object' &&
    row.payload !== null &&
    !Array.isArray(row.payload)
}
