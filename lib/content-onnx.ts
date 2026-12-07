import {
  analyzeScene,
  isContentKind,
  type ContentAnalysis,
  type ContentKind,
  type ContentModel,
  type SceneSignals
} from '#lib/content-class'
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

export interface OnnxTensorLike {
  readonly data: ArrayLike<number> | string
}

export interface OnnxSessionLike {
  readonly inputNames: readonly string[]
  run (feeds: Record<string, unknown>): Promise<Record<string, OnnxTensorLike | undefined>>
}

export interface OnnxRuntimeLike {
  Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => unknown
  InferenceSession: {
    create (url: string, options: { executionProviders: unknown[] }): Promise<OnnxSessionLike>
  }
}

export interface OnnxLoadOptions {
  allowWebGpu?: boolean
  isTesla?: boolean
  navigator?: NavigatorMlLike
  /** Optional test/diagnostic seam to inject a mock `onnxruntime-web` module. */
  loadOrt?: () => Promise<OnnxRuntimeLike>
  /** Optional test seam to override `/models/content.onnx` HEAD probe. */
  probeFetch?: typeof fetch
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

function clamp01Local (v: number): number {
  return !Number.isFinite(v) ? 0 : v < 0 ? 0 : v > 1 ? 1 : v
}

function isSameOriginModelUrl (url: string): boolean {
  if (url.startsWith('/') && !url.startsWith('//')) return true
  try {
    const origin = (globalThis as { location?: { origin?: string } }).location?.origin
    if (origin !== undefined) {
      const parsed = new URL(url, origin)
      return parsed.origin === origin
    }
  } catch {
    return false
  }
  return false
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

function nowMs (): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

function decodeKindFromLogits (scores: ArrayLike<number>): ContentKind {
  let best = 0
  const limit = Math.min(3, scores.length)
  for (let i = 1; i < limit; i++) {
    if ((scores[i] ?? -Infinity) > (scores[best] ?? -Infinity)) best = i
  }
  return (['game', 'film', 'browser-desktop'] as const)[best] ?? 'browser-desktop'
}

function parseModelOutputs (
  outputs: Record<string, OnnxTensorLike | undefined>,
  fallbackSignals: SceneSignals
): { kind: ContentKind; signals: SceneSignals } {
  const entries = Object.entries(outputs)
  const primary = outputs.logits ?? outputs.output ?? entries[0]?.[1]
  if (primary === undefined) {
    return { kind: 'browser-desktop', signals: fallbackSignals }
  }

  let kind: ContentKind
  let signals: SceneSignals = fallbackSignals

  if (typeof primary.data === 'string') {
    kind = isContentKind(primary.data) ? primary.data : 'browser-desktop'
  } else {
    const scores = Array.from(primary.data)
    kind = decodeKindFromLogits(scores)
    if (scores.length >= 6) {
      signals = {
        subtitleHudScore: clamp01Local(scores[3] ?? 0),
        trueLetterboxScore: clamp01Local(scores[4] ?? 0),
        flashScore: clamp01Local(scores[5] ?? 0)
      }
      return { kind, signals }
    }
  }

  const secondary = outputs.signals ?? (entries.length > 1 ? entries[1]?.[1] : undefined)
  if (secondary !== undefined && typeof secondary.data !== 'string' && secondary.data.length >= 3) {
    signals = {
      subtitleHudScore: clamp01Local(secondary.data[0] ?? 0),
      trueLetterboxScore: clamp01Local(secondary.data[1] ?? 0),
      flashScore: clamp01Local(secondary.data[2] ?? 0)
    }
  }

  return { kind, signals }
}

export async function tryLoadOnnxModel (
  url = '/models/content.onnx',
  options: OnnxLoadOptions = {}
): Promise<ContentModel | null> {
  if (!isSameOriginModelUrl(url)) return null
  const fetchFn = options.probeFetch ?? globalThis.fetch
  if (typeof fetchFn !== 'function') return null
  const probe = await fetchFn(url, { method: 'HEAD' }).catch(() => null)
  if (probe === null || !probe.ok) return null

  const ort = options.loadOrt !== undefined
    ? await options.loadOrt()
    : (await import('onnxruntime-web')) as unknown as OnnxRuntimeLike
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

      const analyze = async (
        rgba: Uint8ClampedArray,
        width: number,
        height: number,
        prevLuma?: number
      ): Promise<ContentAnalysis> => {
        const t0 = nowMs()
        const tensor = new ort.Tensor('float32', downscale(rgba, width, height), [1, 3, 18, 32])
        const outputs = await session.run({ [inputName]: tensor })
        const fallback = analyzeScene(rgba, width, height, prevLuma)
        const { kind, signals } = parseModelOutputs(outputs, fallback.signals)
        const latencyMs = Math.max(0, nowMs() - t0)
        return {
          kind,
          signals,
          latencyMs,
          meanLuma: fallback.meanLuma
        }
      }

      return {
        backend,
        analyze,
        async classify (rgba, width, height) {
          const result = await analyze(rgba, width, height)
          return result.kind
        }
      }
    } catch {
      // Try the next execution provider.
    }
  }
  return null
}
