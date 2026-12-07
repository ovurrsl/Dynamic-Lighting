import { heuristicModel, type ContentKind } from '#lib/content-class'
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

let classify: (rgba: Uint8ClampedArray, width: number, height: number) => Promise<ContentKind> =
  heuristicModel().classify.bind(heuristicModel())
let backend: InferenceBackend = 'heuristic'
let npuAvailable = false
let initSeq = 0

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
    void (async () => {
      let nextNpu = false
      let nextBackend: InferenceBackend = 'heuristic'
      let nextClassify = heuristicModel().classify.bind(heuristicModel())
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
          nextClassify = (rgba, width, height) => model.classify(rgba, width, height)
          nextBackend = model.backend
        }
      } catch {
        nextBackend = 'heuristic'
      }
      if (seq !== initSeq) return
      classify = nextClassify
      backend = nextBackend
      npuAvailable = nextNpu
      scope.postMessage({ type: 'ready', backend, npuAvailable })
    })()
    return
  }
  if (data.type === 'frame' && data.rgba !== undefined && data.width !== undefined && data.height !== undefined) {
    const rgba = new Uint8ClampedArray(data.rgba)
    void classify(rgba, data.width, data.height).then((kind) => {
      scope.postMessage({ type: 'class', kind, backend, npuAvailable })
    })
  }
}
