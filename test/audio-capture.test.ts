import assert from 'node:assert/strict'
import test from 'node:test'

import { createAudioCapture } from '#lib/audio-capture'
import { PRIORITY_SLOTS, PriorityMuxer } from '#lib/engine/priority'

test('audio-capture starts opt-in, pushes PriorityMuxer AUDIO slot, and cleans up tracks/context on stop', async () => {
  const now = 0
  const muxer = new PriorityMuxer(() => now)
  let trackStopped = false
  let sourceDisconnected = false
  let analyserDisconnected = false
  let contextClosed = false
  let receivedConstraints: MediaStreamConstraints | null = null

  const capture = createAudioCapture({
    leds: 6,
    muxer,
    pollIntervalMs: 50,
    mediaDevices: {
      getUserMedia: async (constraints) => {
        receivedConstraints = constraints
        return {
          getTracks: () => [{ stop: () => { trackStopped = true } }]
        }
      }
    },
    createAudioContext: () => ({
      sampleRate: 48000,
      state: 'running',
      createMediaStreamSource: () => ({
        connect: () => {},
        disconnect: () => { sourceDisconnected = true }
      }),
      createAnalyser: () => ({
        fftSize: 256,
        frequencyBinCount: 128,
        getByteFrequencyData: (arr) => {
          arr.fill(0)
          // Inject strong bass energy in bin 0 (~93 Hz)
          arr[0] = 255
          arr[1] = 200
        },
        disconnect: () => { analyserDisconnected = true }
      }),
      close: async () => { contextClosed = true }
    })
  })

  assert.equal(capture.isRunning(), false)
  const started = await capture.start()
  assert.equal(started.ok, true)
  assert.equal(capture.isRunning(), true)
  assert.deepEqual(receivedConstraints, {
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false
    },
    video: false
  })

  const winner = muxer.tick(now)
  assert.ok(winner !== null)
  assert.equal(winner.priority, PRIORITY_SLOTS.AUDIO)
  assert.equal(winner.component, 'audio')
  assert.equal(winner.input.kind, 'colors')
  assert.equal(winner.input.colors.length, 18)
  assert.ok(winner.input.colors.some((v) => v > 0.05), 'expected lit LEDs from bass energy')

  await capture.stop()
  assert.equal(capture.isRunning(), false)
  assert.equal(trackStopped, true)
  assert.equal(sourceDisconnected, true)
  assert.equal(analyserDisconnected, true)
  assert.equal(contextClosed, true)
  assert.equal(muxer.has(PRIORITY_SLOTS.AUDIO), false)
  assert.equal(muxer.tick(now + 10), null)
})

test('audio-capture handles permission denial cleanly without leaving PriorityMuxer entries', async () => {
  const muxer = new PriorityMuxer(() => 0)
  const capture = createAudioCapture({
    leds: 4,
    muxer,
    mediaDevices: {
      getUserMedia: async () => {
        const err = new Error('Permission dismissed')
        err.name = 'NotAllowedError'
        throw err
      }
    }
  })

  const res = await capture.start()
  assert.equal(res.ok, false)
  assert.equal(res.cancelled, true)
  assert.equal(capture.isRunning(), false)
  assert.equal(muxer.has(PRIORITY_SLOTS.AUDIO), false)
})
