/**
 * Fixed-window rate limiter, in process memory.
 *
 * One Node process has one map, so `next start` is a process-wide limit. A
 * host that runs several processes multiplies the budget by the process count.
 * The remaining routes have no secret to brute-force; the limit only stops one
 * client from pinning the process. Nothing else in the codebase knows how
 * limiting is implemented.
 */

interface Window {
  count: number
  resetAt: number
}

export const MAX_ENTRIES = 4096
const SWEEP_THRESHOLD = 1024
const SWEEP_INTERVAL_MS = 1000

const windows = new Map<string, Window>()
let lastSweepAt = 0

/** Keeps the map from growing without bound on a long-lived process. */
function sweep (now: number, force = false): void {
  if (!force && (windows.size < SWEEP_THRESHOLD || now - lastSweepAt < SWEEP_INTERVAL_MS)) {
    return
  }
  lastSweepAt = now
  for (const [key, window] of windows) {
    if (window.resetAt <= now) windows.delete(key)
  }
}

function evictIfFull (now: number): void {
  if (windows.size < MAX_ENTRIES) return
  sweep(now, true)
  while (windows.size >= MAX_ENTRIES) {
    const oldestKey = windows.keys().next().value
    if (oldestKey === undefined) break
    windows.delete(oldestKey)
  }
}

export interface RateLimitResult {
  allowed: boolean
  limit: number
  remaining: number
  resetAt: number
  retryAfterSeconds: number
}

export function checkRateLimit (
  key: string,
  { max, windowMs }: { max: number, windowMs: number },
  now: number = Date.now()
): RateLimitResult {
  sweep(now)

  const existing = windows.get(key)
  if (!existing || existing.resetAt <= now) {
    if (existing) windows.delete(key)
    evictIfFull(now)
    const window: Window = { count: 1, resetAt: now + windowMs }
    windows.set(key, window)
    return {
      allowed: true,
      limit: max,
      remaining: max - 1,
      resetAt: window.resetAt,
      retryAfterSeconds: 0
    }
  }

  existing.count += 1
  const allowed = existing.count <= max
  return {
    allowed,
    limit: max,
    remaining: Math.max(0, max - existing.count),
    resetAt: existing.resetAt,
    retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((existing.resetAt - now) / 1000))
  }
}

/** Test seam. */
export function resetRateLimits (): void {
  windows.clear()
  lastSweepAt = 0
}

export function rateLimitHeaders (result: RateLimitResult): Record<string, string> {
  const headers: Record<string, string> = {
    'x-ratelimit-limit': String(result.limit),
    'x-ratelimit-remaining': String(result.remaining),
    'x-ratelimit-reset': String(Math.ceil(result.resetAt / 1000))
  }
  if (!result.allowed) headers['retry-after'] = String(result.retryAfterSeconds)
  return headers
}
