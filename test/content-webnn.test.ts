import assert from 'node:assert/strict'
import test from 'node:test'

import {
  WEBNN_FLAG_HINT,
  createWebNnNpuModel,
  extractSceneFeatures,
  probeWebNnNpuDetailed,
  type MlContextLike,
  type MlGraphBuilderCtorLike
} from '#lib/content-webnn'

function makeFrame (width: number, height: number, fill: (x: number, y: number) => [number, number, number]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = fill(x, y)
      const i = (y * width + x) * 4
      out[i] = r
      out[i + 1] = g
      out[i + 2] = b
      out[i + 3] = 255
    }
  }
  return out
}

test('probeWebNnNpuDetailed distinguishes no-api, disabled-device, context-rejected, and ready', async () => {
  const noApi = await probeWebNnNpuDetailed({})
  assert.equal(noApi.available, false)
  assert.equal(noApi.reason, 'no-api')
  assert.equal(noApi.detail, WEBNN_FLAG_HINT)

  const disabled = await probeWebNnNpuDetailed({
    ml: { createContext: async () => null }
  })
  assert.equal(disabled.available, false)
  assert.equal(disabled.reason, 'disabled-device')

  const rejected = await probeWebNnNpuDetailed({
    ml: {
      createContext: async () => {
        throw new Error('NPU device denied')
      }
    }
  })
  assert.equal(rejected.available, false)
  assert.equal(rejected.reason, 'context-rejected')
  assert.match(rejected.detail, /NPU device denied/)

  const ready = await probeWebNnNpuDetailed({
    ml: { createContext: async ({ deviceType }) => (deviceType === 'npu' ? { compute: async () => ({}) } : null) }
  })
  assert.equal(ready.available, true)
  assert.equal(ready.reason, 'ready')
})

function createMockBuilder (weightCapture: { weights?: Float32Array; bias?: Float32Array }): MlGraphBuilderCtorLike {
  return class MockGraphBuilder {
    input (name: string) {
      return { kind: `input:${name}` }
    }
    constant (_desc: unknown, buffer: ArrayBufferView) {
      const arr = new Float32Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / 4)
      if (arr.length === 36) weightCapture.weights = new Float32Array(arr)
      if (arr.length === 6) weightCapture.bias = new Float32Array(arr)
      return { kind: 'const', data: arr }
    }
    matmul (a: unknown, b: unknown) {
      return { kind: 'matmul', a, b }
    }
    add (a: unknown, b: unknown) {
      return { kind: 'add', a, b }
    }
    async build (outputs: Record<string, unknown>) {
      return { outputs }
    }
  } as unknown as MlGraphBuilderCtorLike
}

function evalMatmulAdd (features: Float32Array, weights: Float32Array, bias: Float32Array): Float32Array {
  const out = new Float32Array(6)
  for (let col = 0; col < 6; col++) {
    let sum = bias[col] ?? 0
    for (let row = 0; row < 6; row++) {
      sum += (features[row] ?? 0) * (weights[row * 6 + col] ?? 0)
    }
    out[col] = sum
  }
  return out
}

test('createWebNnNpuModel runs native graph via modern dispatch/readTensor and compute fallback', async () => {
  const captureModern: { weights?: Float32Array; bias?: Float32Array } = {}
  let latestInput: Float32Array = new Float32Array(6)
  let dispatchCalls = 0

  const modernContext: MlContextLike = {
    createTensor: async (desc) => ({ desc }),
    writeTensor: (_tensor, data) => {
      latestInput = new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4).slice()
    },
    dispatch: () => {
      dispatchCalls++
    },
    readTensor: async () => {
      return evalMatmulAdd(latestInput, captureModern.weights!, captureModern.bias!).slice().buffer
    }
  }

  const modernModel = await createWebNnNpuModel(
    { ml: { createContext: async () => modernContext } },
    createMockBuilder(captureModern)
  )
  assert.ok(modernModel !== null)
  assert.equal(modernModel.backend, 'webnn-npu')

  const vibrantGame = makeFrame(16, 12, (x, y) => ((x + y) % 2 === 0 ? [255, 20, 20] : [20, 255, 220]))
  const gameAnalysis = await modernModel.analyze!(vibrantGame, 16, 12)
  assert.equal(dispatchCalls, 1)
  assert.equal(gameAnalysis.kind, 'game')
  assert.ok(gameAnalysis.latencyMs >= 0)

  const letterboxFilm = makeFrame(16, 12, (_x, y) => (y < 2 || y >= 10 ? [0, 0, 0] : [130, 110, 100]))
  assert.equal(await modernModel.classify(letterboxFilm, 16, 12), 'film')
  assert.equal(dispatchCalls, 2)

  // Test legacy context.compute() fallback path
  const captureLegacy: { weights?: Float32Array; bias?: Float32Array } = {}
  let computeCalls = 0
  const legacyContext: MlContextLike = {
    compute: async (_graph, inputs) => {
      computeCalls++
      const raw = inputs.input as Float32Array
      return { output: evalMatmulAdd(raw, captureLegacy.weights!, captureLegacy.bias!) }
    }
  }

  const legacyModel = await createWebNnNpuModel(
    { ml: { createContext: async () => legacyContext } },
    createMockBuilder(captureLegacy)
  )
  assert.ok(legacyModel !== null)
  const calmDesktop = makeFrame(16, 12, () => [200, 205, 210])
  assert.equal(await legacyModel.classify(calmDesktop, 16, 12), 'browser-desktop')
  assert.equal(computeCalls, 1)

  const feats = extractSceneFeatures(vibrantGame, 16, 12)
  assert.equal(feats.length, 6)
})
