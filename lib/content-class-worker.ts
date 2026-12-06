import { heuristicModel, type ContentKind } from '#lib/content-class'

/**
 * Classifies a downscaled frame off the page thread. ONNX loads only when
 * the model file is present; otherwise the heuristic answers.
 */

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent) => void) | null
  postMessage: (message: unknown) => void
}

let classify: (rgba: Uint8ClampedArray, width: number, height: number) => Promise<ContentKind> =
  heuristicModel().classify.bind(heuristicModel())
let backend: 'heuristic' | 'webgpu' | 'wasm' = 'heuristic'

scope.onmessage = (event: MessageEvent) => {
  const data = event.data as { type?: string, rgba?: ArrayBuffer, width?: number, height?: number }
  if (data.type === 'init') {
    void (async () => {
      try {
        const mod = await import('./content-onnx')
        const model = await mod.tryLoadOnnxModel()
        if (model !== null) {
          classify = (rgba, width, height) => model.classify(rgba, width, height)
          backend = model.backend === 'heuristic' ? 'heuristic' : model.backend
        }
      } catch {
        backend = 'heuristic'
      }
      scope.postMessage({ type: 'ready', backend })
    })()
    return
  }
  if (data.type === 'frame' && data.rgba !== undefined && data.width !== undefined && data.height !== undefined) {
    const rgba = new Uint8ClampedArray(data.rgba)
    void classify(rgba, data.width, data.height).then((kind) => {
      scope.postMessage({ type: 'class', kind, backend })
    })
  }
}
