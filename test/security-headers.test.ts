import assert from 'node:assert/strict'
import test from 'node:test'

import { loadConfig } from '#lib/config'
import {
  HSTS_HEADER_VALUE,
  buildCspHeader,
  generateCspNonce,
  isHstsEnabled
} from '#lib/security-headers'

test('buildCspHeader emits strict directives with nonce and wasm-unsafe-eval', () => {
  const nonce = generateCspNonce()
  assert.ok(nonce.length >= 16)

  const prod = buildCspHeader({ nonce, isDev: false })
  assert.match(prod, /default-src 'self'/)
  assert.ok(prod.includes(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'`))
  assert.equal(prod.includes("'unsafe-eval'"), false)
  assert.match(prod, /worker-src 'self' blob:/)
  assert.match(prod, /connect-src 'self'/)
  assert.match(prod, /img-src 'self' data: blob:/)
  assert.match(prod, /frame-ancestors 'none'/)
  assert.match(prod, /object-src 'none'/)
  assert.match(prod, /base-uri 'self'/)
  assert.equal(prod.includes('upgrade-insecure-requests'), false)

  const dev = buildCspHeader({ nonce: 'abc', isDev: true, upgradeInsecure: true })
  assert.ok(dev.includes("'unsafe-eval'"))
  assert.ok(dev.includes('upgrade-insecure-requests'))
})

test('isHstsEnabled and loadConfig enable HSTS only when explicitly requested', () => {
  assert.equal(isHstsEnabled({}), false)
  assert.equal(isHstsEnabled({ SECURITY_HSTS: '' }), false)
  assert.equal(isHstsEnabled({ SECURITY_HSTS: '0' }), false)
  assert.equal(isHstsEnabled({ SECURITY_HSTS: '1' }), true)
  assert.equal(isHstsEnabled({ SECURITY_HSTS: 'TRUE' }), true)
  assert.match(HSTS_HEADER_VALUE, /max-age=63072000/)

  assert.equal(loadConfig({}).security.hsts, false)
  assert.equal(loadConfig({ SECURITY_HSTS: '1' }).security.hsts, true)
})
