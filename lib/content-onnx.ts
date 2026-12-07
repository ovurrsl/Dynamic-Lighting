import type { ContentModel } from '#lib/content-class'
import { isContentKind } from '#lib/content-class'
import { selectInferenceOrder, type OnnxBackend } from '#lib/content-policy'

/**
 * Optional ONNX backend. Imported only after `/models/content.onnx` exists.
 * `onnxruntime-web` is MIT. The weights are not in this repo.
 *
 * Inference order defaults to WebNN (`deviceType: 'npu'`) -> WASM/CPU so GPU
 * load stays ~0%. WebGPU inference is opt-in only via `allowWebGpu: true`.
 */

const INPUT = 32 * 18

export interface NavigatorMlLike {
  ml?: {
    createContext?: (options: { deviceType: 'npu' | 'gpu' | 'cpu' }) => Promise<unknown>
  }
}

export interface OnnxLoadOptions {
  allowWebGpu?: boolean
  isTesla?: boolean
  navigator?: NavigatorMlLike
}

export async function probeWebNnNpu (
  nav: NavigatorMlLike | undefined = (globalThis as { navigator?: NavigatorMlLike }).navigator
): Promise<boolean> {
  const createContext = nav?.ml?.createContext
  if (typeof createContext !== 'function') return false
  try {
    const context = await createContext.call(nav?.ml, { deviceType: 'npu' })
    return context !== null && context !== undefined
  } catch {
    return false
  }
}

function downscale (rgba: Uint8ClampedArray, width: number, height: number): Float32Array {
  const out = new Float32Array(3 * INPUT)
  for (let y = 0; y < 18; y++) {
    for (let x = 0; x < 32; x++) {
      const sx = Math.min(width - 1, Math.floor((x + 0.5) * width / 32))
      const sy = Math.min(height - 1, Math.floor((y + 0.5) * height / 18))
      const i = (sy * width + sx) * 4
      const o = y * 32 + x
      out[o] = (rgba[i] ?? 0) / 255
      out[INPUT + o] = (rgba[i + 1] ?? 0) / 255
      out[2 * INPUT + o] = (rgba[i + 2] ?? 0) / 255
    }
  }
  return out
}

function executionProvidersFor (backend: OnnxBackend): unknown[] {
  if (backend === 'webnn-npu') {
    return [{ name: 'webnn', deviceType: 'npu' }]
  }
  return [backend]
}

export async function tryLoadOnnxModel (
  url = '/models/content.onnx',
  options: OnnxLoadOptions = {}
): Promise<ContentModel | null> {
  const probe = await fetch(url, { method: 'HEAD' }).catch(() => null)
  if (probe === null || !probe.ok) return null
  const ort = await import('onnxruntime-web')
  const order = selectInferenceOrder(options)

  for (const backend of order) {
    if (backend === 'webnn-npu') {
      const hasNpu = await probeWebNnNpu(options.navigator)
      if (!hasNpu) continue
    }
    try {
      const session = await ort.InferenceSession.create(url, {
        executionProviders: executionProvidersFor(backend) as never
      })
      const inputName = session.inputNames[0]
      if (inputName === undefined) continue
      return {
        backend,
        async classify (rgba, width, height) {
          const tensor = new ort.Tensor('float32', downscale(rgba, width, height), [1, 3, 18, 32])
          const outputs = await session.run({ [inputName]: tensor })
          const first = Object.values(outputs)[0]
          if (first === undefined) return 'browser-desktop'
          const data = first.data
          if (typeof data === 'string') return isContentKind(data) ? data : 'browser-desktop'
          const scores = Array.from(data as ArrayLike<number>)
          let best = 0
          for (let i = 1; i < scores.length; i++) {
            if ((scores[i] ?? 0) > (scores[best] ?? 0)) best = i
          }
          return (['game', 'film', 'browser-desktop'] as const)[best] ?? 'browser-desktop'
        }
      }
    } catch {
      // Try the next execution provider.
    }
  }
  return null
}
