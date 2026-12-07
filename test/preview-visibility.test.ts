import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { createVisibilityLoop } from '#lib/preview-visibility'

test('createVisibilityLoop starts immediately when visible and pauses cleanly on hidden', () => {
  let hidden = false
  let ticks = 0
  const listenerRef: { current: (() => void) | null } = { current: null }
  let nextHandle = 1
  const timers = new Map<number, () => void>()
  const cleared: number[] = []

  const loop = createVisibilityLoop({
    intervalMs: 100,
    isHidden: () => hidden,
    onTick: () => { ticks += 1 },
    subscribeVisibility: (onChange) => {
      listenerRef.current = onChange
      return () => { listenerRef.current = null }
    },
    setTimer: (fn) => {
      const id = nextHandle++
      timers.set(id, fn)
      return id
    },
    clearTimer: (handle) => {
      const id = handle as number
      cleared.push(id)
      timers.delete(id)
    }
  })

  loop.start()
  assert.equal(loop.isPaused(), false)
  assert.equal(ticks, 1)
  assert.equal(timers.size, 1)

  // Periodic timer tick while visible.
  const firstTimer = [...timers.values()][0]
  assert.ok(firstTimer !== undefined)
  firstTimer()
  assert.equal(ticks, 2)

  // Tab becomes hidden -> cancels timer immediately, skips draws.
  hidden = true
  listenerRef.current?.()
  assert.equal(loop.isPaused(), true)
  assert.equal(timers.size, 0)
  assert.deepEqual(cleared, [1])
  assert.equal(ticks, 2)

  // Tab becomes visible again -> paints immediately and resumes timer.
  hidden = false
  listenerRef.current?.()
  assert.equal(loop.isPaused(), false)
  assert.equal(ticks, 3)
  assert.equal(timers.size, 1)

  loop.stop()
  assert.equal(loop.isPaused(), true)
  assert.equal(timers.size, 0)
  assert.equal(listenerRef.current, null)
})

test('createVisibilityLoop stays paused when mounted on an already hidden tab', () => {
  let hidden = true
  let ticks = 0
  const listenerRef: { current: (() => void) | null } = { current: null }
  let timerCount = 0

  const loop = createVisibilityLoop({
    intervalMs: 100,
    isHidden: () => hidden,
    onTick: () => { ticks += 1 },
    subscribeVisibility: (onChange) => {
      listenerRef.current = onChange
      return () => { listenerRef.current = null }
    },
    setTimer: () => {
      timerCount += 1
      return timerCount
    },
    clearTimer: () => {}
  })

  loop.start()
  assert.equal(loop.isPaused(), true)
  assert.equal(ticks, 0)
  assert.equal(timerCount, 0)

  hidden = false
  listenerRef.current?.()
  assert.equal(loop.isPaused(), false)
  assert.equal(ticks, 1)
  assert.equal(timerCount, 1)

  loop.stop()
})

test('LedColorPreview wires createVisibilityLoop and visibilitychange listener', () => {
  const source = readFileSync(new URL('../components/LedColorPreview.tsx', import.meta.url), 'utf8')
  assert.match(source, /createVisibilityLoop/)
  assert.match(source, /visibilitychange/)
})
