import { isHstsEnabled } from '#lib/security-headers'

export interface AppConfig {
  nodeEnv: string
  isProduction: boolean
  logLevel: string
  /**
   * Explicit cross-origin allowlist written as exact `Access-Control-Allow-Origin`
   * on API responses and `OPTIONS` preflights. Wildcard `*` is rejected.
   */
  corsOrigins: string[]
  security: { hsts: boolean }
  rateLimit: { max: number, windowMs: number }
  /**
   * Which request header holds the client address, and how many trusted proxy
   * hops sit to the right of it. The header name is whatever the operator's
   * proxy writes. An empty header means the app does not trust a forwarded
   * address. `hops` counts from the right: 1 is the nearest proxy's entry.
   */
  clientIp: { header: string, hops: number }
}

function int (value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback
  const trimmed = value.trim()
  const parsed = trimmed === '' ? Number.NaN : Number(trimmed)
  if (!Number.isInteger(parsed)) throw new Error(`expected an integer, got "${value}"`)
  return parsed
}

function list (value: string | undefined): string[] {
  if (!value) return []
  return value.split(',').map((entry) => entry.trim()).filter(Boolean)
}

/**
 * Reads configuration from the environment and collects every problem before
 * complaining, so a misconfigured deploy sees the whole list at once.
 *
 * The app is free. There is no signing key and no database. The only secret
 * check left is that a `NEXT_PUBLIC_` name must not look like a credential:
 * Next inlines that prefix into the browser bundle.
 */
export type EnvLike = Record<string, string | undefined>

export function loadConfig (env: EnvLike = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV ?? 'development'
  const isProduction = nodeEnv === 'production'
  const errors: string[] = []

  for (const key of Object.keys(env)) {
    if (key.startsWith('NEXT_PUBLIC_') && /SIGNING|SECRET|SERVICE_ROLE|PRIVATE/i.test(key)) {
      errors.push(`${key} is public: NEXT_PUBLIC_ variables are inlined into the browser bundle, so a secret must not use that prefix`)
    }
  }

  let config: AppConfig | undefined
  try {
    config = {
      nodeEnv,
      isProduction,
      logLevel: env.LOG_LEVEL ?? (isProduction ? 'info' : 'debug'),
      corsOrigins: list(env.CORS_ORIGINS),
      security: {
        hsts: isHstsEnabled(env)
      },
      rateLimit: {
        max: int(env.RATE_LIMIT_MAX, 60),
        windowMs: int(env.RATE_LIMIT_WINDOW_MS, 60_000)
      },
      clientIp: {
        header: (env.CLIENT_IP_HEADER === undefined ? 'x-forwarded-for' : env.CLIENT_IP_HEADER).trim().toLowerCase(),
        hops: int(env.CLIENT_IP_HOPS, 1)
      }
    }
  } catch (error) {
    errors.push((error as Error).message)
  }

  if (config && config.corsOrigins.includes('*')) {
    errors.push('CORS_ORIGINS must not contain wildcard "*"')
  }
  if (config && config.rateLimit.max <= 0) {
    errors.push('RATE_LIMIT_MAX must be positive')
  }
  if (config && config.rateLimit.windowMs <= 0) {
    errors.push('RATE_LIMIT_WINDOW_MS must be positive')
  }
  if (config && config.clientIp.header !== '' && config.clientIp.hops < 1) {
    errors.push('CLIENT_IP_HOPS must be a positive integer')
  }

  if (errors.length > 0 || !config) {
    throw new Error(`Invalid configuration:\n  - ${errors.join('\n  - ')}`)
  }

  return config
}

/**
 * Cached config for request handlers. The first request on an instance
 * validates, and a broken environment keeps returning the same problem list.
 * /readyz reports it so an operator can see what is wrong.
 */
let cached: { config: AppConfig } | { error: Error } | null = null

export function getConfig (): AppConfig {
  if (cached === null) {
    try {
      cached = { config: loadConfig() }
    } catch (error) {
      cached = { error: error as Error }
    }
  }
  if ('error' in cached) throw cached.error
  return cached.config
}

/** Returns the configuration problems as a list, or null when valid. */
export function configProblems (): string[] | null {
  try {
    getConfig()
    return null
  } catch (error) {
    return String((error as Error).message)
      .split('\n')
      .map((line) => line.replace(/^\s*-\s*/, '').trim())
      .filter((line) => line.length > 0 && !line.startsWith('Invalid configuration'))
  }
}

/** Test seam: clears the cache so a test can load a different environment. */
export function resetConfigCache (): void {
  cached = null
}
