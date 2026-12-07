import { loadConfig, type EnvLike } from '#lib/config'
import { resetRateLimits } from '#lib/ratelimit'
import { setContext, type AppContext } from '#lib/server'

/**
 * Test harness.
 *
 * Handlers in lib/api take a web Request and return a web Response, so a test
 * calls them directly. No server, no port, no build.
 */

const BASE_ENV: EnvLike = {
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  // Keep the rate limiter out of the way of the functional assertions; it has
  // its own test.
  RATE_LIMIT_MAX: '1000'
}

export interface Harness {
  context: AppContext
}

export function harness (overrides: EnvLike = {}): Harness {
  resetRateLimits()

  const config = loadConfig({ ...BASE_ENV, ...overrides })
  const context: AppContext = {
    config,
    appVersion: '0.1.0-test'
  }
  setContext(context)
  return { context }
}

const ORIGIN = 'http://localhost'

export function getRequest (path: string, headers: Record<string, string> = {}): Request {
  return new Request(`${ORIGIN}${path}`, { method: 'GET', headers })
}

export function bodyRequest (
  method: string,
  path: string,
  body: unknown,
  headers: Record<string, string> = {}
): Request {
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body)
  })
}

export async function readBody (response: Response): Promise<Record<string, unknown>> {
  return await response.json() as Record<string, unknown>
}
