/**
 * Pluggable content label and scene-signal analysis. The ONNX file is optional.
 * Without it the heuristic below is the whole classifier.
 */

export type ContentKind = 'game' | 'film' | 'browser-desktop'

export interface SceneSignals {
  /** 0..1 likelihood of isolated bright bottom-center subtitle/HUD spikes. */
  readonly subtitleHudScore: number
  /** 0..1 likelihood of true cinema letterbox/pillarbox bars vs dark horror/space scene. */
  readonly trueLetterboxScore: number
  /** 0..1 flash/strobe spike score relative to previous frame luma. */
  readonly flashScore: number
  /** 0..1 hard scene-cut score relative to previous frame luma (distinguishes cuts from slow pans). */
  readonly sceneCutScore?: number
}

export interface ContentAnalysis {
  readonly kind: ContentKind
  readonly signals: SceneSignals
  readonly latencyMs: number
  readonly meanLuma?: number
}

export interface ContentModel {
  readonly backend: 'webnn-npu' | 'wasm' | 'webgpu' | 'heuristic'
  classify (rgba: Uint8ClampedArray, width: number, height: number): Promise<ContentKind>
  analyze? (rgba: Uint8ClampedArray, width: number, height: number, prevLuma?: number): Promise<ContentAnalysis>
}

const KINDS: readonly ContentKind[] = ['game', 'film', 'browser-desktop']

export function isContentKind (value: string): value is ContentKind {
  return (KINDS as readonly string[]).includes(value)
}

function clamp01Local (v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function rowMean (rgba: ArrayLike<number>, width: number, y: number): number {
  let sum = 0
  const start = y * width * 4
  for (let x = 0; x < width; x++) {
    const i = start + x * 4
    sum += (rgba[i] ?? 0) + (rgba[i + 1] ?? 0) + (rgba[i + 2] ?? 0)
  }
  return width === 0 ? 0 : sum / (width * 3)
}

function colMean (rgba: ArrayLike<number>, width: number, height: number, x: number): number {
  let sum = 0
  for (let y = 0; y < height; y++) {
    const i = (y * width + x) * 4
    sum += (rgba[i] ?? 0) + (rgba[i + 1] ?? 0) + (rgba[i + 2] ?? 0)
  }
  return height === 0 ? 0 : sum / (height * 3)
}

/** Letterbox, then busy saturated picture, otherwise a desktop or browser. */
export function heuristicClassify (rgba: Uint8ClampedArray, width: number, height: number): ContentKind {
  if (width < 2 || height < 3) return 'browser-desktop'
  const top = rowMean(rgba, width, 0)
  const bottom = rowMean(rgba, width, height - 1)
  const mid = rowMean(rgba, width, Math.floor(height / 2))
  if (top < 12 && bottom < 12 && mid > 28) return 'film'

  let sat = 0
  let energy = 0
  let n = 0
  for (let i = 0; i + 2 < rgba.length; i += 16) {
    const r = rgba[i] ?? 0
    const g = rgba[i + 1] ?? 0
    const b = rgba[i + 2] ?? 0
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    sat += max - min
    energy += Math.abs(r - g) + Math.abs(g - b)
    n++
  }
  if (n > 0 && sat / n > 48 && energy / n > 40) return 'game'
  return 'browser-desktop'
}

function nowMs (): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

/**
 * Pure heuristic scene analyzer computing content kind, subtitle/HUD spike
 * score, true letterbox vs dark-scene score, and flash jump score.
 */
export function analyzeScene (
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  prevLuma?: number
): ContentAnalysis {
  const t0 = nowMs()
  const view = rgba instanceof Uint8ClampedArray ? rgba : new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength)
  const kind = heuristicClassify(view, width, height)

  if (width < 2 || height < 3 || view.length < width * height * 4) {
    const latencyMs = Math.max(0, nowMs() - t0)
    return {
      kind,
      signals: { subtitleHudScore: 0, trueLetterboxScore: 0, flashScore: 0 },
      latencyMs,
      meanLuma: 0
    }
  }

  // Whole-frame luma and middle active band luma.
  let totalLuma = 0
  let midSum = 0
  let midCount = 0
  const midY0 = Math.floor(height * 0.25)
  const midY1 = Math.max(midY0 + 1, Math.ceil(height * 0.75))

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const luma = (0.2126 * (view[i] ?? 0) + 0.7152 * (view[i + 1] ?? 0) + 0.0722 * (view[i + 2] ?? 0)) / 255
      totalLuma += luma
      if (y >= midY0 && y < midY1) {
        midSum += (view[i] ?? 0) + (view[i + 1] ?? 0) + (view[i + 2] ?? 0)
        midCount += 3
      }
    }
  }

  const meanLuma = totalLuma / (width * height)
  const midMean = midCount > 0 ? midSum / midCount : 0

  // Subtitle/HUD score: isolated bright pixels in bottom-center vs darker sides.
  const subY0 = Math.floor(height * 0.75)
  const subX0 = Math.floor(width * 0.25)
  const subX1 = Math.ceil(width * 0.75)
  let centerLumaSum = 0
  let centerBright = 0
  let centerN = 0
  let sideLumaSum = 0
  let sideN = 0

  for (let y = subY0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const luma = (0.2126 * (view[i] ?? 0) + 0.7152 * (view[i + 1] ?? 0) + 0.0722 * (view[i + 2] ?? 0)) / 255
      if (x >= subX0 && x < subX1) {
        centerLumaSum += luma
        if (luma > 0.65) centerBright++
        centerN++
      } else {
        sideLumaSum += luma
        sideN++
      }
    }
  }

  const centerLuma = centerN > 0 ? centerLumaSum / centerN : 0
  const sideLuma = sideN > 0 ? sideLumaSum / sideN : 0
  const centerBrightFrac = centerN > 0 ? centerBright / centerN : 0
  const contrastDelta = Math.max(0, centerLuma - sideLuma)
  const subtitleHudScore = (centerBrightFrac > 0.05 && contrastDelta > 0.1)
    ? clamp01Local(0.45 + contrastDelta * 1.4 + centerBrightFrac * 0.8)
    : clamp01Local(contrastDelta * 1.2)

  // True letterbox/pillarbox score vs uniformly dark horror/space scene.
  const top = rowMean(view, width, 0)
  const bottom = rowMean(view, width, height - 1)
  const left = colMean(view, width, height, 0)
  const right = colMean(view, width, height, width - 1)
  const hasTopBottomBars = top < 14 && bottom < 14
  const hasLeftRightBars = left < 14 && right < 14

  let trueLetterboxScore = 0
  if (hasTopBottomBars || hasLeftRightBars) {
    if (midMean > 28) {
      trueLetterboxScore = clamp01Local(0.55 + (midMean - 28) / 90)
    } else {
      // Uniformly dark horror/space scene: keep below 0.5 so BorderDetector does not falsely crop.
      trueLetterboxScore = clamp01Local(midMean / 70)
    }
  }

  const lumaDelta = prevLuma !== undefined && Number.isFinite(prevLuma)
    ? Math.abs(meanLuma - prevLuma)
    : 0
  const flashScore = clamp01Local(lumaDelta / 0.5)
  const sceneCutScore = lumaDelta > 0.22
    ? clamp01Local((lumaDelta - 0.22) / 0.38)
    : 0

  const latencyMs = Math.max(0, nowMs() - t0)
  return {
    kind,
    signals: {
      subtitleHudScore,
      trueLetterboxScore,
      flashScore,
      sceneCutScore
    },
    latencyMs,
    meanLuma
  }
}

export function heuristicModel (): ContentModel {
  return {
    backend: 'heuristic',
    classify: async (rgba, width, height) => heuristicClassify(rgba, width, height),
    analyze: async (rgba, width, height, prevLuma) => analyzeScene(rgba, width, height, prevLuma)
  }
}
