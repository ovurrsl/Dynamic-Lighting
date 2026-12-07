/**
 * Decides when a captured frame is not a usable picture.
 *
 * A minimised window on Windows is not painted, so the grabber stays on the
 * last frame or goes black. DRM video is black on purpose. Neither is fixed
 * by reading faster; the panel asks the user to pick the source again.
 */

const SAMPLE_STRIDE = 16

export function rgbaMean (rgba: ArrayLike<number>): number {
  let sum = 0
  let n = 0
  for (let i = 0; i + 2 < rgba.length; i += SAMPLE_STRIDE) {
    sum += (rgba[i] ?? 0) + (rgba[i + 1] ?? 0) + (rgba[i + 2] ?? 0)
    n += 3
  }
  return n === 0 ? 0 : sum / n
}

export function rgbaFingerprint (rgba: ArrayLike<number>): number {
  let hash = 2166136261
  for (let i = 0; i < rgba.length; i += SAMPLE_STRIDE) {
    hash ^= rgba[i] ?? 0
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

export type FrameProblem = 'black' | 'frozen'

export function createFrameHealth (options: { blackMean?: number, holdMs?: number } = {}) {
  const blackMean = options.blackMean ?? 8
  const holdMs = options.holdMs ?? 1500
  let blackSince: number | null = null
  let freezeSince: number | null = null
  let lastFingerprint: number | null = null
  let reported: FrameProblem | null = null

  return {
    observe (rgba: ArrayLike<number>, now: number): FrameProblem | null {
      const mean = rgbaMean(rgba)
      const fingerprint = rgbaFingerprint(rgba)
      if (mean <= blackMean) {
        blackSince = blackSince ?? now
        freezeSince = null
        lastFingerprint = fingerprint
        if (now - blackSince >= holdMs && reported !== 'black') {
          reported = 'black'
          return 'black'
        }
        return null
      }
      blackSince = null
      if (lastFingerprint === fingerprint) {
        freezeSince = freezeSince ?? now
        if (now - freezeSince >= holdMs && reported !== 'frozen') {
          reported = 'frozen'
          return 'frozen'
        }
        return null
      }
      lastFingerprint = fingerprint
      freezeSince = null
      reported = null
      return null
    },
    reset (): void {
      blackSince = null
      freezeSince = null
      lastFingerprint = null
      reported = null
    }
  }
}
