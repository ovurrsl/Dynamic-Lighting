/**
 * The storage contract.
 *
 * This interface is the reason swapping MySQL for Supabase was a day and not a
 * rewrite, so it is worth keeping honest: routes may only use what is declared
 * here, and a driver may not leak its dialect through the return types.
 */

export interface Licence {
  key: string
  tier: string
  maxSeats: number
  status: string
  features: string[]
}

export interface Activation {
  licenceKey: string
  fingerprint: string
  appVersion: string | null
  firstSeen: Date | string
  lastSeen: Date | string
}

export interface Preset {
  licenceKey: string
  id: string
  name: string
  payload: Record<string, unknown>
  updatedAt: Date | string
}

export type ClaimActivationOutcome = 'created' | 'existing' | 'limit_reached' | 'not_found' | 'inactive'

export interface ClaimActivationResult {
  outcome: ClaimActivationOutcome
  licenceStatus?: string
  maxSeats: number
  seatCount: number
}

export interface Storage {
  readonly driver: string
  close: () => Promise<void>
  ping: () => Promise<boolean>
  getLicence: (key: string) => Promise<Licence | null>
  listActivations: (licenceKey: string) => Promise<Activation[]>
  /**
   * Atomically verifies the licence is active, checks the seat cap under a
   * row lock, and inserts or updates one activation seat.
   */
  claimActivation: (input: {
    licenceKey: string
    fingerprint: string
    appVersion?: string | null
  }) => Promise<ClaimActivationResult>
  deleteActivation: (input: { licenceKey: string, fingerprint: string }) => Promise<boolean>
  listPresets: (licenceKey: string) => Promise<Preset[]>
  putPreset: (input: {
    licenceKey: string
    id: string
    name: string
    payload: Record<string, unknown>
  }) => Promise<Preset>
  deletePreset: (input: { licenceKey: string, id: string }) => Promise<boolean>
}
