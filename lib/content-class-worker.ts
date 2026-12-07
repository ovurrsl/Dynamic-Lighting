import {
  analyzeScene,
  heuristicModel,
  type ContentAnalysis,
  type ContentModel,
  type SceneSignals
} from '#lib/content-class'
import type { InferenceBackend } from '#lib/content-policy'
import {
  createWebNnNpuModel,
  probeWebNnNpuDetailed,
  type WebNnProbeReason
} from '#lib/content-webnn'

/**
 * Classifies a downscaled frame off the page thread. Prefers ONNX WebNN NPU
 * (when `/models/content.onnx` exists), otherwise zero-download native WebNN
 * `MLGraphBuilder` on NPU, otherwise ONNX WASM / local heuristic so discrete GPU
 * load stays ~0% unless WebGPU is explicitly opted in.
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
let npuReason: WebNnProbeReason = 'no-api'
let npuDetail = ''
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
      let nextReason: WebNnProbeReason = 'disabled-device'
      let nextDetail = ''
      let nextBackend: InferenceBackend = 'heuristic'
      let model: ContentModel | null = null

      try {
        const probe = isTesla
          ? { available: false, reason: 'disabled-device' as const, detail: 'Bu cihazda NPU devre dışı.' }
          : await probeWebNnNpuDetailed()
        nextNpu = probe.available
        nextReason = probe.reason
        nextDetail = probe.detail

        const mod = await import('./content-onnx')
        model = await mod.tryLoadOnnxModel('/models/content.onnx', {
          allowWebGpu,
          isTesla
        })

        if (model === null && !isTesla && probe.available) {
          model = await createWebNnNpuModel()
        }
      } catch {
        model = null
      }

      const nextAnalyze = model !== null
        ? async (
          rgba: Uint8ClampedArray,
          width: number,
          height: number,
          prevLuma?: number
        ): Promise<ContentAnalysis> => {
          if (model!.analyze !== undefined) {
            return model!.analyze(rgba, width, height, prevLuma)
          }
          const tStart = nowMs()
          const kind = await model!.classify(rgba, width, height)
          const fallback = analyzeScene(rgba, width, height, prevLuma)
          return {
            kind,
            signals: fallback.signals,
            latencyMs: Math.max(0, nowMs() - tStart),
            ...(fallback.meanLuma === undefined ? {} : { meanLuma: fallback.meanLuma })
          }
        }
        : async (
          rgba: Uint8ClampedArray,
          width: number,
          height: number,
          prevLuma?: number
        ): Promise<ContentAnalysis> =>
          defaultHeuristic.analyze !== undefined
            ? defaultHeuristic.analyze(rgba, width, height, prevLuma)
            : analyzeScene(rgba, width, height, prevLuma)

      if (model !== null) {
        nextBackend = model.backend
      }

      if (seq !== initSeq) return
      analyzeFn = nextAnalyze
      backend = nextBackend
      npuAvailable = nextNpu
      npuReason = nextReason
      npuDetail = nextDetail
      lastLuma = undefined
      const latencyMs = Math.max(0, nowMs() - t0)
      scope.postMessage({
        type: 'ready',
        backend,
        npuAvailable,
        npuReason,
        npuDetail,
        latencyMs
      })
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
        npuReason,
        npuDetail,
        latencyMs: analysis.latencyMs
      })
    })
  }
}
