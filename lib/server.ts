import { APP_VERSION } from '#data/version'
import { getConfig, type AppConfig } from '#lib/config'

/**
 * The per-instance application context.
 *
 * Built lazily on first use and cached for the life of the process. There is
 * no database and no signing key: the app is free.
 */

export interface AppContext {
  config: AppConfig
  appVersion: string
}

let context: AppContext | null = null

export function getContext (): AppContext {
  if (context) return context
  context = {
    config: getConfig(),
    appVersion: APP_VERSION
  }
  return context
}

/** Test seam: drops the cached context so a test can build a fresh one. */
export function resetContext (): void {
  context = null
}

/** Overrides the context, for tests. */
export function setContext (next: AppContext): void {
  context = next
}
