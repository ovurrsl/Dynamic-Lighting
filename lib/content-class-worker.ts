import {
  analyzeScene,
  heuristicModel,
  type ContentAnalysis,
  type SceneSignals
} from '#lib/content-class'
import type { InferenceBackend } from '#lib/content-policy'

/**
 * Classifies a downscaled frame off the page thread. Prefers WebNN NPU then
 * WASM when `/models/content.onnx` exists; otherwise falls back to the local
 * heuristic so GPU load stays ~0% unless WebGPU is explicitly opted in.
 */

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent) => void) | null
  postMessage: (message: unknown) => void
}

const defaultHeuristic = heuristicModel()
let analyzeFn: (
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  prevLuma?: number
) => Promise<ContentAnalysis> = async (rgba, width, height, prevLuma) =>
  analyzeScene(rgba, width, height, prevLuma)

let backend: InferenceBackend = 'heuristic'
let npuAvailable = false
let lastLuma: number | undefined
let initSeq = 0

function nowMs (): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

scope.onmessage = (event: MessageEvent) => {
  const data = event.data as {
    type?: string
    rgba?: ArrayBuffer
    width?: number
    height?: number
    allowWebGpu?: boolean
    isTesla?: boolean
  }
  if (data.type === 'init') {
    const seq = ++initSeq
    const allowWebGpu = data.allowWebGpu === true
    const isTesla = data.isTesla === true
    const t0 = nowMs()
    void (async () => {
      let nextNpu = false
      let nextBackend: InferenceBackend = 'heuristic'
      let nextAnalyze = async (
        rgba: Uint8ClampedArray,
        width: number,
        height: number,
        prevLuma?: number
      ): Promise<ContentAnalysis> => analyzeScene(rgba, width, height, prevLuma)

      try {
        const mod = await import('./content-onnx')
        if (!isTesla) {
          nextNpu = await mod.probeWebNnNpu()
        }
        const model = await mod.tryLoadOnnxModel('/models/content.onnx', {
          allowWebGpu,
          isTesla
        })
        if (model !== null) {
          nextBackend = model.backend
          nextAnalyze = async (rgba, width, height, prevLuma) => {
            if (model.analyze !== undefined) {
              return model.analyze(rgba, width, height, prevLuma)
            }
            const tStart = nowMs()
            const kind = await model.classify(rgba, width, height)
            const fallback = analyzeScene(rgba, width, height, prevLuma)
            return {
              kind,
              signals: fallback.signals,
              latencyMs: Math.max(0, nowMs() - tStart),
              meanLuma: fallback.meanLuma
            }
          }
        } else {
          nextAnalyze = async (rgba, width, height, prevLuma) =>
            defaultHeuristic.analyze !== undefined
              ? defaultHeuristic.analyze(rgba, width, height, prevLuma)
              : analyzeScene(rgba, width, height, prevLuma)
        }
      } catch {
        nextBackend = 'heuristic'
      }
      if (seq !== initSeq) return
      analyzeFn = nextAnalyze
      backend = nextBackend
      npuAvailable = nextNpu
      lastLuma = undefined
      const latencyMs = Math.max(0, nowMs() - t0)
      scope.postMessage({ type: 'ready', backend, npuAvailable, latencyMs })
    })()
    return
  }
  if (data.type === 'frame' && data.rgba !== undefined && data.width !== undefined && data.height !== undefined) {
    const rgba = new Uint8ClampedArray(data.rgba)
    void analyzeFn(rgba, data.width, data.height, lastLuma).then((analysis) => {
      if (analysis.meanLuma !== undefined) {
        lastLuma = analysis.meanLuma
      }
      const signals: SceneSignals = analysis.signals
      scope.postMessage({
        type: 'class',
        kind: analysis.kind,
        signals,
        backend,
        npuAvailable,
        latencyMs: analysis.latencyMs
      })
    })
  }
}
