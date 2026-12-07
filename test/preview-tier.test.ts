import assert from 'node:assert/strict'
import test from 'node:test'

import { choosePreviewTier, type PreviewAdapter } from '#lib/preview-tier'

const lower = { webgl2: true, canvas2d: true }

test('WebGPU is chosen only after requestAdapter and requestDevice both succeed', async () => {
  let devices = 0
  const tier = await choosePreviewTier({
    ...lower,
    requestAdapter: async () => ({
      requestDevice: async () => {
        devices += 1
        return { lost: new Promise(() => {}) }
      }
    })
  })
  assert.equal(tier, 'webgpu')
  assert.equal(devices, 1)
})

test('a null adapter falls through to WebGL2', async () => {
  const tier = await choosePreviewTier({
    ...lower,
    requestAdapter: async () => null
  })
  assert.equal(tier, 'webgl2')
})

test('a rejected requestDevice falls through to WebGL2', async () => {
  const adapter: PreviewAdapter = {
    requestDevice: async () => { throw new Error('device lost at creation') }
  }
  const tier = await choosePreviewTier({
    ...lower,
    requestAdapter: async () => adapter
  })
  assert.equal(tier, 'webgl2')
})

test('navigator.gpu being absent does not select WebGPU', async () => {
  const tier = await choosePreviewTier(lower)
  assert.equal(tier, 'webgl2')
})

test('skipWebGPU after device.lost uses WebGL2, then Canvas 2D is the last tier', async () => {
  const tier = await choosePreviewTier({
    ...lower,
    requestAdapter: async () => {
      throw new Error('should not be asked after a lost device')
    }
  }, { skipWebGPU: true })
  assert.equal(tier, 'webgl2')

  const last = await choosePreviewTier({
    requestAdapter: async () => null,
    webgl2: false,
    canvas2d: true
  })
  assert.equal(last, 'canvas2d')
})

test('no surface at all is an error rather than a blank claim', async () => {
  await assert.rejects(
    () => choosePreviewTier({ webgl2: false, canvas2d: false }),
    /no WebGPU, WebGL2, or Canvas 2D/
  )
})
