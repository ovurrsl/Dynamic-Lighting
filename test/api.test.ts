import assert from 'node:assert/strict'
import test from 'node:test'

import { healthz, readyz, version } from '#lib/api/health'
import { notFound } from '#lib/api/notfound'
import { updatesManifest } from '#lib/api/updates'
import { resetConfigCache } from '#lib/config'
import { resetContext } from '#lib/server'

import { getRequest, harness, readBody } from '#test/harness'

const call = <T>(handler: (r: Request, c: T) => Promise<Response>, request: Request, context?: T) =>
  handler(request, context as T)

test('healthz and readyz answer without a database', async () => {
  harness()

  const live = await call(healthz, getRequest('/healthz'))
  assert.equal(live.status, 200)
  assert.deepEqual(await readBody(live), { status: 'ok' })
  assert.match(live.headers.get('cache-control') ?? '', /no-store/)

  const ready = await call(readyz, getRequest('/readyz'))
  assert.equal(ready.status, 200)
  assert.deepEqual(await readBody(ready), { status: 'ok' })
})

test('version reports the app version and nothing else', async () => {
  harness()
  const response = await call(version, getRequest('/v1/version'))
  assert.equal(response.status, 200)
  const body = await readBody(response)
  assert.equal(body.name, 'ambiflux')
  assert.equal(body.version, '0.1.0-test')
  assert.equal('licencePublicKey' in body, false)
})

test('the update manifest is served per channel', async () => {
  harness()
  const stable = await call(updatesManifest, getRequest('/v1/updates/manifest'))
  assert.equal(stable.status, 200)
  const body = await readBody(stable)
  assert.equal(body.channel, 'stable')

  const beta = await call(updatesManifest, getRequest('/v1/updates/manifest?channel=beta'))
  assert.equal(beta.status, 404)
  assert.equal((await readBody(beta)).error, 'channel_not_found')
})

test('an unknown update channel is rejected by the schema', async () => {
  harness()
  const response = await call(updatesManifest, getRequest('/v1/updates/manifest?channel=nightly'))
  assert.equal(response.status, 400)
})

test('the rate limiter protects readyz but never the liveness probe', async () => {
  harness({ RATE_LIMIT_MAX: '1' })
  assert.equal((await call(healthz, getRequest('/healthz'))).status, 200)
  assert.equal((await call(healthz, getRequest('/healthz'))).status, 200)

  assert.equal((await call(readyz, getRequest('/readyz'))).status, 200)
  const limited = await call(readyz, getRequest('/readyz'))
  assert.equal(limited.status, 429)
  const limitedBody = await readBody(limited)
  assert.equal(limitedBody.error, 'rate_limit_exceeded')
  assert.ok(Number(limitedBody.retryAfterSeconds) >= 1)
})

test('readyz and updatesManifest enforce rate limits', async () => {
  harness({ RATE_LIMIT_MAX: '1' })
  assert.equal((await call(updatesManifest, getRequest('/v1/updates/manifest'))).status, 200)
  assert.equal((await call(updatesManifest, getRequest('/v1/updates/manifest'))).status, 429)
})

test('an unknown API path returns JSON, not the SPA fallback', async () => {
  const response = await notFound()
  assert.equal(response.status, 404)
  assert.equal((await readBody(response)).error, 'not_found')
  assert.match(response.headers.get('content-type') ?? '', /json/)
})

test('readyz reports a broken configuration instead of crashing', async () => {
  resetContext()
  resetConfigCache()
  const previous = process.env.RATE_LIMIT_MAX
  process.env.RATE_LIMIT_MAX = '0'
  try {
    const response = await call(readyz, getRequest('/readyz'))
    assert.equal(response.status, 503)
    const body = await readBody(response)
    assert.equal(body.status, 'misconfigured')
    assert.ok(Array.isArray(body.problems))
  } finally {
    if (previous === undefined) delete process.env.RATE_LIMIT_MAX
    else process.env.RATE_LIMIT_MAX = previous
    resetContext()
    resetConfigCache()
  }
})
