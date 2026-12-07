import assert from 'node:assert/strict'
import test from 'node:test'

import { GET as healthzRoute, OPTIONS as healthzOptions } from '#app/healthz/route'
import { GET as readyzRoute } from '#app/readyz/route'
import { GET as notFoundRoute, OPTIONS as notFoundOptions } from '#app/v1/[...rest]/route'
import { GET as updatesRoute } from '#app/v1/updates/manifest/route'
import { GET as versionRoute } from '#app/v1/version/route'
import type { NextConfig } from 'next'
import { loadConfig, resetConfigCache } from '#lib/config'
import { applyCorsHeaders, clientIp, corsPreflight, json } from '#lib/http'
import { MAX_ENTRIES, checkRateLimit, resetRateLimits } from '#lib/ratelimit'
import { resetContext } from '#lib/server'
import { getRequest, harness } from '#test/harness'

test('clientIp takes the trusted hop from the configured header and ignores other headers', () => {
  const forwarded = { header: 'x-forwarded-for', hops: 1 }
  const spoofed = new Request('http://localhost/x', {
    headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.9' }
  })
  assert.equal(clientIp(spoofed, forwarded), '203.0.113.9')

  const twoHops = new Request('http://localhost/x', {
    headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.9, 198.51.100.2' }
  })
  assert.equal(clientIp(twoHops, { header: 'x-forwarded-for', hops: 2 }), '203.0.113.9')
  assert.equal(clientIp(twoHops, { header: 'x-forwarded-for', hops: 1 }), '198.51.100.2')
  assert.equal(clientIp(twoHops, { header: 'x-forwarded-for', hops: 4 }), 'unknown')

  const otherNames = new Request('http://localhost/x', {
    headers: {
      'x-forwarded-for': '1.2.3.4',
      'x-real-ip': '198.51.100.2',
      'x-vercel-forwarded-for': '203.0.113.9'
    }
  })
  assert.equal(clientIp(otherNames, forwarded), '1.2.3.4')
  assert.equal(clientIp(otherNames, { header: 'x-real-ip', hops: 1 }), '198.51.100.2')
  assert.equal(clientIp(otherNames, { header: '', hops: 1 }), 'unknown')
  assert.equal(clientIp(otherNames, { header: 'cf-connecting-ip', hops: 1 }), 'unknown')
})

test('ratelimit enforces window expiry and hard MAX_ENTRIES FIFO eviction', () => {
  resetRateLimits()
  const opts = { max: 2, windowMs: 10_000 }
  const t0 = 1_000_000

  assert.equal(checkRateLimit('k-win', opts, t0).remaining, 1)
  assert.equal(checkRateLimit('k-win', opts, t0 + 1).remaining, 0)
  assert.equal(checkRateLimit('k-win', opts, t0 + 2).allowed, false)
  assert.equal(checkRateLimit('k-win', opts, t0 + 10_000).allowed, true)

  resetRateLimits()
  for (let i = 0; i < MAX_ENTRIES; i += 1) {
    const res = checkRateLimit(`fifo-${i}`, opts, t0)
    assert.equal(res.allowed, true)
  }

  assert.equal(checkRateLimit('fifo-overflow', opts, t0 + 10).remaining, 1)
  assert.equal(checkRateLimit('fifo-1', opts, t0 + 11).remaining, 0)
  assert.equal(checkRateLimit('fifo-0', opts, t0 + 12).remaining, 1, 'oldest key should have been evicted')
  resetRateLimits()
})

test('loadConfig rejects public secret names and non-positive rate limits', () => {
  assert.throws(
    () => loadConfig({ NEXT_PUBLIC_SIGNING_KEY: 'nope' }),
    /NEXT_PUBLIC_SIGNING_KEY is public/
  )
  assert.throws(
    () => loadConfig({ RATE_LIMIT_MAX: 'no' }),
    /expected an integer/
  )
  assert.throws(
    () => loadConfig({ RATE_LIMIT_MAX: '0' }),
    /RATE_LIMIT_MAX must be positive/
  )
  assert.throws(
    () => loadConfig({ RATE_LIMIT_WINDOW_MS: '-5' }),
    /RATE_LIMIT_WINDOW_MS must be positive/
  )

  const config = loadConfig({
    NODE_ENV: 'production',
    CORS_ORIGINS: ' https://example.com , ,https://other.example ',
    RATE_LIMIT_MAX: '10',
    RATE_LIMIT_WINDOW_MS: '1000',
    LOG_LEVEL: 'warn'
  })
  assert.equal(config.isProduction, true)
  assert.deepEqual(config.corsOrigins, ['https://example.com', 'https://other.example'])
  assert.equal(config.rateLimit.max, 10)
  assert.equal(config.rateLimit.windowMs, 1000)
  assert.equal(config.logLevel, 'warn')
  assert.deepEqual(config.clientIp, { header: 'x-forwarded-for', hops: 1 })
  assert.equal('licence' in config, false)
  assert.equal('storage' in config, false)

  const custom = loadConfig({ CLIENT_IP_HEADER: 'X-Real-IP', CLIENT_IP_HOPS: '2' })
  assert.deepEqual(custom.clientIp, { header: 'x-real-ip', hops: 2 })
  assert.throws(() => loadConfig({ CLIENT_IP_HOPS: '0' }), /CLIENT_IP_HOPS must be a positive integer/)
  const disabled = loadConfig({ CLIENT_IP_HEADER: '' })
  assert.equal(disabled.clientIp.header, '')
})

test('next.config.ts sets poweredByHeader false, security headers, and no-store on health probes', async () => {
  const configMod = (await import(new URL('../next.config.ts', import.meta.url).href)) as {
    default: NextConfig
  }
  const nextConfig = configMod.default
  assert.equal(nextConfig.poweredByHeader, false)
  const headerRules = (await nextConfig.headers?.()) ?? []
  assert.ok(Array.isArray(headerRules))

  const rootRule = headerRules.find((rule) => rule.source === '/:path*')
  assert.ok(rootRule)
  assert.deepEqual(rootRule.headers, [
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }
  ])

  for (const path of ['/healthz', '/readyz']) {
    const matchedRule = headerRules.find((entry) => entry.source === path)
    assert.ok(matchedRule, `expected cache-control rule for ${path}`)
    assert.deepEqual(matchedRule.headers, [{ key: 'cache-control', value: 'no-store, max-age=0' }])
  }

  assert.equal(headerRules.some((entry) => entry.source.includes('licence')), false)
  assert.equal(headerRules.some((entry) => entry.source.includes('presets')), false)
})

test('app route adapters delegate to the remaining handlers', async () => {
  harness()
  resetConfigCache()
  resetContext()
  harness()

  assert.equal((await healthzRoute(getRequest('/healthz'), undefined as never)).status, 200)
  assert.equal((await readyzRoute(getRequest('/readyz'), undefined as never)).status, 200)
  assert.equal((await versionRoute(getRequest('/v1/version'), undefined as never)).status, 200)
  assert.equal((await updatesRoute(getRequest('/v1/updates/manifest'), undefined as never)).status, 200)
  assert.equal((await notFoundRoute()).status, 404)
})

test('CORS_ORIGINS rejects wildcard "*" and enforces exact allowlist on API responses and OPTIONS preflight', async () => {
  assert.throws(
    () => loadConfig({ CORS_ORIGINS: 'https://panel.example, *' }),
    /CORS_ORIGINS must not contain wildcard/
  )

  const allowedReq = new Request('http://localhost/healthz', {
    headers: { origin: 'https://panel.example' }
  })
  const disallowedReq = new Request('http://localhost/healthz', {
    headers: { origin: 'https://evil.example' }
  })
  const wildcardReq = new Request('http://localhost/healthz', {
    headers: { origin: '*' }
  })

  // Empty allowlist stays strictly same-origin.
  harness({ CORS_ORIGINS: '' })
  const emptyRes = await healthzRoute(allowedReq, undefined as never)
  assert.equal(emptyRes.headers.get('access-control-allow-origin'), null)
  const emptyPreflight = healthzOptions(allowedReq)
  assert.equal(emptyPreflight.status, 204)
  assert.equal(emptyPreflight.headers.get('access-control-allow-origin'), null)
  assert.equal(emptyPreflight.headers.get('vary'), 'Origin')

  // Configured allowlist emits exact origin + Vary: Origin and blocks other origins.
  harness({ CORS_ORIGINS: 'https://panel.example, https://other.example' })
  const okRes = await versionRoute(allowedReq, undefined as never)
  assert.equal(okRes.headers.get('access-control-allow-origin'), 'https://panel.example')
  assert.match(okRes.headers.get('vary') ?? '', /\bOrigin\b/)

  const blockedRes = await versionRoute(disallowedReq, undefined as never)
  assert.equal(blockedRes.headers.get('access-control-allow-origin'), null)
  assert.match(blockedRes.headers.get('vary') ?? '', /\bOrigin\b/)

  const okPreflight = notFoundOptions(allowedReq)
  assert.equal(okPreflight.status, 204)
  assert.equal(okPreflight.headers.get('access-control-allow-origin'), 'https://panel.example')
  assert.match(okPreflight.headers.get('access-control-allow-methods') ?? '', /OPTIONS/)
  assert.equal(okPreflight.headers.get('vary'), 'Origin')

  const blockedPreflight = corsPreflight(disallowedReq)
  assert.equal(blockedPreflight.status, 204)
  assert.equal(blockedPreflight.headers.get('access-control-allow-origin'), null)

  // Even direct helper calls never emit wildcard '*'.
  const wildRes = applyCorsHeaders(wildcardReq, json({ ok: true }), ['*'])
  assert.equal(wildRes.headers.get('access-control-allow-origin'), null)
})
