import {
  analyzeScene,
  type ContentAnalysis,
  type ContentKind,
  type ContentModel,
  type SceneSignals
} from '#lib/content-class'

/**
 * Native zero-download WebNN `MLGraphBuilder` scene classifier targeting
 * `deviceType: 'npu'` (e.g., Intel Core Ultra AI Boost) without touching the
 * discrete GPU or requiring an external `.onnx` file.
 */

export type WebNnDeviceType = 'npu' | 'gpu' | 'cpu'

export type WebNnProbeReason = 'ready' | 'no-api' | 'context-rejected' | 'disabled-device'

export interface WebNnProbeResult {
  readonly available: boolean
  readonly reason: WebNnProbeReason
  readonly detail: string
}

export interface WebNnDeviceBenchmarkResult {
  readonly deviceType: WebNnDeviceType
  readonly available: boolean
  readonly reason: WebNnProbeReason
  readonly detail: string
  readonly latencyMs: number | null
  readonly iterations: number
  readonly supportedOps: readonly string[]
}

export interface MlOperandLike {
  readonly kind?: string
}

export interface MlTensorDescriptorLike {
  readonly dataType: 'float32'
  readonly shape: readonly number[]
  readonly writable?: boolean
  readonly readable?: boolean
}

export interface MlGraphBuilderLike {
  input (name: string, desc: MlTensorDescriptorLike): MlOperandLike
  constant (desc: MlTensorDescriptorLike, buffer: ArrayBufferView): MlOperandLike
  matmul (a: MlOperandLike, b: MlOperandLike): MlOperandLike
  add (a: MlOperandLike, b: MlOperandLike): MlOperandLike
  build (outputs: Record<string, MlOperandLike>): Promise<unknown>
}

export type MlGraphBuilderCtorLike = new (context: MlContextLike) => MlGraphBuilderLike

export interface MlContextLike {
  createTensor? (desc: MlTensorDescriptorLike): Promise<unknown>
  writeTensor? (tensor: unknown, data: ArrayBufferView): void
  dispatch? (graph: unknown, inputs: Record<string, unknown>, outputs: Record<string, unknown>): void
  readTensor? (tensor: unknown): Promise<ArrayBuffer>
  compute? (
    graph: unknown,
    inputs: Record<string, ArrayBufferView>,
    outputs: Record<string, ArrayBufferView>
  ): Promise<{ outputs?: Record<string, Float32Array> } | Record<string, Float32Array>>
  opSupportLimits?: () => Record<string, unknown>
  destroy?: () => void
}

export interface NavigatorWebNnLike {
  ml?: {
    createContext?: (options: { deviceType: 'npu' | 'gpu' | 'cpu' }) => Promise<unknown>
  }
}

export const WEBNN_FLAG_HINT =
  'Tarayıcıda WebNN (navigator.ml) kapalı. Chrome/Edge adres çubuğunda chrome://flags/#web-machine-learning-neural-network bayrağını etkinleştirip tarayıcıyı yeniden başlatın.'

function clamp01 (v: number): number {
  return !Number.isFinite(v) ? 0 : v < 0 ? 0 : v > 1 ? 1 : v
}

function nowMs (): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

/**
 * Probes WebNN `deviceType: 'npu'` availability and returns an actionable
 * reason/message when unavailable (e.g., Chrome/Edge flag disabled).
 */
export async function probeWebNnNpuDetailed (
  nav: NavigatorWebNnLike | undefined = (globalThis as { navigator?: NavigatorWebNnLike }).navigator
): Promise<WebNnProbeResult> {
  const createContext = nav?.ml?.createContext
  if (typeof createContext !== 'function') {
    return {
      available: false,
      reason: 'no-api',
      detail: WEBNN_FLAG_HINT
    }
  }
  try {
    const context = await createContext.call(nav?.ml, { deviceType: 'npu' })
    if (context === null || context === undefined) {
      return {
        available: false,
        reason: 'disabled-device',
        detail: 'WebNN NPU bağlamı boş döndü; aygıt veya NPU sürücüsü etkin olmayabilir.'
      }
    }
    return {
      available: true,
      reason: 'ready',
      detail: 'WebNN NPU bağlamı hazır.'
    }
  } catch (error) {
    return {
      available: false,
      reason: 'context-rejected',
      detail: error instanceof Error ? error.message : String(error)
    }
  }
}

function extractFrameSatAndEnergy (rgba: Uint8ClampedArray): { meanSat: number; colorEnergy: number } {
  let sat = 0
  let energy = 0
  let n = 0
  for (let i = 0; i + 2 < rgba.length; i += 16) {
    const r = rgba[i] ?? 0
    const g = rgba[i + 1] ?? 0
    const b = rgba[i + 2] ?? 0
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    sat += (max - min) / 255
    energy += (Math.abs(r - g) + Math.abs(g - b)) / 510
    n++
  }
  if (n === 0) return { meanSat: 0, colorEnergy: 0 }
  return {
    meanSat: clamp01(sat / n),
    colorEnergy: clamp01(energy / n)
  }
}

/**
 * Extracts 6 normalized `[0..1]` scene features for native WebNN inference:
 * `[meanLuma, meanSaturation, colorEnergy, subtitleHudScore, trueLetterboxScore, flashScore]`.
 */
export function extractSceneFeatures (
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  prevLuma?: number
): Float32Array {
  const analysis = analyzeScene(rgba, width, height, prevLuma)
  const { meanSat, colorEnergy } = extractFrameSatAndEnergy(rgba)
  return new Float32Array([
    clamp01(analysis.meanLuma ?? 0),
    meanSat,
    colorEnergy,
    clamp01(analysis.signals.subtitleHudScore),
    clamp01(analysis.signals.trueLetterboxScore),
    clamp01(analysis.signals.flashScore)
  ])
}

// Column-major weights W[row * 6 + col] for matmul([1, 6], [6, 6]):
// Output columns: [game, film, browser-desktop, subtitleHud, trueLetterbox, flash]
const NPU_SCENE_WEIGHTS = new Float32Array([
  // row 0: meanLuma
  0.15, 0.30, 0.10, 0, 0, 0,
  // row 1: meanSaturation
  1.60, 0.05, -1.10, 0, 0, 0,
  // row 2: colorEnergy
  1.80, -0.50, -0.90, 0, 0, 0,
  // row 3: subtitleHudScore
  0, 0, 0, 1.0, 0, 0,
  // row 4: trueLetterboxScore
  -0.80, 2.20, -1.40, 0, 1.0, 0,
  // row 5: flashScore
  0, 0, 0, 0, 0, 1.0
])

const NPU_SCENE_BIAS = new Float32Array([-0.55, -0.40, 0.45, 0, 0, 0])

function decodeOutputKind (scores: Float32Array): ContentKind {
  const kinds: readonly ContentKind[] = ['game', 'film', 'browser-desktop']
  let best = 0
  for (let i = 1; i < 3; i++) {
    if ((scores[i] ?? -Infinity) > (scores[best] ?? -Infinity)) best = i
  }
  return kinds[best] ?? 'browser-desktop'
}

function decodeOutputSignals (scores: Float32Array, fallback: SceneSignals): SceneSignals {
  if (scores.length < 6) return fallback
  return {
    subtitleHudScore: clamp01(scores[3] ?? fallback.subtitleHudScore),
    trueLetterboxScore: clamp01(scores[4] ?? fallback.trueLetterboxScore),
    flashScore: clamp01(scores[5] ?? fallback.flashScore),
    ...(fallback.sceneCutScore === undefined ? {} : { sceneCutScore: clamp01(fallback.sceneCutScore) })
  }
}

/**
 * Builds and compiles a lightweight zero-download WebNN `MLGraphBuilder` scene
 * model directly on `deviceType: 'npu'`. Returns `null` when WebNN or NPU is
 * unavailable or fails graph compilation.
 */
export async function createWebNnNpuModel (
  nav: NavigatorWebNnLike | undefined = (globalThis as { navigator?: NavigatorWebNnLike }).navigator,
  GraphBuilderCtor: MlGraphBuilderCtorLike | undefined = (
    globalThis as { MLGraphBuilder?: MlGraphBuilderCtorLike }
  ).MLGraphBuilder
): Promise<ContentModel | null> {
  const createContext = nav?.ml?.createContext
  if (typeof createContext !== 'function' || typeof GraphBuilderCtor !== 'function') {
    return null
  }

  let context: MlContextLike | null | undefined
  try {
    context = (await createContext.call(nav?.ml, { deviceType: 'npu' })) as MlContextLike | null | undefined
  } catch {
    return null
  }
  if (context === null || context === undefined) return null

  const canDispatch =
    typeof context.createTensor === 'function' &&
    typeof context.writeTensor === 'function' &&
    typeof context.dispatch === 'function' &&
    typeof context.readTensor === 'function'
  const canCompute = typeof context.compute === 'function'
  if (!canDispatch && !canCompute) return null

  try {
    const builder = new GraphBuilderCtor(context)
    const input = builder.input('input', { dataType: 'float32', shape: [1, 6] })
    const weights = builder.constant({ dataType: 'float32', shape: [6, 6] }, NPU_SCENE_WEIGHTS)
    const bias = builder.constant({ dataType: 'float32', shape: [1, 6] }, NPU_SCENE_BIAS)
    const mm = builder.matmul(input, weights)
    const out = builder.add(mm, bias)
    const graph = await builder.build({ output: out })

    const inputTensor = canDispatch
      ? await context.createTensor!({ dataType: 'float32', shape: [1, 6], writable: true })
      : null
    const outputTensor = canDispatch
      ? await context.createTensor!({ dataType: 'float32', shape: [1, 6], readable: true })
      : null

    let queue = Promise.resolve<void>(undefined)

    const runGraph = (features: Float32Array): Promise<Float32Array> => {
      const task = queue.then(async () => {
        if (canDispatch && inputTensor !== null && outputTensor !== null) {
          context!.writeTensor!(inputTensor, features)
          context!.dispatch!(graph, { input: inputTensor }, { output: outputTensor })
          const raw = await context!.readTensor!(outputTensor)
          return new Float32Array(raw)
        }
        const outBuf = new Float32Array(6)
        const computed = await context!.compute!(graph, { input: features }, { output: outBuf })
        const maybeNamed = (computed as { outputs?: Record<string, Float32Array> })?.outputs?.output
        const maybeDirect = (computed as Record<string, Float32Array>)?.output
        return maybeNamed ?? maybeDirect ?? outBuf
      })
      queue = task.then(() => undefined, () => undefined)
      return task
    }

    const analyze = async (
      rgba: Uint8ClampedArray,
      width: number,
      height: number,
      prevLuma?: number
    ): Promise<ContentAnalysis> => {
      const t0 = nowMs()
      const base = analyzeScene(rgba, width, height, prevLuma)
      const { meanSat, colorEnergy } = extractFrameSatAndEnergy(rgba)
      const features = new Float32Array([
        clamp01(base.meanLuma ?? 0),
        meanSat,
        colorEnergy,
        clamp01(base.signals.subtitleHudScore),
        clamp01(base.signals.trueLetterboxScore),
        clamp01(base.signals.flashScore)
      ])
      const scores = await runGraph(features)
      const latencyMs = Math.max(0, nowMs() - t0)
      return {
        kind: decodeOutputKind(scores),
        signals: decodeOutputSignals(scores, base.signals),
        latencyMs,
        ...(base.meanLuma === undefined ? {} : { meanLuma: base.meanLuma })
      }
    }

    return {
      backend: 'webnn-npu',
      analyze,
      async classify (rgba, width, height): Promise<ContentKind> {
        const res = await analyze(rgba, width, height)
        return res.kind
      }
    }
  } catch {
    context.destroy?.()
    return null
  }
}

const BENCHMARK_DEVICES: readonly WebNnDeviceType[] = ['npu', 'gpu', 'cpu']
const KEY_WEBNN_OPS = ['matmul', 'add', 'conv2d', 'gemm', 'relu', 'softmax', 'averagePool2d'] as const

function extractSupportedOps (context: MlContextLike): readonly string[] {
  if (typeof context.opSupportLimits !== 'function') return []
  try {
    const limits = context.opSupportLimits()
    if (limits === null || typeof limits !== 'object') return []
    const present = KEY_WEBNN_OPS.filter((op) => limits[op] !== undefined)
    return present
  } catch {
    return []
  }
}

export interface WebNnBenchmarkOptions {
  readonly devices?: readonly WebNnDeviceType[]
  readonly iterations?: number
  readonly navigator?: NavigatorWebNnLike
  readonly GraphBuilderCtor?: MlGraphBuilderCtorLike
}

/**
 * Benchmarks WebNN `npu`, `gpu`, and `cpu` contexts sequentially using the
 * lightweight 1x6 -> 1x6 scene graph and reports average latency (ms) plus
 * supported key operators from `context.opSupportLimits()`.
 */
export async function benchmarkWebNnDevices (
  options: WebNnBenchmarkOptions = {}
): Promise<readonly WebNnDeviceBenchmarkResult[]> {
  const devices = options.devices ?? BENCHMARK_DEVICES
  const iterations = Math.max(1, Math.min(50, Math.floor(options.iterations ?? 10)))
  const nav = options.navigator ?? (globalThis as { navigator?: NavigatorWebNnLike }).navigator
  const GraphBuilderCtor =
    options.GraphBuilderCtor ??
    (globalThis as { MLGraphBuilder?: MlGraphBuilderCtorLike }).MLGraphBuilder

  const createContext = nav?.ml?.createContext
  if (typeof createContext !== 'function') {
    return devices.map((deviceType) => ({
      deviceType,
      available: false,
      reason: 'no-api',
      detail: WEBNN_FLAG_HINT,
      latencyMs: null,
      iterations: 0,
      supportedOps: []
    }))
  }

  const results: WebNnDeviceBenchmarkResult[] = []
  const sampleFeatures = new Float32Array([0.45, 0.62, 0.55, 0.1, 0.25, 0.05])

  for (const deviceType of devices) {
    let context: MlContextLike | null | undefined
    try {
      context = (await createContext.call(nav?.ml, { deviceType })) as MlContextLike | null | undefined
    } catch (err) {
      const msg = err instanceof Error && err.message ? err.message : String(err)
      results.push({
        deviceType,
        available: false,
        reason: 'context-rejected',
        detail: `WebNN ${deviceType.toUpperCase()} bağlamı reddedildi: ${msg}`,
        latencyMs: null,
        iterations: 0,
        supportedOps: []
      })
      continue
    }

    if (context === null || context === undefined) {
      results.push({
        deviceType,
        available: false,
        reason: 'disabled-device',
        detail: `WebNN ${deviceType.toUpperCase()} bağlamı boş döndü.`,
        latencyMs: null,
        iterations: 0,
        supportedOps: []
      })
      continue
    }

    const supportedOps = extractSupportedOps(context)
    const canDispatch =
      typeof context.createTensor === 'function' &&
      typeof context.writeTensor === 'function' &&
      typeof context.dispatch === 'function' &&
      typeof context.readTensor === 'function'
    const canCompute = typeof context.compute === 'function'

    if (typeof GraphBuilderCtor !== 'function' || (!canDispatch && !canCompute)) {
      context.destroy?.()
      results.push({
        deviceType,
        available: true,
        reason: 'ready',
        detail: `Bağlam açıldı, ancak MLGraphBuilder yürütme API'si eksik.`,
        latencyMs: null,
        iterations: 0,
        supportedOps
      })
      continue
    }

    try {
      const builder = new GraphBuilderCtor(context)
      const input = builder.input('input', { dataType: 'float32', shape: [1, 6] })
      const weights = builder.constant({ dataType: 'float32', shape: [6, 6] }, NPU_SCENE_WEIGHTS)
      const bias = builder.constant({ dataType: 'float32', shape: [1, 6] }, NPU_SCENE_BIAS)
      const mm = builder.matmul(input, weights)
      const out = builder.add(mm, bias)
      const graph = await builder.build({ output: out })

      const inputTensor = canDispatch
        ? await context.createTensor!({ dataType: 'float32', shape: [1, 6], writable: true })
        : null
      const outputTensor = canDispatch
        ? await context.createTensor!({ dataType: 'float32', shape: [1, 6], readable: true })
        : null

      const runOnce = async (): Promise<void> => {
        if (canDispatch && inputTensor !== null && outputTensor !== null) {
          context!.writeTensor!(inputTensor, sampleFeatures)
          context!.dispatch!(graph, { input: inputTensor }, { output: outputTensor })
          await context!.readTensor!(outputTensor)
          return
        }
        const outBuf = new Float32Array(6)
        await context!.compute!(graph, { input: sampleFeatures }, { output: outBuf })
      }

      // Warmup
      await runOnce()

      const t0 = nowMs()
      for (let i = 0; i < iterations; i++) {
        await runOnce()
      }
      const elapsed = Math.max(0, nowMs() - t0)
      const avgLatencyMs = elapsed / iterations

      results.push({
        deviceType,
        available: true,
        reason: 'ready',
        detail: `${iterations} geçiş ortalaması ölçüldü.`,
        latencyMs: avgLatencyMs,
        iterations,
        supportedOps
      })
    } catch (err) {
      const msg = err instanceof Error && err.message ? err.message : String(err)
      results.push({
        deviceType,
        available: false,
        reason: 'context-rejected',
        detail: `Graf çalıştırma hatası: ${msg}`,
        latencyMs: null,
        iterations: 0,
        supportedOps
      })
    } finally {
      context.destroy?.()
    }
  }

  return results
}
