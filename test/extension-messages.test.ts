import assert from 'node:assert/strict'
import test from 'node:test'

import { DEFAULT_ENGINE_CONFIG, MATRIX_ENGINE_CONFIG } from '#lib/engine/config'
import {
  isEngineStats,
  isMessage,
  type ColorControlMode,
  type EngineStats,
  type Message,
  type SolidColorCommand
} from '#lib/extension/messages'

function makeStats (overrides: Partial<EngineStats> = {}): EngineStats {
  return {
    state: 'running',
    leds: 108,
    capturedFrames: 120,
    deliveredFps: 59.9,
    interArrivalMs: { p50: 16.6, p99: 17.2, max: 19.4 },
    captureGaps: 0,
    pipelineDrops: 1,
    processMs: { p50: 1.4, p99: 2.3, max: 3.1 },
    outputFps: 120,
    link: {
      mode: 'loopback',
      written: 240,
      dropped: 0,
      errors: 0,
      accepted: 240,
      rejected: 0
    },
    border: { unknown: false, topBottom: 4, leftRight: 0 },
    ...overrides
  }
}

test('isMessage accepts every valid targeted and reply message variant', () => {
  const valid: Message[] = [
    { type: 'ambiflux/ping', target: 'sw' },
    { type: 'ambiflux/ping', target: 'offscreen' },
    { type: 'ambiflux/pong', version: '0.1.0', engine: 'idle' },
    { type: 'ambiflux/pick-start', target: 'sw' },
    { type: 'ambiflux/start', target: 'sw', streamId: 'stream-123' },
    { type: 'ambiflux/start', target: 'offscreen', streamId: 'stream-123', config: DEFAULT_ENGINE_CONFIG },
    { type: 'ambiflux/start', target: 'offscreen', streamId: 'stream-456', config: MATRIX_ENGINE_CONFIG },
    { type: 'ambiflux/stop', target: 'sw' },
    { type: 'ambiflux/stop', target: 'offscreen' },
    { type: 'ambiflux/status', target: 'sw' },
    { type: 'ambiflux/status-reply', version: '0.1.0', state: 'idle', stats: null },
    {
      type: 'ambiflux/status-reply',
      version: '0.1.0',
      state: 'running',
      stats: makeStats({
        link: {
          mode: 'port',
          written: 10,
          dropped: 0,
          errors: 0,
          accepted: 0,
          rejected: 0,
          port: '2341:0042'
        },
        source: { width: 1920, height: 1080, frameRate: 60 },
        error: 'transient warning'
      })
    },
    { type: 'ambiflux/serial', target: 'sw' },
    { type: 'ambiflux/config', target: 'sw', config: DEFAULT_ENGINE_CONFIG },
    { type: 'ambiflux/config', target: 'sw', config: null },
    { type: 'ambiflux/config-get', target: 'sw' },
    { type: 'ambiflux/config-reply', config: DEFAULT_ENGINE_CONFIG },
    { type: 'ambiflux/config-reply', config: null, error: 'bad config' },
    { type: 'ambiflux/stats', target: 'sw', stats: makeStats({ preview: 'ff000000ff00' }) },
    { type: 'ambiflux/state', target: 'sw', state: 'error' },
    { type: 'ambiflux/color', target: 'sw', command: { mode: 'capture' } },
    { type: 'ambiflux/color', target: 'sw', command: { mode: 'capture', brightness: 75 } },
    { type: 'ambiflux/color', target: 'offscreen', command: { mode: 'off', brightness: 0 } },
    { type: 'ambiflux/color', target: 'sw', command: { mode: 'solid', linear: [0, 0.5, 1], brightness: 100 } },
    { type: 'ambiflux/color-reply', ok: true, mode: 'solid' },
    { type: 'ambiflux/color-reply', ok: true, mode: 'capture' },
    { type: 'ambiflux/color-reply', ok: false, mode: 'off', error: 'port closed' }
  ]

  for (const msg of valid) {
    assert.equal(isMessage(msg), true, `expected valid message: ${msg.type}`)
  }
})

test('isMessage rejects non-objects, arrays, and unknown or spoofed ambiflux/* types', () => {
  const invalid: unknown[] = [
    null,
    undefined,
    'ambiflux/ping',
    42,
    true,
    [],
    ['ambiflux/ping'],
    {},
    { type: 123 },
    { type: 'other/ping', target: 'sw' },
    { type: 'ambiflux/', target: 'sw' },
    { type: 'ambiflux/unknown', target: 'sw' },
    { type: 'ambiflux/eval', target: 'offscreen' }
  ]

  for (const value of invalid) {
    assert.equal(isMessage(value), false)
  }
})

test('isMessage rejects invalid or missing target on targeted variants', () => {
  const targetedTypes = [
    'ambiflux/ping',
    'ambiflux/pick-start',
    'ambiflux/stop',
    'ambiflux/status',
    'ambiflux/serial',
    'ambiflux/config-get'
  ]

  for (const type of targetedTypes) {
    assert.equal(isMessage({ type }), false, `${type} without target`)
    assert.equal(isMessage({ type, target: 'popup' }), false, `${type} with bogus target`)
    assert.equal(isMessage({ type, target: null }), false, `${type} with null target`)
    assert.equal(isMessage({ type, target: 1 }), false, `${type} with numeric target`)
  }
})

test('isMessage validates ambiflux/start streamId and optional config', () => {
  assert.equal(isMessage({ type: 'ambiflux/start', target: 'sw' }), false)
  assert.equal(isMessage({ type: 'ambiflux/start', target: 'sw', streamId: '' }), false)
  assert.equal(isMessage({ type: 'ambiflux/start', target: 'sw', streamId: 123 }), false)
  assert.equal(isMessage({ type: 'ambiflux/start', target: 'popup', streamId: 'abc' }), false)
  assert.equal(
    isMessage({ type: 'ambiflux/start', target: 'offscreen', streamId: 'abc', config: null }),
    false
  )
  assert.equal(
    isMessage({ type: 'ambiflux/start', target: 'offscreen', streamId: 'abc', config: { layout: { kind: 'bogus' } } }),
    false
  )
})

test('isMessage validates ambiflux/config, config-reply, pong, state, and status-reply', () => {
  // ambiflux/config requires an explicit non-undefined config field
  assert.equal(isMessage({ type: 'ambiflux/config', target: 'sw' }), false)
  assert.equal(isMessage({ type: 'ambiflux/config', target: 'sw', config: undefined }), false)

  // ambiflux/config-reply validates EngineConfig | null and optional string error
  assert.equal(isMessage({ type: 'ambiflux/config-reply' }), false)
  assert.equal(isMessage({ type: 'ambiflux/config-reply', config: { broken: true } }), false)
  assert.equal(isMessage({ type: 'ambiflux/config-reply', config: null, error: 123 }), false)

  // ambiflux/pong
  assert.equal(isMessage({ type: 'ambiflux/pong', version: '', engine: 'idle' }), false)
  assert.equal(isMessage({ type: 'ambiflux/pong', version: 1, engine: 'idle' }), false)
  assert.equal(isMessage({ type: 'ambiflux/pong', version: '0.1.0', engine: 'paused' }), false)

  // ambiflux/state
  assert.equal(isMessage({ type: 'ambiflux/state', target: 'sw' }), false)
  assert.equal(isMessage({ type: 'ambiflux/state', target: 'sw', state: 'paused' }), false)

  // ambiflux/status-reply
  assert.equal(isMessage({ type: 'ambiflux/status-reply', version: '', state: 'idle', stats: null }), false)
  assert.equal(isMessage({ type: 'ambiflux/status-reply', version: '0.1.0', state: 'bogus', stats: null }), false)
  assert.equal(isMessage({ type: 'ambiflux/status-reply', version: '0.1.0', state: 'idle' }), false)
  assert.equal(isMessage({ type: 'ambiflux/status-reply', version: '0.1.0', state: 'idle', stats: {} }), false)
})

test('isMessage and isEngineStats reject malformed or non-finite stats payloads', () => {
  const base = makeStats()

  const malformed: unknown[] = [
    null,
    {},
    { ...base, state: 'stopped' },
    { ...base, leds: -1 },
    { ...base, deliveredFps: Number.POSITIVE_INFINITY },
    { ...base, outputFps: Number.NaN },
    { ...base, interArrivalMs: { p50: 1, p99: 2 } },
    { ...base, processMs: { p50: -1, p99: 2, max: 3 } },
    { ...base, link: { ...base.link, mode: 'usb' } },
    { ...base, link: { ...base.link, written: -5 } },
    { ...base, link: { ...base.link, port: 1234 } },
    { ...base, border: { unknown: 'no', topBottom: 0, leftRight: 0 } },
    { ...base, border: { unknown: false, topBottom: -1, leftRight: 0 } },
    { ...base, source: { width: -10, height: 1080 } },
    { ...base, source: { width: 1920, height: 1080, frameRate: Number.NaN } },
    { ...base, preview: 123 },
    { ...base, preview: 'ff00' },
    { ...base, preview: 'zzzzzz' },
    { ...base, preview: '000000'.repeat(4001) },
    { ...base, error: 404 }
  ]

  for (const stats of malformed) {
    assert.equal(isEngineStats(stats), false)
    assert.equal(isMessage({ type: 'ambiflux/stats', target: 'sw', stats }), false)
  }
})

test('isMessage validates ambiflux/color and ambiflux/color-reply strictly', () => {
  const captureMode: ColorControlMode = 'capture'
  const cmd: SolidColorCommand = { mode: captureMode }
  assert.equal(isMessage({ type: 'ambiflux/color', target: 'sw', command: cmd }), true)

  const invalidColor: unknown[] = [
    { type: 'ambiflux/color', command: { mode: 'off' } },
    { type: 'ambiflux/color', target: 'popup', command: { mode: 'off' } },
    { type: 'ambiflux/color', target: 'sw' },
    { type: 'ambiflux/color', target: 'sw', command: null },
    { type: 'ambiflux/color', target: 'sw', command: [] },
    { type: 'ambiflux/color', target: 'sw', command: { mode: 'rainbow' } },
    { type: 'ambiflux/color', target: 'sw', command: { mode: 'solid' } },
    { type: 'ambiflux/color', target: 'sw', command: { mode: 'solid', linear: [0, 1] } },
    { type: 'ambiflux/color', target: 'sw', command: { mode: 'solid', linear: [0, 1, 0, 1] } },
    { type: 'ambiflux/color', target: 'sw', command: { mode: 'solid', linear: ['0', 0, 0] } },
    { type: 'ambiflux/color', target: 'sw', command: { mode: 'solid', linear: [Number.NaN, 0, 0] } },
    { type: 'ambiflux/color', target: 'sw', command: { mode: 'solid', linear: [Number.POSITIVE_INFINITY, 0, 0] } },
    { type: 'ambiflux/color', target: 'sw', command: { mode: 'solid', linear: [-0.01, 0, 0] } },
    { type: 'ambiflux/color', target: 'sw', command: { mode: 'solid', linear: [0, 1.01, 0] } },
    { type: 'ambiflux/color', target: 'sw', command: { mode: 'capture', linear: [0, 0, 0] } },
    { type: 'ambiflux/color', target: 'sw', command: { mode: 'off', linear: null } },
    { type: 'ambiflux/color', target: 'sw', command: { mode: 'capture', brightness: -1 } },
    { type: 'ambiflux/color', target: 'sw', command: { mode: 'capture', brightness: 101 } },
    { type: 'ambiflux/color', target: 'sw', command: { mode: 'capture', brightness: Number.NaN } },
    { type: 'ambiflux/color', target: 'sw', command: { mode: 'capture', brightness: '50' } }
  ]

  for (const value of invalidColor) {
    assert.equal(isMessage(value), false)
  }

  const invalidReply: unknown[] = [
    { type: 'ambiflux/color-reply', mode: 'solid' },
    { type: 'ambiflux/color-reply', ok: 'true', mode: 'solid' },
    { type: 'ambiflux/color-reply', ok: true },
    { type: 'ambiflux/color-reply', ok: true, mode: 'rainbow' },
    { type: 'ambiflux/color-reply', ok: false, mode: 'off', error: 123 },
    { type: 'ambiflux/color-reply', ok: false, mode: 'off', error: null }
  ]

  for (const value of invalidReply) {
    assert.equal(isMessage(value), false)
  }
})
