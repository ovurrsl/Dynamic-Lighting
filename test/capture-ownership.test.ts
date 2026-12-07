import assert from 'node:assert/strict'
import test from 'node:test'

import { activeCaptureOwner, canStartCaptureOwner } from '#lib/capture-ownership'

test('canStartCaptureOwner enforces mutual exclusion between page and extension capture', () => {
  assert.equal(activeCaptureOwner({ pageActive: false, extensionActive: false }), 'none')
  assert.equal(activeCaptureOwner({ pageActive: true, extensionActive: false }), 'page')
  assert.equal(activeCaptureOwner({ pageActive: false, extensionActive: true }), 'extension')

  assert.deepEqual(
    canStartCaptureOwner({ pageActive: false, extensionActive: false }, 'page'),
    { ok: true }
  )
  assert.deepEqual(
    canStartCaptureOwner({ pageActive: false, extensionActive: false }, 'extension'),
    { ok: true }
  )

  const pageBlocked = canStartCaptureOwner({ pageActive: false, extensionActive: true }, 'page')
  assert.equal(pageBlocked.ok, false)
  if (!pageBlocked.ok) {
    assert.equal(pageBlocked.reason, 'extension-active')
    assert.match(pageBlocked.message, /eklentiyi durdurun/i)
  }

  const extBlocked = canStartCaptureOwner({ pageActive: true, extensionActive: false }, 'extension')
  assert.equal(extBlocked.ok, false)
  if (!extBlocked.ok) {
    assert.equal(extBlocked.reason, 'page-active')
    assert.match(extBlocked.message, /tarayıcı yakalamasını durdurun/i)
  }

  // Once the active owner stops, the other path can start.
  assert.deepEqual(
    canStartCaptureOwner({ pageActive: false, extensionActive: false }, 'page'),
    { ok: true }
  )
})
