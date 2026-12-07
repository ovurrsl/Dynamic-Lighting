import { parseEngineConfig, type EngineConfig } from '#lib/engine/config'
import {
  MAX_PRESETS,
  PRESET_SCHEMA_VERSION,
  readLocalPresets,
  toPresetSlug,
  writeLocalPresets,
  type LocalPreset
} from '#lib/local-presets'
import {
  cropRectSchema,
  engineConfigSchema,
  presetExportDocumentSchema,
  versionedPresetPayloadSchema
} from '#lib/schemas'

export { PRESET_SCHEMA_VERSION }

export interface VersionedPresetPayload {
  version: 2
  config: EngineConfig
}

export interface PresetExportEntry {
  id?: string
  name: string
  updatedAt?: string
  version: 2
  config: EngineConfig
}

export interface PresetExportDocument {
  version: 2
  exportedAt: string
  presets: PresetExportEntry[]
}

function isPlainObject (value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validateAndParseConfig (rawConfig: unknown): EngineConfig {
  const checked = engineConfigSchema.safeParse(rawConfig)
  if (!checked.success) {
    const first = checked.error.issues[0]
    const path = first?.path.join('.') || 'config'
    throw new Error(`Geçersiz profil yapılandırması (${path}): ${first?.message ?? 'hatalı alan'}.`)
  }
  return parseEngineConfig(checked.data)
}

/**
 * Migrates v0 (bare EngineConfig), v1 ({ schemaVersion: 1 | version: 1, config, crop? }),
 * or v2 ({ version: 2, config }) payloads into canonical v2 form.
 */
export function migratePresetPayload (raw: unknown): VersionedPresetPayload {
  if (!isPlainObject(raw)) {
    throw new Error('Profil verisi bir JSON nesnesi olmalıdır.')
  }

  const rawVersion = raw.version ?? raw.schemaVersion
  if (rawVersion !== undefined) {
    if (typeof rawVersion !== 'number' || !Number.isInteger(rawVersion) || rawVersion < 0) {
      throw new Error('Geçersiz profil şema sürümü.')
    }
    if (rawVersion > PRESET_SCHEMA_VERSION) {
      throw new Error(`Desteklenmeyen profil şema sürümü: v${rawVersion}.`)
    }
    if (rawVersion === 1) {
      if (!isPlainObject(raw.config)) {
        throw new Error('v1 profil verisi geçerli bir config nesnesi içermelidir.')
      }
      const configInput: Record<string, unknown> = { ...raw.config }
      if (raw.crop !== undefined && configInput.crop === undefined) {
        const cropParsed = cropRectSchema.safeParse(raw.crop)
        if (!cropParsed.success) {
          throw new Error(`Geçersiz kırpma alanı: ${cropParsed.error.issues[0]?.message ?? 'hatalı'}`)
        }
        configInput.crop = cropParsed.data
      }
      const config = validateAndParseConfig(configInput)
      return { version: 2, config }
    }
    if (rawVersion === 2) {
      const normalized = raw.schemaVersion === 2 && raw.version === undefined
        ? { version: 2, config: raw.config }
        : raw
      const checked = versionedPresetPayloadSchema.safeParse(normalized)
      if (!checked.success) {
        const first = checked.error.issues[0]
        throw new Error(`Geçersiz v2 profil verisi (${first?.path.join('.') || 'payload'}): ${first?.message ?? 'hatalı'}.`)
      }
      const config = parseEngineConfig(checked.data.config)
      return { version: 2, config }
    }
    // rawVersion === 0
    if (isPlainObject(raw.config)) {
      return { version: 2, config: validateAndParseConfig(raw.config) }
    }
    const stripped: Record<string, unknown> = { ...raw }
    delete stripped.version
    delete stripped.schemaVersion
    return { version: 2, config: validateAndParseConfig(stripped) }
  }

  if ('layout' in raw) {
    return { version: 2, config: validateAndParseConfig(raw) }
  }

  throw new Error('Profil verisi tanınmayan biçimde veya layout alanı eksik.')
}

export function exportPresetsToJson (presets: readonly LocalPreset[]): string {
  const entries: PresetExportEntry[] = presets.map((preset) => {
    const migrated = migratePresetPayload(preset.payload)
    return {
      id: preset.id,
      name: preset.name,
      updatedAt: preset.updatedAt,
      version: PRESET_SCHEMA_VERSION,
      config: migrated.config
    }
  })

  const doc: PresetExportDocument = {
    version: PRESET_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    presets: entries
  }
  return JSON.stringify(doc, null, 2)
}

function normalizeEntry (rawEntry: unknown, fallbackName = 'İçe aktarılan profil'): PresetExportEntry {
  if (!isPlainObject(rawEntry)) {
    throw new Error('Profil kaydı bir nesne olmalıdır.')
  }

  const nameRaw = typeof rawEntry.name === 'string' ? rawEntry.name.trim() : ''
  const idRaw = typeof rawEntry.id === 'string' ? rawEntry.id.trim() : undefined
  const updatedAtRaw = typeof rawEntry.updatedAt === 'string' && rawEntry.updatedAt.trim().length > 0
    ? rawEntry.updatedAt.trim()
    : undefined

  let migrated: VersionedPresetPayload
  if ('config' in rawEntry) {
    const payloadCandidate: Record<string, unknown> = {
      config: rawEntry.config
    }
    if (rawEntry.version !== undefined) payloadCandidate.version = rawEntry.version
    else if (rawEntry.schemaVersion !== undefined) payloadCandidate.schemaVersion = rawEntry.schemaVersion
    else payloadCandidate.version = 1
    if (rawEntry.crop !== undefined) payloadCandidate.crop = rawEntry.crop
    migrated = migratePresetPayload(payloadCandidate)
  } else {
    migrated = migratePresetPayload(rawEntry)
  }

  const name = nameRaw.length > 0 ? nameRaw.slice(0, 120) : fallbackName
  return {
    ...(idRaw !== undefined && idRaw.length > 0 ? { id: idRaw.slice(0, 64) } : {}),
    name,
    ...(updatedAtRaw !== undefined ? { updatedAt: updatedAtRaw } : {}),
    version: 2,
    config: migrated.config
  }
}

export function importPresetsFromJson (json: string): PresetExportEntry[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    throw new Error('JSON dosyası çözümlenemedi.')
  }

  if (!isPlainObject(parsed)) {
    throw new Error('Profil JSON içeriği bir nesne olmalıdır.')
  }

  if ('presets' in parsed) {
    if (!Array.isArray(parsed.presets) || parsed.presets.length === 0) {
      throw new Error('İçe aktarılacak en az bir profil bulunmalıdır.')
    }
    const docVersion = parsed.version ?? parsed.schemaVersion
    if (typeof docVersion !== 'number' || !Number.isInteger(docVersion) || docVersion < 1) {
      throw new Error('Geçersiz profil belge sürümü.')
    }
    if (docVersion > PRESET_SCHEMA_VERSION) {
      throw new Error(`Desteklenmeyen profil belge sürümü: v${docVersion}.`)
    }

    if (docVersion === 2) {
      const checkedDoc = presetExportDocumentSchema.safeParse(parsed)
      if (!checkedDoc.success) {
        const first = checkedDoc.error.issues[0]
        throw new Error(`Geçersiz profil belgesi (${first?.path.join('.') || 'document'}): ${first?.message ?? 'hatalı'}.`)
      }
      return checkedDoc.data.presets.map((entry) => ({
        ...(entry.id !== undefined ? { id: entry.id } : {}),
        name: entry.name,
        ...(entry.updatedAt !== undefined ? { updatedAt: entry.updatedAt } : {}),
        version: 2,
        config: parseEngineConfig(entry.config)
      }))
    }

    // Document v1 migration
    return parsed.presets.map((entry) => {
      if (!isPlainObject(entry) || typeof entry.name !== 'string' || entry.name.trim().length === 0) {
        throw new Error('Belgedeki her profil geçerli bir ad içermelidir.')
      }
      return normalizeEntry(entry, entry.name)
    })
  }

  return [normalizeEntry(parsed)]
}

export function importPresetsIntoStorage (json: string): { presets: LocalPreset[]; importedCount: number } {
  const entries = importPresetsFromJson(json)
  const existing = readLocalPresets()
  const nextList = existing.map((preset) => ({ ...preset }))
  const batchIds = new Set<string>()
  const nowIso = new Date().toISOString()

  for (const entry of entries) {
    const rawBase = entry.id !== undefined && entry.id.trim().length > 0
      ? toPresetSlug(entry.id)
      : toPresetSlug(entry.name)

    let resolvedId = rawBase
    let suffix = 2
    while (batchIds.has(resolvedId)) {
      const suffixStr = `-${suffix}`
      resolvedId = `${rawBase.slice(0, Math.max(1, 64 - suffixStr.length))}${suffixStr}`
      suffix++
    }
    batchIds.add(resolvedId)

    const nextPreset: LocalPreset = {
      id: resolvedId,
      name: entry.name,
      payload: {
        version: PRESET_SCHEMA_VERSION,
        config: entry.config
      },
      updatedAt: entry.updatedAt ?? nowIso
    }

    const idx = nextList.findIndex((preset) => preset.id === resolvedId)
    if (idx >= 0) {
      nextList[idx] = nextPreset
    } else {
      nextList.push(nextPreset)
    }
  }

  if (nextList.length > MAX_PRESETS) {
    throw new Error(`En fazla ${MAX_PRESETS} profil saklanabilir (şu an ${existing.length}, eklenecek toplam ${nextList.length - existing.length}).`)
  }

  const saved = writeLocalPresets(nextList)
  return { presets: saved, importedCount: entries.length }
}
