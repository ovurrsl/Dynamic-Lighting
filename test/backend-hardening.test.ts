import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import test from 'node:test'

import { GET as healthzRoute } from '#app/healthz/route'
import { GET as readyzRoute } from '#app/readyz/route'
import { GET as notFoundRoute } from '#app/v1/[...rest]/route'
import { POST as activateRoute } from '#app/v1/licence/activate/route'
import { POST as refreshRoute } from '#app/v1/licence/refresh/route'
import { DELETE as deletePresetRoute, PUT as putPresetRoute } from '#app/v1/presets/[id]/route'
import { GET as listPresetsRoute } from '#app/v1/presets/route'
import { GET as updatesRoute } from '#app/v1/updates/manifest/route'
import { GET as versionRoute } from '#app/v1/version/route'
import type { NextConfig } from 'next'
import { requireLicence } from '#lib/auth'
import { loadConfig, resetConfigCache } from '#lib/config'
import { clientIp } from '#lib/http'
import { loadPrivateKey, loadPublicKey, publicKeyFromPrivate, signToken, verifyToken } from '#lib/licence'
import { MAX_ENTRIES, checkRateLimit, resetRateLimits } from '#lib/ratelimit'
import { putPresetBody } from '#lib/schemas'
import { getContext, resetContext } from '#lib/server'
import { createSupabaseStorage } from '#lib/storage/supabase'
import { SIGNING, bodyRequest, deleteRequest, getRequest, harness, readBody } from '#test/harness'

test('clientIp ignores spoofed x-forwarded-for and prefers trusted proxy headers', () => {
  const spoofedOnly = new Request('http://localhost/x', {
    headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' }
  })
  assert.equal(clientIp(spoofedOnly), 'unknown')

  const vercel = new Request('http://localhost/x', {
    headers: {
      'x-forwarded-for': '1.2.3.4',
      'x-real-ip': '198.51.100.2',
      'x-vercel-forwarded-for': '203.0.113.9'
    }
  })
  assert.equal(clientIp(vercel), '203.0.113.9')

  const realIp = new Request('http://localhost/x', {
    headers: {
      'x-forwarded-for': '1.2.3.4',
      'x-real-ip': '198.51.100.2'
    }
  })
  assert.equal(clientIp(realIp), '198.51.100.2')

  const blankRealIp = new Request('http://localhost/x', {
    headers: { 'x-real-ip': '   ' }
  })
  assert.equal(clientIp(blankRealIp), 'unknown')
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

  // Trigger FIFO eviction of the oldest entry (`fifo-0`) while `fifo-1` stays active.
  assert.equal(checkRateLimit('fifo-overflow', opts, t0 + 10).remaining, 1)
  assert.equal(checkRateLimit('fifo-1', opts, t0 + 11).remaining, 0)
  assert.equal(checkRateLimit('fifo-0', opts, t0 + 12).remaining, 1, 'oldest key should have been evicted')
  resetRateLimits()
})

test('requireLicence parses Bearer headers case-insensitively and enforces length bounds', () => {
  harness()
  const token = signToken(loadPrivateKey(SIGNING.privateKey), {
    licenceKey: 'AF-OK-0001',
    fingerprint: 'fingerprint-bearer000001',
    tier: 'pro',
    features: ['hdr'],
    ttlSeconds: 3600,
    graceSeconds: 3600
  }).token

  const lower = requireLicence(getRequest('/v1/presets', { authorization: `bearer   ${token}  ` }))
  assert.equal(lower.ok, true)

  const trailing = requireLicence(getRequest('/v1/presets', { authorization: `Bearer ${token} extra` }))
  assert.equal(trailing.ok, false)
  assert.equal(trailing.response.status, 401)

  const basic = requireLicence(getRequest('/v1/presets', { authorization: `Basic ${token}` }))
  assert.equal(basic.ok, false)
  assert.equal(basic.response.status, 401)

  const tooShort = requireLicence(getRequest('/v1/presets', { authorization: 'Bearer short-token' }))
  assert.equal(tooShort.ok, false)
  assert.equal(tooShort.response.status, 401)

  const tooLong = requireLicence(getRequest('/v1/presets', { authorization: `Bearer ${'a'.repeat(4097)}` }))
  assert.equal(tooLong.ok, false)
  assert.equal(tooLong.response.status, 401)
})

test('putPresetBody rejects serialized payloads exceeding 64 KB', () => {
  const result = putPresetBody.safeParse({
    name: 'Oversized',
    payload: { schemaVersion: 1, data: 'x'.repeat(66_000) }
  })
  assert.equal(result.success, false)
})

test('loadConfig validates URLs, Supabase keys, integers, secrets, and production guards', () => {
  const b64 = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString('base64url')
  const anonJwt = `${b64({ alg: 'HS256' })}.${b64({ role: 'anon' })}.sig`
  const serviceJwt = `${b64({ alg: 'HS256' })}.${b64({ role: 'service_role' })}.sig`

  assert.throws(
    () => loadConfig({ NODE_ENV: 'test', NEXT_PUBLIC_LICENCE_SIGNING_KEY: 'secret' }),
    /NEXT_PUBLIC_/
  )
  assert.throws(
    () => loadConfig({ NODE_ENV: 'production', STORAGE: 'memory', LICENCE_SIGNING_KEY: SIGNING.privateKey }),
    /STORAGE=memory/
  )
  assert.throws(
    () =>
      loadConfig({
        NODE_ENV: 'production',
        STORAGE: 'supabase',
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: serviceJwt
      }),
    /LICENCE_SIGNING_KEY is required/
  )
  assert.throws(
    () =>
      loadConfig({
        NODE_ENV: 'test',
        STORAGE: 'supabase',
        SUPABASE_URL: 'not-a-url',
        SUPABASE_SERVICE_ROLE_KEY: serviceJwt
      }),
    /SUPABASE_URL is not a valid URL/
  )
  assert.throws(
    () =>
      loadConfig({
        NODE_ENV: 'production',
        LICENCE_SIGNING_KEY: SIGNING.privateKey,
        STORAGE: 'supabase',
        SUPABASE_URL: 'http://localhost:54321',
        SUPABASE_SERVICE_ROLE_KEY: serviceJwt
      }),
    /must use https in production/
  )
  assert.throws(
    () =>
      loadConfig({
        NODE_ENV: 'test',
        STORAGE: 'supabase',
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'sb_publishable_12345'
      }),
    /publishable/
  )
  assert.throws(
    () =>
      loadConfig({
        NODE_ENV: 'test',
        STORAGE: 'supabase',
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: anonJwt
      }),
    /JWT role "anon"/
  )
  assert.throws(() => loadConfig({ LICENCE_TTL_DAYS: '1.5' }), /expected an integer/)
  assert.throws(() => loadConfig({ LICENCE_TTL_DAYS: '   ' }), /expected an integer/)
  assert.throws(() => loadConfig({ RATE_LIMIT_MAX: '0' }), /RATE_LIMIT_MAX must be positive/)
  assert.throws(() => loadConfig({ RATE_LIMIT_WINDOW_MS: '-10' }), /RATE_LIMIT_WINDOW_MS must be positive/)

  const validJwtConfig = loadConfig({
    NODE_ENV: 'production',
    LICENCE_SIGNING_KEY: SIGNING.privateKey,
    STORAGE: 'supabase',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: serviceJwt
  })
  assert.equal(validJwtConfig.storage.driver, 'supabase')

  const validSecretKeyConfig = loadConfig({
    NODE_ENV: 'production',
    LICENCE_SIGNING_KEY: SIGNING.privateKey,
    STORAGE: 'supabase',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_abcdef'
  })
  assert.equal(validSecretKeyConfig.storage.driver, 'supabase')
})

test('server context generates ephemeral keys in dev and rejects non-ed25519 keys', () => {
  const env = process.env as Record<string, string | undefined>
  const prevEnv = {
    NODE_ENV: env.NODE_ENV,
    LICENCE_SIGNING_KEY: env.LICENCE_SIGNING_KEY,
    STORAGE: env.STORAGE
  }
  const origWarn = console.warn
  console.warn = () => {}

  try {
    resetConfigCache()
    resetContext()
    env.NODE_ENV = 'development'
    delete env.LICENCE_SIGNING_KEY
    env.STORAGE = 'memory'

    const devCtx = getContext()
    assert.equal(devCtx.licenceKeys.ephemeral, true)
    assert.equal(devCtx.licenceKeys.privateKey.asymmetricKeyType, 'ed25519')

    const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
    const rsaDer = rsa.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')
    resetConfigCache()
    resetContext()
    env.LICENCE_SIGNING_KEY = rsaDer
    assert.throws(() => getContext(), /ed25519/i)
  } finally {
    console.warn = origWarn
    resetConfigCache()
    resetContext()
    if (prevEnv.NODE_ENV === undefined) delete env.NODE_ENV
    else env.NODE_ENV = prevEnv.NODE_ENV
    if (prevEnv.LICENCE_SIGNING_KEY === undefined) delete env.LICENCE_SIGNING_KEY
    else env.LICENCE_SIGNING_KEY = prevEnv.LICENCE_SIGNING_KEY
    if (prevEnv.STORAGE === undefined) delete env.STORAGE
    else env.STORAGE = prevEnv.STORAGE
  }
})

test('supabase storage attaches timeout signal, optimizes ping, and maps responses', async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string, method: string, hasSignal: boolean, body: string | null }> = []
  let responder: (url: string, init?: RequestInit) => Response = () =>
    new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } })

  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    calls.push({
      url,
      method: init?.method ?? 'GET',
      hasSignal: init?.signal !== undefined,
      body: typeof init?.body === 'string' ? init.body : null
    })
    return responder(url, init)
  }) as typeof fetch

  try {
    const storage = createSupabaseStorage({
      url: 'https://example.supabase.co',
      serviceRoleKey: 'sb_secret_test'
    })

    // ping() must select licence_key with limit=1 and no count=exact
    await storage.ping()
    assert.equal(calls[0]?.hasSignal, true)
    assert.match(calls[0]?.url ?? '', /select=licence_key/)
    assert.match(calls[0]?.url ?? '', /limit=1/)
    assert.doesNotMatch(calls[0]?.url ?? '', /count=exact/)

    // getLicence() normalizes null features and returns null for missing rows
    responder = () =>
      new Response(
        JSON.stringify({
          licence_key: 'AF-SUPA-0001',
          tier: 'pro',
          max_seats: 3,
          status: 'active',
          features: null
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    const licence = await storage.getLicence('AF-SUPA-0001')
    assert.deepEqual(licence, {
      key: 'AF-SUPA-0001',
      tier: 'pro',
      maxSeats: 3,
      status: 'active',
      features: []
    })

    responder = () => new Response('null', { status: 200, headers: { 'content-type': 'application/json' } })
    assert.equal(await storage.getLicence('AF-MISSING'), null)

    // claimActivation() calls rpc/claim_activation and maps row
    responder = () =>
      new Response(
        JSON.stringify([{ outcome: 'limit_reached', licence_status: 'active', max_seats: 2, seat_count: 2 }]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    const claim = await storage.claimActivation({
      licenceKey: 'AF-SUPA-0001',
      fingerprint: 'fp-1234567890123456',
      appVersion: '0.1.0'
    })
    assert.deepEqual(claim, {
      outcome: 'limit_reached',
      licenceStatus: 'active',
      maxSeats: 2,
      seatCount: 2
    })

    // listActivations(), deleteActivation(), listPresets(), putPreset(), deletePreset()
    responder = () =>
      new Response(
        JSON.stringify([
          {
            licence_key: 'AF-SUPA-0001',
            fingerprint: 'fp-1',
            app_version: '0.1.0',
            first_seen: '2026-01-01T00:00:00Z',
            last_seen: '2026-01-01T00:00:00Z'
          }
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    assert.equal((await storage.listActivations('AF-SUPA-0001')).length, 1)

    responder = () =>
      new Response(JSON.stringify([{ fingerprint: 'fp-1' }]), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    assert.equal(await storage.deleteActivation({ licenceKey: 'AF-SUPA-0001', fingerprint: 'fp-1' }), true)

    responder = () =>
      new Response(
        JSON.stringify([
          {
            licence_key: 'AF-SUPA-0001',
            preset_id: 'desk',
            name: 'Desk',
            payload: null,
            updated_at: '2026-01-01T00:00:00Z'
          }
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    const listedPresets = await storage.listPresets('AF-SUPA-0001')
    assert.deepEqual(listedPresets[0]?.payload, {})

    responder = () =>
      new Response(
        JSON.stringify({
          licence_key: 'AF-SUPA-0001',
          preset_id: 'desk',
          name: 'Desk',
          payload: { schemaVersion: 1 },
          updated_at: '2026-01-01T00:00:00Z'
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    const put = await storage.putPreset({
      licenceKey: 'AF-SUPA-0001',
      id: 'desk',
      name: 'Desk',
      payload: { schemaVersion: 1 }
    })
    assert.equal(put.id, 'desk')

    responder = () =>
      new Response(JSON.stringify([{ preset_id: 'desk' }]), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    assert.equal(await storage.deletePreset({ licenceKey: 'AF-SUPA-0001', id: 'desk' }), true)

    // PostgREST error propagation
    responder = () =>
      new Response(JSON.stringify({ message: 'permission denied' }), {
        status: 403,
        headers: { 'content-type': 'application/json' }
      })
    await assert.rejects(() => storage.getLicence('AF-SUPA-0001'), /getLicence failed/)
    await storage.close()
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('scripts/keygen.mjs generates Ed25519 keys compatible with lib/licence.ts', () => {
  const stdout = execFileSync(process.execPath, ['scripts/keygen.mjs'], { encoding: 'utf8' })
  const privMatch = /^LICENCE_SIGNING_KEY=(\S+)$/m.exec(stdout)
  assert.ok(privMatch?.[1], 'keygen must output LICENCE_SIGNING_KEY')

  const lines = stdout.trim().split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const pubBase64 = lines[lines.length - 1]!

  const privateKey = loadPrivateKey(privMatch[1])
  const publicKey = loadPublicKey(pubBase64)
  assert.equal(privateKey.asymmetricKeyType, 'ed25519')
  assert.equal(
    publicKeyFromPrivate(privateKey).export({ type: 'spki', format: 'der' }).toString('base64'),
    pubBase64
  )

  const { token } = signToken(privateKey, {
    licenceKey: 'AF-KEYGEN-1',
    fingerprint: 'fingerprint-keygen000001',
    tier: 'pro',
    features: ['hdr'],
    ttlSeconds: 3600,
    graceSeconds: 3600
  })
  assert.equal(verifyToken(publicKey, token).ok, true)
})

test('next.config.ts sets poweredByHeader:false, security headers, and no-store on presets', async () => {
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

  for (const path of ['/v1/licence/:path*', '/v1/presets/:path*', '/healthz', '/readyz']) {
    const matchedRule: (typeof headerRules)[number] | undefined = headerRules.find((entry) => entry.source === path)
    assert.ok(matchedRule, `expected cache-control rule for ${path}`)
    assert.deepEqual(matchedRule.headers, [{ key: 'cache-control', value: 'no-store, max-age=0' }])
  }
})

test('app route adapters delegate to backend handlers cleanly', async () => {
  harness()

  assert.equal((await (healthzRoute as (r: Request, c: unknown) => Promise<Response>)(getRequest('/healthz'), undefined)).status, 200)
  assert.equal((await readyzRoute(getRequest('/readyz'), undefined as never)).status, 200)
  assert.equal((await (versionRoute as (r: Request, c: unknown) => Promise<Response>)(getRequest('/v1/version'), undefined)).status, 200)
  assert.equal((await updatesRoute(getRequest('/v1/updates/manifest'), undefined as never)).status, 200)
  assert.equal((await (notFoundRoute as (r: Request, c: unknown) => Promise<Response>)(getRequest('/v1/missing'), undefined)).status, 404)

  const activated = await activateRoute(
    bodyRequest('POST', '/v1/licence/activate', {
      licenceKey: 'AF-OK-0001',
      fingerprint: 'fingerprint-route-000001',
      appVersion: '0.1.0'
    }),
    undefined as never
  )
  assert.equal(activated.status, 200)
  const token = (await readBody(activated)).token

  const refreshed = await refreshRoute(
    bodyRequest('POST', '/v1/licence/refresh', { token }),
    undefined as never
  )
  assert.equal(refreshed.status, 200)

  const ctx = { params: Promise.resolve({ id: 'route-preset' }) }
  const putRes = await putPresetRoute(
    bodyRequest('PUT', '/v1/presets/route-preset', { name: 'Route', payload: { schemaVersion: 1 } }, { authorization: `Bearer ${token}` }),
    ctx
  )
  assert.equal(putRes.status, 200)

  const listRes = await listPresetsRoute(
    getRequest('/v1/presets', { authorization: `Bearer ${token}` }),
    undefined as never
  )
  assert.equal(listRes.status, 200)
  assert.equal((await readBody(listRes)).presets.length, 1)

  const delRes = await deletePresetRoute(
    deleteRequest('/v1/presets/route-preset', { authorization: `Bearer ${token}` }),
    ctx
  )
  assert.equal(delRes.status, 204)
})
