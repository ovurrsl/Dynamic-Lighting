/**
 * Pluggable content label. The ONNX file is optional. Without it the
 * heuristic below is the whole classifier. Native NPU is out of scope.
 */

export type ContentKind = 'game' | 'film' | 'browser-desktop'

export interface ContentModel {
  readonly backend: 'heuristic' | 'webgpu' | 'wasm'
  classify (rgba: Uint8ClampedArray, width: number, height: number): Promise<ContentKind>
}

const KINDS: readonly ContentKind[] = ['game', 'film', 'browser-desktop']

export function isContentKind (value: string): value is ContentKind {
  return (KINDS as readonly string[]).includes(value)
}

function rowMean (rgba: Uint8ClampedArray, width: number, y: number): number {
  let sum = 0
  const start = y * width * 4
  for (let x = 0; x < width; x++) {
    const i = start + x * 4
    sum += (rgba[i] ?? 0) + (rgba[i + 1] ?? 0) + (rgba[i + 2] ?? 0)
  }
  return width === 0 ? 0 : sum / (width * 3)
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

export function heuristicModel (): ContentModel {
  return {
    backend: 'heuristic',
    classify: async (rgba, width, height) => heuristicClassify(rgba, width, height)
  }
}
