import assert from 'node:assert/strict'
import test from 'node:test'

import { DEFAULT_ENGINE_CONFIG, type EngineConfig } from '#lib/engine/config'
import {
  fetchConfig,
  fetchStatus,
  probeExtension,
  saveConfig,
  sendColorCommand,
  startExtensionCapture,
  stopEngine
} from '#lib/extension-client'

interface MockRuntime {
  sendMessage: (extensionId: string, message: unknown, callback: (response: unknown) => void) => void
  lastError?: { message?: string }
}

function installChrome (runtime: MockRuntime | undefined): () => void {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'chrome')
  Object.defineProperty(globalThis, 'chrome', {
    configurable: true,
    value: runtime === undefined ? undefined : { runtime }
  })
  return () => {
    if (previous === undefined) delete (globalThis as { chrome?: unknown }).chrome
    else Object.defineProperty(globalThis, 'chrome', previous)
  }
}

test('probeExtension distinguishes missing runtime, runtime errors, unexpected replies, and valid pongs', async (t) => {
  let restore = installChrome(undefined)
  t.after(() => { restore() })

  assert.deepEqual(await probeExtension(), { available: false, reason: 'no-runtime' })
  restore()

  const runtime: MockRuntime = {
    sendMessage: (_id, _msg, cb) => {
      runtime.lastError = { message: 'Could not establish connection.' }
      cb(undefined)
      runtime.lastError = undefined
    }
  }
  restore = installChrome(runtime)
  assert.deepEqual(await probeExtension(), {
    available: false,
    reason: 'not-installed',
    detail: 'Could not establish connection.'
  })

  runtime.sendMessage = (_id, _msg, cb) => { cb({ type: 'wrong' }) }
  assert.deepEqual(await probeExtension(), {
    available: false,
    reason: 'not-installed',
    detail: 'unexpected reply'
  })

  runtime.sendMessage = (_id, _msg, cb) => {
    cb({ type: 'ambiflux/pong', version: '0.2.0', engine: 'running' })
  }
  assert.deepEqual(await probeExtension(), {
    available: true,
    version: '0.2.0',
    state: 'running'
  })
})

test('fetchStatus, stopEngine, fetchConfig, and saveConfig handle valid and malformed replies', async (t) => {
  const runtime: MockRuntime = {
    sendMessage: (_id, msg, cb) => {
      const type = (msg as { type: string }).type
      if (type === 'ambiflux/status') {
        cb({ type: 'ambiflux/status-reply', version: '0.2.0', state: 'running', stats: null })
        return
      }
      if (type === 'ambiflux/stop') {
        cb({ ok: true })
        return
      }
      if (type === 'ambiflux/config-get') {
        cb({ type: 'ambiflux/config-reply', config: DEFAULT_ENGINE_CONFIG })
        return
      }
      if (type === 'ambiflux/config') {
        cb({ type: 'ambiflux/config-reply', config: DEFAULT_ENGINE_CONFIG })
      }
    }
  }
  const restore = installChrome(runtime)
  t.after(() => { restore() })

  assert.deepEqual(await fetchStatus(), { version: '0.2.0', state: 'running', stats: null })
  assert.equal(await stopEngine(), true)
  assert.deepEqual(await fetchConfig(), DEFAULT_ENGINE_CONFIG)
  assert.equal(await saveConfig(DEFAULT_ENGINE_CONFIG as EngineConfig), null)

  // Malformed / rejected responses
  runtime.sendMessage = (_id, msg, cb) => {
    const type = (msg as { type: string }).type
    if (type === 'ambiflux/status') { cb(null); return }
    if (type === 'ambiflux/config-get') { cb({ type: 'ambiflux/config-reply', config: { invalid: true } }); return }
    if (type === 'ambiflux/config') { cb({ type: 'ambiflux/config-reply', config: null, error: 'bad layout' }); return }
    throw new Error('disconnected')
  }

  assert.equal(await fetchStatus(), null)
  assert.equal(await stopEngine(), false)
  assert.equal(await fetchConfig(), null)
  assert.equal(await saveConfig(DEFAULT_ENGINE_CONFIG as EngineConfig), 'bad layout')

  runtime.sendMessage = (_id, _msg, cb) => { cb({ type: 'not-a-config-reply' }) }
  assert.equal(await saveConfig(DEFAULT_ENGINE_CONFIG as EngineConfig), 'eklenti beklenmeyen bir yanıt verdi')
})

test('extension send times out after 3000 ms so callers never hang', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })

  const runtime: MockRuntime = {
    sendMessage: () => {
      // Intentionally never invoke callback (simulates hung SW)
    }
  }
  const restore = installChrome(runtime)
  t.after(() => { restore() })

  const probePromise = probeExtension()
  const savePromise = saveConfig(DEFAULT_ENGINE_CONFIG as EngineConfig)
  const statusPromise = fetchStatus()

  t.mock.timers.tick(3000)

  const probe = await probePromise
  assert.equal(probe.available, false)
  if (!probe.available && probe.reason === 'not-installed') {
    assert.match(probe.detail ?? '', /zaman aşımı/)
  } else {
    assert.fail('expected not-installed probe failure on timeout')
  }

  assert.match((await savePromise) ?? '', /zaman aşımı/)
  assert.equal(await statusPromise, null)
})

test('sendColorCommand handles valid replies, error replies, malformed replies, and missing runtime', async (t) => {
  let restore = installChrome(undefined)
  t.after(() => { restore() })

  assert.deepEqual(
    await sendColorCommand({ mode: 'solid', linear: [0.5, 0.25, 0.1] }),
    { ok: false, mode: 'solid', error: 'no-runtime' }
  )
  restore()

  const sent: unknown[] = []
  const runtime: MockRuntime = {
    sendMessage: (_id, msg, cb) => {
      sent.push(msg)
      const cmd = (msg as { command?: { mode: string } }).command
      if (cmd?.mode === 'solid') {
        cb({ type: 'ambiflux/color-reply', ok: true, mode: 'solid' })
        return
      }
      if (cmd?.mode === 'off') {
        cb({ type: 'ambiflux/color-reply', ok: false, mode: 'off', error: 'serial port kapalı' })
        return
      }
      cb({ type: 'ambiflux/color-reply', ok: true, mode: 'capture' })
    }
  }
  restore = installChrome(runtime)

  assert.deepEqual(
    await sendColorCommand({ mode: 'solid', linear: [0.2, 0.4, 0.6] }),
    { ok: true, mode: 'solid' }
  )
  assert.deepEqual(sent[0], {
    type: 'ambiflux/color',
    target: 'sw',
    command: { mode: 'solid', linear: [0.2, 0.4, 0.6] }
  })

  assert.deepEqual(
    await sendColorCommand({ mode: 'off' }),
    { ok: false, mode: 'off', error: 'serial port kapalı' }
  )

  assert.deepEqual(
    await sendColorCommand({ mode: 'capture' }),
    { ok: true, mode: 'capture' }
  )

  runtime.sendMessage = (_id, _msg, cb) => { cb({ type: 'wrong' }) }
  assert.deepEqual(
    await sendColorCommand({ mode: 'capture' }),
    { ok: false, mode: 'capture', error: 'eklenti beklenmeyen bir yanıt verdi' }
  )

  runtime.sendMessage = (_id, _msg, cb) => {
    runtime.lastError = { message: 'Could not establish connection.' }
    cb(undefined)
    runtime.lastError = undefined
  }
  assert.deepEqual(
    await sendColorCommand({ mode: 'solid', linear: [1, 0, 0] }),
    { ok: false, mode: 'solid', error: 'Could not establish connection.' }
  )
})

test('startExtensionCapture handles running, cancelled, error, malformed, missing runtime, and 60s timeout', async (t) => {
  let restore = installChrome(undefined)
  t.after(() => { restore() })

  assert.deepEqual(await startExtensionCapture(), { ok: false, error: 'no-runtime' })
  restore()

  const sent: unknown[] = []
  const runtime: MockRuntime = {
    sendMessage: (_id, msg, cb) => {
      sent.push(msg)
      cb({ state: 'running' })
    }
  }
  restore = installChrome(runtime)

  assert.deepEqual(await startExtensionCapture(), { ok: true })
  assert.deepEqual(sent[0], { type: 'ambiflux/pick-start', target: 'sw' })

  runtime.sendMessage = (_id, _msg, cb) => { cb({ cancelled: true }) }
  assert.deepEqual(await startExtensionCapture(), { ok: false, cancelled: true })

  runtime.sendMessage = (_id, _msg, cb) => { cb({ state: 'error', error: 'izin reddedildi' }) }
  assert.deepEqual(await startExtensionCapture(), { ok: false, error: 'izin reddedildi' })

  runtime.sendMessage = (_id, _msg, cb) => { cb({ state: 'idle' }) }
  assert.deepEqual(await startExtensionCapture(), { ok: false, error: 'yakalama başlatılamadı (durum: idle)' })

  runtime.sendMessage = (_id, _msg, cb) => { cb('unexpected') }
  assert.deepEqual(await startExtensionCapture(), { ok: false, error: 'eklenti beklenmeyen bir yanıt verdi' })

  t.mock.timers.enable({ apis: ['setTimeout'] })
  runtime.sendMessage = () => {
    // Picker remains open indefinitely
  }
  const pickPromise = startExtensionCapture()
  t.mock.timers.tick(59_999)
  let settled = false
  void pickPromise.then(() => { settled = true })
  await Promise.resolve()
  assert.equal(settled, false)

  t.mock.timers.tick(1)
  const timedOut = await pickPromise
  assert.equal(timedOut.ok, false)
  assert.match(timedOut.error ?? '', /zaman aşımı/)
})
