import type { SupabaseClient } from '@supabase/supabase-js'

import type {
  Activation,
  ClaimActivationOutcome,
  Licence,
  Preset,
  Storage
} from '#lib/storage/types'

/**
 * Supabase (Postgres) storage.
 *
 * Chosen over the previous MySQL driver for one structural reason: this talks
 * HTTP, not a database socket. A serverless function cannot hold a connection
 * pool across invocations - each cold start would open a fresh handshake and a
 * burst of traffic would exhaust the server's connection limit - and Hostinger's
 * shared MySQL is not reachable from rotating egress addresses anyway. An HTTP
 * client has no pool to get wrong, so the same code runs unchanged whether the
 * app is a long-lived `next start` process or a per-request function.
 *
 * The client is imported lazily, exactly as `mysql2` was, so /healthz, /v1/version
 * and every static asset stay off the driver's code path. /healthz is therefore
 * still the cheapest possible warm-up ping.
 */

export interface SupabaseStorageOptions {
  url: string
  serviceRoleKey: string
}

interface LicenceRow {
  licence_key: string
  tier: string
  max_seats: number
  status: string
  features: string[] | null
}

interface ActivationRow {
  licence_key: string
  fingerprint: string
  app_version: string | null
  first_seen: string
  last_seen: string
}

interface PresetRow {
  licence_key: string
  preset_id: string
  name: string
  payload: Record<string, unknown>
  updated_at: string
}

interface ClaimActivationRow {
  outcome: ClaimActivationOutcome
  licence_status: string | null
  max_seats: number
  seat_count: number
}

const SUPABASE_TIMEOUT_MS = 5000

function fetchWithTimeout (
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1]
): Promise<Response> {
  const timeoutSignal = AbortSignal.timeout(SUPABASE_TIMEOUT_MS)
  const signal = init?.signal
    ? AbortSignal.any([init.signal, timeoutSignal])
    : timeoutSignal
  return fetch(input, { ...init, signal })
}

export function createSupabaseStorage (options: SupabaseStorageOptions): Storage {
  let client: SupabaseClient | null = null

  async function getClient (): Promise<SupabaseClient> {
    if (client) return client
    const { createClient } = await import('@supabase/supabase-js')
    client = createClient(options.url, options.serviceRoleKey, {
      auth: {
        // There is no end user here and no session to keep. Leaving these on
        // makes the server-side client try to persist and refresh tokens it
        // will never have.
        persistSession: false,
        autoRefreshToken: false
      },
      global: {
        fetch: fetchWithTimeout
      }
    })
    return client
  }

  return {
    driver: 'supabase',

    async close () {
      // Nothing to close: the client is stateless HTTP. Kept so the interface
      // stays the same for drivers that do hold resources.
      client = null
    },

    async ping () {
      const db = await getClient()
      // Limit to 1 row without count:'exact' so readiness proves DB reachability
      // without scanning the full licences table.
      const { error } = await db
        .from('licences')
        .select('licence_key')
        .limit(1)
      if (error) throw new Error(`supabase ping failed: ${error.message}`)
      return true
    },

    async getLicence (key) {
      const db = await getClient()
      const { data, error } = await db
        .from('licences')
        .select('licence_key, tier, max_seats, status, features')
        .eq('licence_key', key)
        // maybeSingle, not single: a missing licence is an expected 404, not an
        // error worth throwing over.
        .maybeSingle<LicenceRow>()

      if (error) throw new Error(`getLicence failed: ${error.message}`)
      if (!data) return null

      const licence: Licence = {
        key: data.licence_key,
        tier: data.tier,
        maxSeats: data.max_seats,
        status: data.status,
        // jsonb comes back already parsed, so the readJson() normaliser the
        // MySQL driver needed for its string-or-object JSON columns is gone.
        features: Array.isArray(data.features) ? data.features : []
      }
      return licence
    },

    async listActivations (licenceKey) {
      const db = await getClient()
      const { data, error } = await db
        .from('activations')
        .select('licence_key, fingerprint, app_version, first_seen, last_seen')
        .eq('licence_key', licenceKey)
        .returns<ActivationRow[]>()

      if (error) throw new Error(`listActivations failed: ${error.message}`)
      return (data ?? []).map((row): Activation => ({
        licenceKey: row.licence_key,
        fingerprint: row.fingerprint,
        appVersion: row.app_version,
        firstSeen: row.first_seen,
        lastSeen: row.last_seen
      }))
    },

    /**
     * One round trip, one transaction, genuinely atomic.
     *
     * claim_activation locks the parent licences row FOR UPDATE, updates an
     * existing seat or enforces max_seats before inserting a new seat, avoiding
     * both the TOCTOU seat race on /activate and seat-cap bypass on /refresh.
     */
    async claimActivation ({ licenceKey, fingerprint, appVersion }) {
      const db = await getClient()
      const { data, error } = await db
        .rpc('claim_activation', {
          p_licence_key: licenceKey,
          p_fingerprint: fingerprint,
          p_app_version: appVersion ?? null
        })
        .returns<ClaimActivationRow[]>()

      if (error) throw new Error(`claimActivation failed: ${error.message}`)
      const row = Array.isArray(data) ? data[0] : (data as ClaimActivationRow | null)
      if (!row) throw new Error('claimActivation returned no row')

      return {
        outcome: row.outcome,
        licenceStatus: row.licence_status ?? undefined,
        maxSeats: row.max_seats,
        seatCount: row.seat_count
      }
    },

    async deleteActivation ({ licenceKey, fingerprint }) {
      const db = await getClient()
      // .select() after .delete() returns the removed rows, which is how we know
      // whether anything matched without a second query.
      const { data, error } = await db
        .from('activations')
        .delete()
        .eq('licence_key', licenceKey)
        .eq('fingerprint', fingerprint)
        .select('fingerprint')

      if (error) throw new Error(`deleteActivation failed: ${error.message}`)
      return (data ?? []).length > 0
    },

    async listPresets (licenceKey) {
      const db = await getClient()
      const { data, error } = await db
        .from('presets')
        .select('licence_key, preset_id, name, payload, updated_at')
        .eq('licence_key', licenceKey)
        .order('preset_id', { ascending: true })
        .returns<PresetRow[]>()

      if (error) throw new Error(`listPresets failed: ${error.message}`)
      return (data ?? []).map((row): Preset => ({
        licenceKey: row.licence_key,
        id: row.preset_id,
        name: row.name,
        payload: row.payload ?? {},
        updatedAt: row.updated_at
      }))
    },

    async putPreset ({ licenceKey, id, name, payload }) {
      const db = await getClient()
      const { data, error } = await db
        .from('presets')
        .upsert(
          {
            licence_key: licenceKey,
            preset_id: id,
            name,
            payload,
            // Set explicitly because Postgres has no ON UPDATE CURRENT_TIMESTAMP.
            // A trigger would also work; doing it here keeps the behaviour
            // visible at the call site instead of hidden in the schema.
            updated_at: new Date().toISOString()
          },
          { onConflict: 'licence_key,preset_id' }
        )
        .select('licence_key, preset_id, name, payload, updated_at')
        .single<PresetRow>()

      if (error) throw new Error(`putPreset failed: ${error.message}`)
      if (!data) throw new Error('putPreset returned no row')

      return {
        licenceKey: data.licence_key,
        id: data.preset_id,
        name: data.name,
        payload: data.payload ?? {},
        updatedAt: data.updated_at
      }
    },

    async deletePreset ({ licenceKey, id }) {
      const db = await getClient()
      const { data, error } = await db
        .from('presets')
        .delete()
        .eq('licence_key', licenceKey)
        .eq('preset_id', id)
        .select('preset_id')

      if (error) throw new Error(`deletePreset failed: ${error.message}`)
      return (data ?? []).length > 0
    }
  }
}
