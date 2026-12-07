export interface VisibilityLoopOptions {
  intervalMs: number
  isHidden: () => boolean
  onTick: () => void
  subscribeVisibility: (onChange: () => void) => () => void
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

export interface VisibilityLoop {
  start (): void
  stop (): void
  isPaused (): boolean
}

/**
 * Coordinates a periodic render loop with document visibility so hidden tabs
 * immediately cancel scheduled timers and skip draws, then paint and resume
 * immediately upon becoming visible again.
 */
export function createVisibilityLoop (options: VisibilityLoopOptions): VisibilityLoop {
  const intervalMs = Math.max(1, Math.round(options.intervalMs))
  const setTimer = options.setTimer ?? ((fn, ms) => globalThis.setInterval(fn, ms))
  const clearTimer = options.clearTimer ?? ((handle) => globalThis.clearInterval(handle as ReturnType<typeof setInterval>))

  let active = false
  let paused = true
  let timerHandle: unknown = null
  let hasTimer = false
  let unsubscribe: (() => void) | null = null

  const cancelScheduled = (): void => {
    if (!hasTimer) return
    hasTimer = false
    const handle = timerHandle
    timerHandle = null
    clearTimer(handle)
  }

  const pause = (): void => {
    cancelScheduled()
    paused = true
  }

  const resume = (): void => {
    if (!active) return
    cancelScheduled()
    paused = false
    options.onTick()
    if (!active || options.isHidden()) {
      pause()
      return
    }
    timerHandle = setTimer(() => {
      if (!active || options.isHidden()) {
        pause()
        return
      }
      options.onTick()
    }, intervalMs)
    hasTimer = true
  }

  const handleVisibilityChange = (): void => {
    if (!active) return
    if (options.isHidden()) {
      pause()
    } else if (paused || !hasTimer) {
      resume()
    }
  }

  return {
    start (): void {
      if (active) return
      active = true
      unsubscribe = options.subscribeVisibility(handleVisibilityChange)
      if (options.isHidden()) {
        pause()
      } else {
        resume()
      }
    },

    stop (): void {
      if (!active) return
      active = false
      cancelScheduled()
      paused = true
      const unsub = unsubscribe
      unsubscribe = null
      unsub?.()
    },

    isPaused (): boolean {
      return !active || paused
    }
  }
}
