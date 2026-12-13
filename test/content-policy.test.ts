import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { createBrowserCapturePipeline } from '#lib/browser-capture'
import { analyzeScene } from '#lib/content-class'
import { probeWebNnNpu } from '#lib/content-onnx'
import {
  CONTENT_POLICY_PRESETS,
  applyContentPolicy,
  formatInferenceBackendLabel,
  recommendedWorkerConcurrency,
  resolveEffectiveContentKind,
  selectInferenceOrder,
  shouldSnapOnSceneCut
} from '#lib/content-policy'
import { DEFAULT_ENGINE_CONFIG, parseEngineConfig } from '#lib/engine/config'

test('selectInferenceOrder puts WebNN NPU before WASM and keeps WebGPU opt-in only', () => {
  assert.deepEqual(selectInferenceOrder(), ['webnn-npu', 'wasm'])
  assert.deepEqual(selectInferenceOrder({ allowWebGpu: false }), ['webnn-npu', 'wasm'])
  assert.deepEqual(selectInferenceOrder({ allowWebGpu: true }), ['webnn-npu', 'wasm', 'webgpu'])
  assert.deepEqual(selectInferenceOrder({ isTesla: true }), ['wasm'])
  assert.deepEqual(selectInferenceOrder({ isTesla: true, allowWebGpu: true }), ['wasm', 'webgpu'])
})

test('resolveEffectiveContentKind ensures manual selection overrides detection and off disables', () => {
  assert.equal(resolveEffectiveContentKind('off', 'game'), null)
  assert.equal(resolveEffectiveContentKind('auto', 'film'), 'film')
  assert.equal(resolveEffectiveContentKind('auto', null), null)
  assert.equal(resolveEffectiveContentKind('game', 'film'), 'game')
  assert.equal(resolveEffectiveContentKind('browser-desktop', 'game'), 'browser-desktop')
})

test('applyContentPolicy tunes smoothing, border, and saturation without mutating layout or colorOrder', () => {
  assert.equal(applyContentPolicy(DEFAULT_ENGINE_CONFIG, null), DEFAULT_ENGINE_CONFIG)

  for (const kind of ['game', 'film', 'browser-desktop'] as const) {
    const tuned = applyContentPolicy(DEFAULT_ENGINE_CONFIG, kind)
    const preset = CONTENT_POLICY_PRESETS[kind]
    assert.deepEqual(tuned.layout, DEFAULT_ENGINE_CONFIG.layout)
    assert.deepEqual(tuned.colorOrder, DEFAULT_ENGINE_CONFIG.colorOrder)
    assert.deepEqual(tuned.blacklist, DEFAULT_ENGINE_CONFIG.blacklist)
    assert.equal(tuned.smoothing?.mode, preset.smoothing.mode)
    assert.equal(tuned.border?.enabled, preset.borderEnabled)
    assert.equal(tuned.adjustment?.saturationGain, preset.saturationGain)
    assert.equal(tuned.adjustment?.backlightThreshold, preset.backlightThreshold)
    assert.equal(tuned.adjustment?.backlightColored, preset.backlightColored)

    const parsed = parseEngineConfig(tuned)
    const pipeline = createBrowserCapturePipeline(parsed, () => 0)
    assert.equal(pipeline.leds, 108)
  }
})

test('probeWebNnNpu requests deviceType npu and handles missing or rejected contexts safely', async () => {
  assert.equal(await probeWebNnNpu({}), false)
  assert.equal(
    await probeWebNnNpu({
      ml: { createContext: async () => { throw new Error('npu unavailable') } }
    }),
    false
  )
  let requested: string | null = null
  const ok = await probeWebNnNpu({
    ml: {
      createContext: async (opts) => {
        requested = opts.deviceType
        return {}
      }
    }
  })
  assert.equal(ok, true)
  assert.equal(requested, 'npu')
})

test('recommendedWorkerConcurrency bounds classifier workers conservatively', () => {
  assert.equal(recommendedWorkerConcurrency(undefined), 1)
  assert.equal(recommendedWorkerConcurrency(4), 1)
  assert.equal(recommendedWorkerConcurrency(24), 2)
})

test('classifier and ONNX loader never upload frames over the network', () => {
  const onnxSrc = readFileSync(new URL('../lib/content-onnx.ts', import.meta.url), 'utf8')
  const workerSrc = readFileSync(new URL('../lib/content-class-worker.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(onnxSrc, /\b(?:POST|PUT)\b|sendBeacon|WebSocket/)
  assert.doesNotMatch(workerSrc, /fetch\(|sendBeacon|WebSocket/i)
})

test('formatInferenceBackendLabel maps heuristic to sezgisel and keeps NPU/WASM tokens exact', () => {
  assert.equal(formatInferenceBackendLabel('heuristic'), 'sezgisel')
  assert.equal(formatInferenceBackendLabel('webnn-npu'), 'webnn-npu')
  assert.equal(formatInferenceBackendLabel('wasm'), 'wasm')
  assert.equal(formatInferenceBackendLabel('webgpu'), 'webgpu')
})

test('analyzeScene and shouldSnapOnSceneCut distinguish slow pans from hard scene cuts', () => {
  const bright = new Uint8ClampedArray(16 * 12 * 4).fill(240)
  const slowPan = analyzeScene(bright, 16, 12, 0.85)
  assert.equal(slowPan.signals.sceneCutScore, 0)
  assert.equal(shouldSnapOnSceneCut(slowPan.signals), false)

  const hardCut = analyzeScene(bright, 16, 12, 0.05)
  assert.ok((hardCut.signals.sceneCutScore ?? 0) >= 0.9)
  assert.equal(shouldSnapOnSceneCut(hardCut.signals), true)
  assert.equal(shouldSnapOnSceneCut(null), false)
})
