import assert from 'node:assert/strict'
import test from 'node:test'

import { analyzeScene, heuristicClassify } from '#lib/content-class'
import { tryLoadOnnxModel, type OnnxRuntimeLike } from '#lib/content-onnx'

function fill (width: number, height: number, paint: (x: number, y: number) => [number, number, number]): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = paint(x, y)
      const i = (y * width + x) * 4
      rgba[i] = r
      rgba[i + 1] = g
      rgba[i + 2] = b
      rgba[i + 3] = 255
    }
  }
  return rgba
}

test('letterbox is film, a saturated noisy frame is a game, a grey frame is a desktop', () => {
  const film = fill(32, 18, (_x, y) => y < 3 || y > 14 ? [0, 0, 0] : [180, 40, 40])
  assert.equal(heuristicClassify(film, 32, 18), 'film')

  const game = fill(32, 18, (x, y) => [(x * 40) % 255, (y * 80) % 255, 255])
  assert.equal(heuristicClassify(game, 32, 18), 'game')

  const desktop = fill(32, 18, () => [40, 42, 46])
  assert.equal(heuristicClassify(desktop, 32, 18), 'browser-desktop')
})

test('analyzeScene distinguishes true letterbox from dark scenes, detects subtitle spikes and flash jumps', () => {
  const trueLetterbox = fill(32, 18, (_x, y) => y < 3 || y > 14 ? [0, 0, 0] : [160, 80, 60])
  const lb = analyzeScene(trueLetterbox, 32, 18)
  assert.equal(lb.kind, 'film')
  assert.ok(lb.signals.trueLetterboxScore >= 0.5, `expected trueLetterboxScore >= 0.5, got ${lb.signals.trueLetterboxScore}`)
  assert.ok(lb.latencyMs >= 0)

  const darkHorror = fill(32, 18, () => [8, 8, 10])
  const dark = analyzeScene(darkHorror, 32, 18)
  assert.ok(dark.signals.trueLetterboxScore < 0.5, `expected dark horror score < 0.5, got ${dark.signals.trueLetterboxScore}`)

  const subtitleFrame = fill(32, 18, (x, y) => {
    if (y >= 14 && x >= 10 && x <= 21) return [245, 245, 245]
    return [18, 20, 24]
  })
  const sub = analyzeScene(subtitleFrame, 32, 18, 0.05)
  assert.ok(sub.signals.subtitleHudScore >= 0.5, `expected subtitleHudScore >= 0.5, got ${sub.signals.subtitleHudScore}`)

  const brightFrame = fill(32, 18, () => [240, 240, 240])
  const flash = analyzeScene(brightFrame, 32, 18, 0.05)
  assert.ok(flash.signals.flashScore >= 0.8, `expected flashScore >= 0.8, got ${flash.signals.flashScore}`)
})

test('tryLoadOnnxModel supports 3-float and 6-float/secondary signals outputs and rejects external URLs', async () => {
  const external = await tryLoadOnnxModel('https://evil.example.com/content.onnx', {
    probeFetch: async () => { throw new Error('must not fetch external URL') }
  })
  assert.equal(external, null)

  const missing = await tryLoadOnnxModel('/models/content.onnx', {
    probeFetch: async () => new Response(null, { status: 404 })
  })
  assert.equal(missing, null)

  const makeMockOrt = (outputs: Record<string, { data: Float32Array }>): OnnxRuntimeLike => ({
    Tensor: class {
      type: string
      data: Float32Array
      dims: number[]
      constructor (type: string, data: Float32Array, dims: number[]) {
        this.type = type
        this.data = data
        this.dims = dims
      }
    },
    InferenceSession: {
      create: async () => ({
        inputNames: ['input'],
        run: async () => outputs
      })
    }
  })

  // 3-float class logits fall back to heuristic signals
  const model3 = await tryLoadOnnxModel('/models/content.onnx', {
    navigator: { ml: { createContext: async () => ({}) } },
    probeFetch: async () => new Response(null, { status: 200 }),
    loadOrt: async () => makeMockOrt({ logits: { data: new Float32Array([0.1, 0.9, 0.05]) } })
  })
  assert.ok(model3 !== null)
  assert.equal(model3.backend, 'webnn-npu')
  const frame = fill(32, 18, (_x, y) => y < 3 || y > 14 ? [0, 0, 0] : [180, 40, 40])
  const res3 = await model3.analyze?.(frame, 32, 18)
  assert.equal(res3?.kind, 'film')
  assert.ok((res3?.signals.trueLetterboxScore ?? 0) >= 0.5)
  assert.ok((res3?.latencyMs ?? -1) >= 0)

  // 6-float combined output supplies signals directly
  const model6 = await tryLoadOnnxModel('/models/content.onnx', {
    navigator: {},
    probeFetch: async () => new Response(null, { status: 200 }),
    loadOrt: async () => makeMockOrt({ output: { data: new Float32Array([0.9, 0.1, 0.0, 0.85, 0.25, 0.7]) } })
  })
  assert.ok(model6 !== null)
  assert.equal(model6.backend, 'wasm')
  const res6 = await model6.analyze?.(frame, 32, 18)
  assert.equal(res6?.kind, 'game')
  assert.ok(Math.abs((res6?.signals.subtitleHudScore ?? 0) - 0.85) < 1e-5)
  assert.ok(Math.abs((res6?.signals.trueLetterboxScore ?? 0) - 0.25) < 1e-5)
  assert.ok(Math.abs((res6?.signals.flashScore ?? 0) - 0.7) < 1e-5)

  // Secondary 'signals' tensor output
  const modelDual = await tryLoadOnnxModel('/models/content.onnx', {
    navigator: {},
    probeFetch: async () => new Response(null, { status: 200 }),
    loadOrt: async () => makeMockOrt({
      logits: { data: new Float32Array([0.05, 0.1, 0.95]) },
      signals: { data: new Float32Array([0.62, 0.12, 0.34]) }
    })
  })
  assert.ok(modelDual !== null)
  const resDual = await modelDual.analyze?.(frame, 32, 18)
  assert.equal(resDual?.kind, 'browser-desktop')
  assert.ok(Math.abs((resDual?.signals.subtitleHudScore ?? 0) - 0.62) < 1e-5)
  assert.ok(Math.abs((resDual?.signals.trueLetterboxScore ?? 0) - 0.12) < 1e-5)
  assert.ok(Math.abs((resDual?.signals.flashScore ?? 0) - 0.34) < 1e-5)
})
