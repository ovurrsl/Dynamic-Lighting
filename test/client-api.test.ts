import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ApiError,
  activate,
  isTokenInvalidError,
  machineFingerprint,
  readStoredToken,
  refresh,
  storeToken
} from '#lib/client-api'

function installLocalStorage (backing?: Map<string, string>, fail = false): () => void {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const map = backing ?? new Map<string, string>()
  const mockStorage = {
    getItem (key: string) {
      if (fail) throw new Error('storage blocked')
      return map.get(key) ?? null
    },
    setItem (key: string, value: string) {
      if (fail) throw new Error('storage full')
      map.set(key, value)
    },
    removeItem (key: string) {
      if (fail) throw new Error('storage blocked')
      map.delete(key)
    }
  }
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: mockStorage
  })
  return () => {
    if (previous === undefined) delete (globalThis as { localStorage?: unknown }).localStorage
    else Object.defineProperty(globalThis, 'localStorage', previous)
  }
}

test('ApiError captures status, code, and problems, and isTokenInvalidError only flags 401/403/404', () => {
  const errWithProblems = new ApiError(400, 'validation_failed', ['key invalid'])
  assert.equal(errWithProblems.name, 'ApiError')
  assert.equal(errWithProblems.status, 400)
  assert.equal(errWithProblems.code, 'validation_failed')
  assert.deepEqual(errWithProblems.problems, ['key invalid'])
  assert.equal(errWithProblems.message, 'key invalid')

  const errNoProblems = new ApiError(401, 'token_revoked')
  assert.equal(errNoProblems.message, 'token_revoked')

  for (const status of [401, 403, 404]) {
    assert.equal(isTokenInvalidError(new ApiError(status, 'rejected')), true, `status ${status}`)
  }
  for (const status of [400, 429, 500, 502, 503]) {
    assert.equal(isTokenInvalidError(new ApiError(status, 'transient')), false, `status ${status}`)
  }
  assert.equal(isTokenInvalidError(new Error('network down')), false)
  assert.equal(isTokenInvalidError(new DOMException('timed out', 'TimeoutError')), false)
})

test('activate and refresh send JSON requests with timeout signal and parse ApiError responses', async (t) => {
  const originalFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch })

  const calls: Array<{ url: string, init: RequestInit | undefined }> = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init })
    return new Response(JSON.stringify({
      token: 'tok-123',
      tier: 'pro',
      features: ['capture'],
      issuedAt: '2026-01-01T00:00:00Z',
      expiresAt: '2026-02-01T00:00:00Z',
      graceSeconds: 86400,
      seats: { used: 1, max: 3 }
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch

  const grant = await activate('AF-TEST-1234', 'fp-1', '0.1.0')
  assert.equal(grant.token, 'tok-123')
  assert.equal(calls[0]?.url, '/v1/licence/activate')
  assert.equal(calls[0]?.init?.method, 'POST')
  assert.ok(calls[0]?.init?.signal instanceof AbortSignal)

  globalThis.fetch = (async () => new Response('not json', { status: 503 })) as typeof fetch
  await assert.rejects(
    () => refresh('tok-123'),
    (error: unknown) => error instanceof ApiError && error.status === 503 && error.code === 'unknown_error'
  )

  globalThis.fetch = (async () => new Response(
    JSON.stringify({ error: 'licence_not_found' }),
    { status: 404, headers: { 'content-type': 'application/json' } }
  )) as typeof fetch
  await assert.rejects(
    () => refresh('tok-123'),
    (error: unknown) => isTokenInvalidError(error)
  )
})

test('activate and refresh respect caller AbortSignal cancellation', async (t) => {
  const originalFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch })

  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => new Promise((_resolve, reject) => {
    if (init?.signal?.aborted) {
      reject(init.signal.reason)
      return
    }
    init?.signal?.addEventListener('abort', () => {
      reject(new DOMException('Aborted', 'AbortError'))
    }, { once: true })
  })) as typeof fetch

  const controller = new AbortController()
  const pending = activate('AF-TEST-1234', 'fp-1', '0.1.0', { signal: controller.signal })
  controller.abort()

  await assert.rejects(pending, (error: unknown) => error instanceof Error && error.name === 'AbortError')
})

test('machineFingerprint returns a stable 64-hex SHA-256 digest and degrades when storage throws', async (t) => {
  const map = new Map<string, string>()
  let restore = installLocalStorage(map)
  t.after(() => { restore() })

  const first = await machineFingerprint()
  const second = await machineFingerprint()
  assert.match(first, /^[0-9a-f]{64}$/)
  assert.equal(second, first)
  assert.ok(map.has('ambiflux.install.id'))

  restore()
  restore = installLocalStorage(undefined, true)
  const ephemeral = await machineFingerprint()
  assert.match(ephemeral, /^[0-9a-f]{64}$/)
})

test('token storage helpers persist and ignore hostile storage failures', (t) => {
  const map = new Map<string, string>()
  let restore = installLocalStorage(map)
  t.after(() => { restore() })

  assert.equal(readStoredToken(), null)
  storeToken('abc')
  assert.equal(readStoredToken(), 'abc')
  storeToken(null)
  assert.equal(readStoredToken(), null)

  restore()
  restore = installLocalStorage(undefined, true)
  assert.equal(readStoredToken(), null)
  assert.doesNotThrow(() => storeToken('abc'))
  assert.doesNotThrow(() => storeToken(null))
})
