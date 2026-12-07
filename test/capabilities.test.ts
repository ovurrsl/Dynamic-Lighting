import assert from 'node:assert/strict'
import test from 'node:test'

import {
  capabilityNotice,
  detectCapabilities,
  probeWebGpuSupport
} from '#lib/capabilities'

const TESLA_UA_140 =
  'Mozilla/5.0 (X11; GNU/Linux) AppleWebKit/537.36 (KHTML, like Gecko) Chromium/140.0.0.0 Chrome/140.0.7339.0 Safari/537.36 Tesla/2026.20'

const TESLA_UA_148 =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) QtCarBrowser Chrome/148.0.0.0 Safari/537.36'

test('detects Tesla Chromium 140 and 148 user agents with missing car APIs', () => {
  const caps140 = detectCapabilities({
    navigator: {
      userAgent: TESLA_UA_140,
      maxTouchPoints: 10
    }
  })
  assert.equal(caps140.isTesla, true)
  assert.equal(caps140.chromeMajor, 140)
  assert.equal(caps140.isTouchPreferred, true)
  assert.equal(caps140.webSerial, false)
  assert.equal(caps140.displayMedia, false)
  assert.equal(caps140.webGpuApi, false)
  assert.equal(caps140.webGpuDevice, false)
  const notice140 = capabilityNotice(caps140)
  assert.ok(notice140 !== null)
  assert.match(notice140.title, /Chromium 140/)

  const caps148 = detectCapabilities({
    navigator: {
      userAgent: TESLA_UA_148,
      mediaDevices: { getDisplayMedia: () => Promise.resolve(null) }
    },
    OffscreenCanvas: function OffscreenCanvas () {},
    WebGL2RenderingContext: function WebGL2RenderingContext () {}
  })
  assert.equal(caps148.isTesla, true)
  assert.equal(caps148.chromeMajor, 148)
  assert.equal(caps148.isTouchPreferred, true)
  assert.equal(caps148.displayMedia, true)
  assert.equal(caps148.offscreenCanvas, true)
  assert.equal(caps148.webGl2, true)
  assert.equal(caps148.webSerial, false)
})

test('prefers userAgentData.brands over UA string and reports full desktop capabilities', () => {
  const desktop = detectCapabilities({
    navigator: {
      userAgent: 'Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36',
      userAgentData: {
        brands: [
          { brand: 'Not/A)Brand', version: '8' },
          { brand: 'Chromium', version: '136' }
        ],
        mobile: false
      },
      serial: {},
      mediaDevices: { getDisplayMedia: () => Promise.resolve(null) },
      gpu: {
        requestAdapter: async () => ({
          requestDevice: async () => ({})
        })
      }
    },
    MediaStreamTrackProcessor: function MediaStreamTrackProcessor () {},
    OffscreenCanvas: function OffscreenCanvas () {},
    WebGL2RenderingContext: function WebGL2RenderingContext () {}
  })

  assert.equal(desktop.isTesla, false)
  assert.equal(desktop.chromeMajor, 136)
  assert.equal(desktop.isTouchPreferred, false)
  assert.equal(desktop.webSerial, true)
  assert.equal(desktop.displayMedia, true)
  assert.equal(desktop.trackProcessor, true)
  assert.equal(desktop.webGl2, true)
  assert.equal(desktop.offscreenCanvas, true)
  assert.equal(desktop.webGpuApi, true)
  assert.equal(desktop.webGpuDevice, null)
  assert.equal(capabilityNotice(desktop), null)
})

test('probeWebGpuSupport verifies adapter + device creation and handles failures safely', async () => {
  assert.equal(await probeWebGpuSupport({ navigator: {} }), false)
  assert.equal(
    await probeWebGpuSupport({
      navigator: { gpu: { requestAdapter: async () => null } }
    }),
    false
  )
  assert.equal(
    await probeWebGpuSupport({
      navigator: {
        gpu: {
          requestAdapter: async () => ({
            requestDevice: async () => { throw new Error('blocked') }
          })
        }
      }
    }),
    false
  )

  let destroyed = false
  assert.equal(
    await probeWebGpuSupport({
      navigator: {
        gpu: {
          requestAdapter: async () => ({
            requestDevice: async () => ({
              destroy () { destroyed = true }
            })
          })
        }
      }
    }),
    true
  )
  assert.equal(destroyed, true)
})
