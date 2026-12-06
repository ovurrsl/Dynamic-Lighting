import assert from 'node:assert/strict'
import test from 'node:test'

import { healthz, readyz, version } from '#lib/api/health'
import { activate as activateHandler, refresh as refreshHandler } from '#lib/api/licence'
import { notFound } from '#lib/api/notfound'
import { deletePreset, listPresets, putPreset } from '#lib/api/presets'
import { updatesManifest } from '#lib/api/updates'
import { generateKeyPair, loadPrivateKey, signToken } from '#lib/licence'

import {
  SIGNING,
  bearer,
  bodyRequest,
  deleteRequest,
  getRequest,
  harness,
  readBody
} from '#test/harness'

async function activate (
  licenceKey: string,
  fingerprint: string,
  appVersion = '0.1.0'
): Promise<Response> {
  return activateHandler(
    bodyRequest('POST', '/v1/licence/activate', { licenceKey, fingerprint, appVersion }),
    undefined as never
  )
}

const call = <T>(handler: (r: Request, c: T) => Promise<Response>, request: Request, context?: T) =>
  handler(request, context as T)

test('healthz answers without touching storage', async () => {
  const { context } = harness()

  // A storage that throws proves the liveness probe really is independent of it;
  // this is what makes it safe as a wake-up ping on a host that sleeps the app.
  context.storage.ping = async () => { throw new Error('database is down') }

  const live = await call(healthz, getRequest('/healthz'))
  assert.equal(live.status, 200)
  assert.deepEqual(await readBody(live), { status: 'ok' })

  const ready = await call(readyz, getRequest('/readyz'))
  assert.equal(ready.status, 503)
  assert.equal((await readBody(ready)).status, 'degraded')
})

test('healthz and every licence response forbid caching', async () => {
  harness()
  // A cached token would be handed to the wrong machine, and a cached /healthz
  // would report a dead instance as alive. Both hosts put a CDN in front.
  for (const response of [await call(healthz, getRequest('/healthz')), await activate('AF-OK-0001', 'fingerprint-cache-000000')]) {
    assert.match(response.headers.get('cache-control') ?? '', /no-store/)
  }
})

test('version publishes the licence public key so clients can verify offline', async () => {
  harness()

  const response = await call(version, getRequest('/v1/version'))
  assert.equal(response.status, 200)
  const body = await readBody(response)
  assert.equal(body.licencePublicKey, SIGNING.publicKey)
  assert.equal(body.licence.ttlSeconds, 30 * 86400)
  assert.equal(body.licence.graceSeconds, 14 * 86400)
})

test('activation issues a verifiable token carrying the licence features', async () => {
  harness()

  const response = await activate('AF-OK-0001', 'fingerprint-aaaaaaaaaaaa')
  assert.equal(response.status, 200)

  const body = await readBody(response)
  assert.deepEqual(body.features, ['ambilight', 'hdr'])
  assert.equal(body.tier, 'pro')
  assert.deepEqual(body.seats, { used: 1, max: 2 })
  assert.match(body.token, /^af1\.[\w-]+\.[\w-]+$/)
  assert.equal(typeof body.expiresAt, 'string')
})

test('unknown and revoked licences are distinguishable', async () => {
  harness()

  const missing = await activate('AF-NOPE-0001', 'fingerprint-bbbbbbbbbbbb')
  assert.equal(missing.status, 404)
  assert.equal((await readBody(missing)).error, 'licence_not_found')

  const revoked = await activate('AF-REVOKED-1', 'fingerprint-bbbbbbbbbbbb')
  assert.equal(revoked.status, 403)
  const body = await readBody(revoked)
  assert.equal(body.error, 'licence_inactive')
  assert.equal(body.status, 'revoked')
})

test('re-activating the same machine does not consume a second seat', async () => {
  harness()

  const first = await activate('AF-OK-0001', 'fingerprint-cccccccccccc')
  const second = await activate('AF-OK-0001', 'fingerprint-cccccccccccc')

  assert.equal((await readBody(first)).seats.used, 1)
  assert.equal(second.status, 200)
  assert.equal((await readBody(second)).seats.used, 1, 'the same fingerprint is one seat')
})

test('the seat limit is enforced and the rejected activation is rolled back', async () => {
  const { storage } = harness()

  await activate('AF-OK-0001', 'fingerprint-dddddddddddd')
  await activate('AF-OK-0001', 'fingerprint-eeeeeeeeeeee')

  const third = await activate('AF-OK-0001', 'fingerprint-ffffffffffff')
  assert.equal(third.status, 403)
  assert.equal((await readBody(third)).error, 'seat_limit_reached')

  // The rejected machine must not be left occupying a seat, or the limit would
  // ratchet down every time someone tried to over-activate.
  const activations = await storage.listActivations('AF-OK-0001')
  assert.equal(activations.length, 2)
  assert.ok(!activations.some((row) => row.fingerprint === 'fingerprint-ffffffffffff'))
})

test('refresh accepts an expired token, because expiry is a prompt not a punishment', async () => {
  const { context } = harness()

  const privateKey = loadPrivateKey(SIGNING.privateKey)
  const longExpired = signToken(
    privateKey,
    {
      licenceKey: 'AF-OK-0001',
      fingerprint: 'fingerprint-gggggggggggg',
      tier: 'pro',
      features: ['hdr'],
      ttlSeconds: context.config.licence.ttlSeconds,
      graceSeconds: context.config.licence.graceSeconds
    },
    // Issued two years ago: well past expiry and past the grace window too.
    Math.floor(Date.now() / 1000) - 730 * 86400
  )

  const response = await call(refreshHandler, bodyRequest('POST', '/v1/licence/refresh', { token: longExpired.token }))
  assert.equal(response.status, 200, 'an authentic token for a live licence must refresh')

  const body = await readBody(response)
  assert.notEqual(body.token, longExpired.token)
  assert.ok(new Date(body.expiresAt).getTime() > Date.now())
})

test('refresh is where revocation bites', async () => {
  const { storage } = harness()

  const activated = await activate('AF-OK-0001', 'fingerprint-hhhhhhhhhhhh')
  const token = (await readBody(activated)).token

  storage.upsertLicence({ key: 'AF-OK-0001', status: 'revoked', maxSeats: 2, features: [] })

  const response = await call(refreshHandler, bodyRequest('POST', '/v1/licence/refresh', { token }))
  assert.equal(response.status, 403)
  assert.equal((await readBody(response)).error, 'licence_inactive')
})

test('refresh rejects a token signed by someone else', async () => {
  const { context } = harness()

  const attacker = loadPrivateKey(generateKeyPair().privateKey)
  const forged = signToken(attacker, {
    licenceKey: 'AF-OK-0001',
    fingerprint: 'fingerprint-iiiiiiiiiiii',
    tier: 'pro',
    features: ['hdr'],
    ttlSeconds: context.config.licence.ttlSeconds,
    graceSeconds: context.config.licence.graceSeconds
  })

  const response = await call(refreshHandler, bodyRequest('POST', '/v1/licence/refresh', { token: forged.token }))
  assert.equal(response.status, 401)
  assert.equal((await readBody(response)).error, 'signature_invalid')
})

test('presets require a bearer token and round-trip', async () => {
  harness()

  const anonymous = await call(listPresets, getRequest('/v1/presets'))
  assert.equal(anonymous.status, 401)
  assert.equal((await readBody(anonymous)).error, 'authorization_required')

  const token = (await readBody(await activate('AF-OK-0001', 'fingerprint-jjjjjjjjjjjj'))).token
  const auth = bearer(token)

  const empty = await call(listPresets, getRequest('/v1/presets', auth))
  assert.deepEqual(await readBody(empty), { presets: [] })

  const payload = { schemaVersion: 1, leds: 108, smoothing: { attackMs: 15, releaseMs: 90 } }
  const saved = await putPreset(
    bodyRequest('PUT', '/v1/presets/desk-27', { name: 'Desk 27 inch', payload }, auth),
    'desk-27'
  )
  assert.equal(saved.status, 200)
  assert.equal((await readBody(saved)).id, 'desk-27')

  const listed = await call(listPresets, getRequest('/v1/presets', auth))
  const listedBody = await readBody(listed)
  assert.equal(listedBody.presets.length, 1)
  assert.deepEqual(listedBody.presets[0].payload, payload)

  const deleted = await deletePreset(deleteRequest('/v1/presets/desk-27', auth), 'desk-27')
  assert.equal(deleted.status, 204)

  const gone = await deletePreset(deleteRequest('/v1/presets/desk-27', auth), 'desk-27')
  assert.equal(gone.status, 404)
})

test('one licence cannot read or delete another licence presets', async () => {
  harness()

  const mine = (await readBody(await activate('AF-OK-0001', 'fingerprint-kkkkkkkkkkkk'))).token
  const theirs = (await readBody(await activate('AF-OTHER-001', 'fingerprint-llllllllllll'))).token

  await putPreset(
    bodyRequest('PUT', '/v1/presets/secret', { name: 'Mine', payload: { schemaVersion: 1 } }, bearer(mine)),
    'secret'
  )

  const leaked = await call(listPresets, getRequest('/v1/presets', bearer(theirs)))
  assert.deepEqual(await readBody(leaked), { presets: [] }, 'presets must be scoped to the licence')

  const crossDelete = await deletePreset(deleteRequest('/v1/presets/secret', bearer(theirs)), 'secret')
  assert.equal(crossDelete.status, 404)

  const stillThere = await call(listPresets, getRequest('/v1/presets', bearer(mine)))
  assert.equal((await readBody(stillThere)).presets.length, 1)
})

test('input validation rejects malformed activation bodies', async () => {
  harness()

  const cases: Array<Record<string, unknown>> = [
    { licenceKey: 'short', fingerprint: 'fingerprint-mmmmmmmmmmmm' },
    { licenceKey: 'AF-OK-0001', fingerprint: 'tooshort' },
    { licenceKey: 'AF-OK-0001' },
    // The extra field matters: Fastify defaulted AJV to removeAdditional:true,
    // which silently stripped it and made additionalProperties:false a no-op.
    // Zod's .strict() has no such default to undo.
    { licenceKey: 'AF-OK-0001', fingerprint: 'fingerprint-nnnnnnnnnnnn', extra: 'nope' }
  ]

  for (const payload of cases) {
    const response = await call(activateHandler, bodyRequest('POST', '/v1/licence/activate', payload))
    assert.equal(response.status, 400, `expected rejection for ${JSON.stringify(payload)}`)
    const body = await readBody(response)
    assert.equal(body.error, 'validation_failed')
    // The client reads `problems`; the Fastify version sent `message`, so the
    // detail never actually reached the user.
    assert.ok(Array.isArray(body.problems) && body.problems.length > 0, 'problems must explain what was wrong')
  }
})

test('the update manifest is served per channel', async () => {
  harness()

  const stable = await call(updatesManifest, getRequest('/v1/updates/manifest'))
  assert.equal(stable.status, 200)
  const stableBody = await readBody(stable)
  assert.equal(stableBody.channel, 'stable')
  assert.ok(stableBody.firmware, 'the manifest must describe a firmware build')

  const missing = await call(updatesManifest, getRequest('/v1/updates/manifest?channel=beta'))
  assert.equal(missing.status, 404)
  assert.equal((await readBody(missing)).error, 'channel_not_found')
})

test('an unknown update channel is rejected by the schema', async () => {
  harness()

  const response = await call(updatesManifest, getRequest('/v1/updates/manifest?channel=nonsense'))
  assert.equal(response.status, 400)
})

test('the rate limiter protects activation but never the liveness probe', async () => {
  harness({ RATE_LIMIT_MAX: '3' })

  const statuses: number[] = []
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await activate('AF-NOPE-0001', 'fingerprint-oooooooooooo')
    statuses.push(response.status)
  }
  assert.ok(statuses.includes(429), `expected a 429 among ${statuses.join(',')}`)

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await call(healthz, getRequest('/healthz'))
    assert.equal(response.status, 200, 'the wake-up ping must never be throttled')
  }
})

test('a throttled response tells the client when to come back', async () => {
  harness({ RATE_LIMIT_MAX: '1' })

  await activate('AF-NOPE-0001', 'fingerprint-retryafter-0')
  const throttled = await activate('AF-NOPE-0001', 'fingerprint-retryafter-0')

  assert.equal(throttled.status, 429)
  // Without this a client has to guess, and guessing means retrying immediately.
  assert.ok(Number(throttled.headers.get('retry-after')) >= 1)
  assert.equal(throttled.headers.get('x-ratelimit-limit'), '1')
})

test('a non-JSON body is rejected rather than crashing the handler', async () => {
  harness()

  const response = await call(
    activateHandler,
    bodyRequest('POST', '/v1/licence/activate', 'this is not json')
  )
  assert.equal(response.status, 400)
  assert.equal((await readBody(response)).error, 'invalid_json')
})

test('preset ids are validated so they cannot escape their licence scope', async () => {
  harness()

  const token = (await readBody(await activate('AF-OK-0001', 'fingerprint-pppppppppppp'))).token

  // Next decodes route params before a handler sees them, so this is what
  // /v1/presets/has%20a%20space actually delivers.
  const response = await putPreset(
    bodyRequest('PUT', '/v1/presets/has a space', { name: 'x', payload: {} }, bearer(token)),
    'has a space'
  )
  assert.equal(response.status, 400)

  for (const id of ['../secret', 'a/b', '']) {
    const attempt = await putPreset(
      bodyRequest('PUT', '/v1/presets/x', { name: 'x', payload: {} }, bearer(token)),
      id
    )
    assert.equal(attempt.status, 400, `preset id ${JSON.stringify(id)} must be rejected`)
  }
})

test('an unknown API path returns JSON, not the SPA fallback', async () => {
  harness()

  const response = await notFound()
  assert.equal(response.status, 404)
  assert.equal((await readBody(response)).error, 'not_found')
  assert.match(response.headers.get('content-type') ?? '', /application\/json/)
})

test('an unexpected storage failure becomes a logged 500, not a stack trace', async () => {
  const { context } = harness()
  context.storage.getLicence = async () => { throw new Error('connection reset') }

  const originalError = console.error
  console.error = () => {}
  try {
    const response = await activate('AF-OK-0001', 'fingerprint-storagefail-1')
    assert.equal(response.status, 500)
    const body = await readBody(response)
    assert.deepEqual(body, { error: 'internal_error' }, 'the body must not leak the message')
  } finally {
    console.error = originalError
  }
})

test('presets reject revoked and missing licences even with a valid token', async () => {
  const { storage } = harness()

  const activated = await activate('AF-OK-0001', 'fingerprint-revokepreset1')
  const auth = bearer((await readBody(activated)).token)

  const seeded = await putPreset(
    bodyRequest('PUT', '/v1/presets/saved', { name: 'Saved', payload: { schemaVersion: 1 } }, auth),
    'saved'
  )
  assert.equal(seeded.status, 200)

  storage.upsertLicence({ key: 'AF-OK-0001', status: 'revoked', maxSeats: 2, features: [] })

  const listRes = await call(listPresets, getRequest('/v1/presets', auth))
  assert.equal(listRes.status, 403)
  assert.equal((await readBody(listRes)).error, 'licence_revoked')

  const putRes = await putPreset(
    bodyRequest('PUT', '/v1/presets/saved', { name: 'Updated', payload: { schemaVersion: 1 } }, auth),
    'saved'
  )
  assert.equal(putRes.status, 403)
  assert.equal((await readBody(putRes)).error, 'licence_revoked')

  const delRes = await deletePreset(deleteRequest('/v1/presets/saved', auth), 'saved')
  assert.equal(delRes.status, 403)
  assert.equal((await readBody(delRes)).error, 'licence_revoked')

  const missingToken = signToken(loadPrivateKey(SIGNING.privateKey), {
    licenceKey: 'AF-DELETED-1',
    fingerprint: 'fingerprint-deleted00001',
    tier: 'pro',
    features: [],
    ttlSeconds: 86400,
    graceSeconds: 86400
  }).token
  const missingAuth = bearer(missingToken)

  assert.equal((await call(listPresets, getRequest('/v1/presets', missingAuth))).status, 404)
  assert.equal(
    (await putPreset(bodyRequest('PUT', '/v1/presets/x', { name: 'X', payload: {} }, missingAuth), 'x')).status,
    404
  )
  assert.equal((await deletePreset(deleteRequest('/v1/presets/x', missingAuth), 'x')).status, 404)
})

test('presets accept tokens within grace and reject tokens expired past grace', async () => {
  const { context } = harness()
  const privateKey = loadPrivateKey(SIGNING.privateKey)
  const now = Math.floor(Date.now() / 1000)

  const withinGrace = signToken(
    privateKey,
    {
      licenceKey: 'AF-OK-0001',
      fingerprint: 'fingerprint-grace-00000001',
      tier: 'pro',
      features: ['hdr'],
      ttlSeconds: context.config.licence.ttlSeconds,
      graceSeconds: context.config.licence.graceSeconds
    },
    now - context.config.licence.ttlSeconds - 3600
  )
  const okRes = await call(listPresets, getRequest('/v1/presets', bearer(withinGrace.token)))
  assert.equal(okRes.status, 200)

  const pastGrace = signToken(
    privateKey,
    {
      licenceKey: 'AF-OK-0001',
      fingerprint: 'fingerprint-pastgrace-0001',
      tier: 'pro',
      features: ['hdr'],
      ttlSeconds: context.config.licence.ttlSeconds,
      graceSeconds: context.config.licence.graceSeconds
    },
    now - context.config.licence.ttlSeconds - context.config.licence.graceSeconds - 60
  )
  const expiredRes = await call(listPresets, getRequest('/v1/presets', bearer(pastGrace.token)))
  assert.equal(expiredRes.status, 401)
  assert.equal((await readBody(expiredRes)).error, 'token_expired')
})

test('concurrent activations for the last seat succeed once without leaking seats', async () => {
  const { storage } = harness()

  const first = await activate('AF-OK-0001', 'fingerprint-race-base001')
  assert.equal(first.status, 200)

  const contenders = await Promise.all(
    ['a', 'b', 'c', 'd', 'e'].map((tag) =>
      activate('AF-OK-0001', `fingerprint-race-contender-${tag}`)
    )
  )

  const statuses = contenders.map((res) => res.status)
  assert.equal(statuses.filter((status) => status === 200).length, 1)
  assert.equal(statuses.filter((status) => status === 403).length, 4)

  const activations = await storage.listActivations('AF-OK-0001')
  assert.equal(activations.length, 2)
})

test('refresh enforces maxSeats when a seat was deleted or maxSeats was lowered', async () => {
  const { storage } = harness()

  const seat1 = await readBody(await activate('AF-OK-0001', 'fingerprint-refseat-0001'))
  const seat2 = await readBody(await activate('AF-OK-0001', 'fingerprint-refseat-0002'))

  await storage.deleteActivation({ licenceKey: 'AF-OK-0001', fingerprint: 'fingerprint-refseat-0001' })
  const seat3 = await activate('AF-OK-0001', 'fingerprint-refseat-0003')
  assert.equal(seat3.status, 200)

  const reclaimed = await call(refreshHandler, bodyRequest('POST', '/v1/licence/refresh', { token: seat1.token }))
  assert.equal(reclaimed.status, 403)
  assert.equal((await readBody(reclaimed)).error, 'seat_limit_reached')

  storage.upsertLicence({ key: 'AF-OK-0001', status: 'active', maxSeats: 1, features: ['hdr'] })
  await storage.deleteActivation({ licenceKey: 'AF-OK-0001', fingerprint: 'fingerprint-refseat-0002' })

  const loweredReject = await call(refreshHandler, bodyRequest('POST', '/v1/licence/refresh', { token: seat2.token }))
  assert.equal(loweredReject.status, 403)
  assert.equal((await readBody(loweredReject)).error, 'seat_limit_reached')

  const existingRefresh = await call(
    refreshHandler,
    bodyRequest('POST', '/v1/licence/refresh', { token: (await readBody(seat3)).token })
  )
  assert.equal(existingRefresh.status, 200)
})

test('readyz and updatesManifest enforce rate limits', async () => {
  harness({ RATE_LIMIT_MAX: '2' })

  assert.equal((await call(readyz, getRequest('/readyz'))).status, 200)
  assert.equal((await call(readyz, getRequest('/readyz'))).status, 200)
  const limitedReadyz = await call(readyz, getRequest('/readyz'))
  assert.equal(limitedReadyz.status, 429)
  assert.equal((await readBody(limitedReadyz)).error, 'rate_limit_exceeded')

  assert.equal((await call(updatesManifest, getRequest('/v1/updates/manifest'))).status, 200)
  assert.equal((await call(updatesManifest, getRequest('/v1/updates/manifest'))).status, 200)
  const limitedUpdates = await call(updatesManifest, getRequest('/v1/updates/manifest'))
  assert.equal(limitedUpdates.status, 429)
  assert.equal((await readBody(limitedUpdates)).error, 'rate_limit_exceeded')
})

test('oversized bodies return 413 and empty appVersion is rejected', async () => {
  harness()

  const largeAuthBody = JSON.stringify({
    licenceKey: 'AF-OK-0001',
    fingerprint: 'fingerprint-largebody001',
    pad: 'x'.repeat(9000)
  })
  const authTooBig = await call(activateHandler, bodyRequest('POST', '/v1/licence/activate', largeAuthBody))
  assert.equal(authTooBig.status, 413)
  assert.equal((await readBody(authTooBig)).error, 'payload_too_large')

  const emptyAppVersion = await activate('AF-OK-0001', 'fingerprint-emptyver0001', '')
  assert.equal(emptyAppVersion.status, 400)
  assert.equal((await readBody(emptyAppVersion)).error, 'validation_failed')

  const token = (await readBody(await activate('AF-OK-0001', 'fingerprint-presetcap001'))).token
  const auth = bearer(token)

  const hugePreset = JSON.stringify({
    name: 'Huge',
    payload: { schemaVersion: 1, blob: 'x'.repeat(70_000) }
  })
  const presetTooBig = await putPreset(bodyRequest('PUT', '/v1/presets/huge', hugePreset, auth), 'huge')
  assert.equal(presetTooBig.status, 413)
  assert.equal((await readBody(presetTooBig)).error, 'payload_too_large')
})

test('presets enforce a 50-preset limit per licence while allowing updates', async () => {
  harness()

  const token = (await readBody(await activate('AF-OK-0001', 'fingerprint-preset500001'))).token
  const auth = bearer(token)

  for (let i = 0; i < 50; i += 1) {
    const id = `preset-${String(i).padStart(2, '0')}`
    const res = await putPreset(
      bodyRequest('PUT', `/v1/presets/${id}`, { name: `Preset ${i}`, payload: { schemaVersion: 1 } }, auth),
      id
    )
    assert.equal(res.status, 200)
  }

  const overLimit = await putPreset(
    bodyRequest('PUT', '/v1/presets/preset-50', { name: 'Preset 50', payload: { schemaVersion: 1 } }, auth),
    'preset-50'
  )
  assert.equal(overLimit.status, 403)
  assert.equal((await readBody(overLimit)).error, 'preset_limit_reached')

  const updateExisting = await putPreset(
    bodyRequest('PUT', '/v1/presets/preset-00', { name: 'Preset 0 Updated', payload: { schemaVersion: 1 } }, auth),
    'preset-00'
  )
  assert.equal(updateExisting.status, 200)
})
