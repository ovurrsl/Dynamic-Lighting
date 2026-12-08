import {
  analyzeFftBands,
  renderAudioReactive,
  type AudioBands,
  type AudioReactiveParams
} from '#lib/engine/audio'
import {
  DEFAULT_STREAM_TIMEOUT_MS,
  PRIORITY_SLOTS,
  type PriorityMuxer
} from '#lib/engine/priority'
import { allocLedColors, type LedColors } from '#lib/engine/types'

/**
 * Opt-in browser audio capture (`getUserMedia` + `AudioContext` + `AnalyserNode`)
 * feeding `PriorityMuxer` at `PRIORITY_SLOTS.AUDIO` (120).
 *
 * Strictly user-initiated; never requests microphone/audio permissions on load.
 */

export interface AudioTrackLike {
  stop (): void
}

export interface AudioStreamLike {
  getAudioTracks? (): AudioTrackLike[]
  getTracks (): AudioTrackLike[]
}

export interface AnalyserNodeLike {
  fftSize: number
  smoothingTimeConstant?: number
  readonly frequencyBinCount: number
  getByteFrequencyData (array: Uint8Array): void
  disconnect? (): void
}

export interface MediaStreamAudioSourceLike {
  connect (destination: unknown): void
  disconnect? (): void
}

export interface AudioContextLike {
  readonly sampleRate: number
  readonly state?: string
  resume? (): Promise<void>
  createMediaStreamSource (stream: AudioStreamLike): MediaStreamAudioSourceLike
  createAnalyser (): AnalyserNodeLike
  close (): Promise<void>
}

export interface AudioMediaDevicesLike {
  getUserMedia (constraints: MediaStreamConstraints): Promise<AudioStreamLike>
}

export interface AudioCaptureOptions {
  leds: number
  muxer?: PriorityMuxer
  params?: AudioReactiveParams
  pollIntervalMs?: number
  fftSize?: number
  onColors?: (colors: LedColors, bands: AudioBands) => void
  onBands?: (bands: AudioBands) => void
  onError?: (error: string) => void
  mediaDevices?: AudioMediaDevicesLike
  createAudioContext?: () => AudioContextLike
}

export interface AudioCaptureStartResult {
  readonly ok: boolean
  readonly cancelled?: boolean
  readonly error?: string
}

export interface AudioCaptureController {
  start (): Promise<AudioCaptureStartResult>
  stop (): Promise<void>
  isRunning (): boolean
  setLedCount (leds: number): void
  setParams (params: AudioReactiveParams): void
  sampleNow (): AudioBands | null
}

export function isAudioCaptureSupported (
  nav: { mediaDevices?: { getUserMedia?: unknown } } | undefined = (globalThis as { navigator?: { mediaDevices?: { getUserMedia?: unknown } } }).navigator
): boolean {
  const hasMedia = typeof nav?.mediaDevices?.getUserMedia === 'function'
  const hasCtx =
    typeof (globalThis as { AudioContext?: unknown }).AudioContext === 'function' ||
    typeof (globalThis as { webkitAudioContext?: unknown }).webkitAudioContext === 'function'
  return hasMedia && hasCtx
}

function defaultAudioContextFactory (): AudioContextLike {
  const Ctor =
    (globalThis as { AudioContext?: new () => AudioContextLike }).AudioContext ??
    (globalThis as { webkitAudioContext?: new () => AudioContextLike }).webkitAudioContext
  if (Ctor === undefined) {
    throw new Error('Bu tarayıcı Web Audio API (AudioContext) desteklemiyor.')
  }
  return new Ctor()
}

function describeAudioError (error: unknown): { cancelled: boolean; message: string } {
  const name = error instanceof Error ? error.name : ''
  const message = error instanceof Error ? error.message : String(error)
  if (name === 'NotAllowedError' || name === 'AbortError' || /permission denied|dismissed/i.test(message)) {
    return { cancelled: true, message: 'Ses erişimi izni verilmedi.' }
  }
  return { cancelled: false, message }
}

export function createAudioCapture (options: AudioCaptureOptions): AudioCaptureController {
  const fftSize = options.fftSize ?? 256
  const pollIntervalMs = Math.max(8, options.pollIntervalMs ?? 16)

  let leds = Math.max(1, options.leds)
  let params: AudioReactiveParams = { ...(options.params ?? {}) }
  let colors = allocLedColors(leds)
  let running = false
  let generation = 0
  let stream: AudioStreamLike | null = null
  let audioCtx: AudioContextLike | null = null
  let sourceNode: MediaStreamAudioSourceLike | null = null
  let analyser: AnalyserNodeLike | null = null
  let bins: Uint8Array | null = null
  let timer: ReturnType<typeof setInterval> | null = null

  const pushSample = (): AudioBands | null => {
    if (!running || analyser === null || audioCtx === null || bins === null) return null
    analyser.getByteFrequencyData(bins)
    const bands = analyzeFftBands(bins, audioCtx.sampleRate, analyser.fftSize)
    renderAudioReactive(bands, colors, params)
    if (options.muxer !== undefined) {
      if (!options.muxer.has(PRIORITY_SLOTS.AUDIO)) {
        options.muxer.register(PRIORITY_SLOTS.AUDIO, {
          component: 'audio',
          timeoutMs: DEFAULT_STREAM_TIMEOUT_MS.audio
        })
      }
      options.muxer.setInput(PRIORITY_SLOTS.AUDIO, { kind: 'colors', colors })
    }
    options.onBands?.(bands)
    options.onColors?.(colors, bands)
    return bands
  }

  const teardown = async (): Promise<void> => {
    running = false
    if (timer !== null) {
      clearInterval(timer)
      timer = null
    }
    try { sourceNode?.disconnect?.() } catch { /* ignore */ }
    try { analyser?.disconnect?.() } catch { /* ignore */ }
    sourceNode = null
    analyser = null
    bins = null
    if (stream !== null) {
      for (const track of stream.getTracks()) {
        try { track.stop() } catch { /* ignore */ }
      }
      stream = null
    }
    if (audioCtx !== null) {
      const ctx = audioCtx
      audioCtx = null
      try { await ctx.close() } catch { /* ignore */ }
    }
    options.muxer?.clear(PRIORITY_SLOTS.AUDIO)
  }

  return {
    async start (): Promise<AudioCaptureStartResult> {
      const mediaDevices = options.mediaDevices ?? (globalThis as { navigator?: { mediaDevices?: AudioMediaDevicesLike } }).navigator?.mediaDevices
      if (mediaDevices === undefined || typeof mediaDevices.getUserMedia !== 'function') {
        return { ok: false, error: 'Bu tarayıcı ses yakalamayı (getUserMedia) desteklemiyor.' }
      }
      if (running) {
        await teardown()
      }
      const gen = ++generation
      let acquired: AudioStreamLike
      try {
        acquired = await mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false
          },
          video: false
        })
      } catch (error) {
        if (gen !== generation) return { ok: false, cancelled: true }
        const described = describeAudioError(error)
        return described.cancelled
          ? { ok: false, cancelled: true, error: described.message }
          : { ok: false, error: described.message }
      }

      if (gen !== generation) {
        for (const track of acquired.getTracks()) {
          try { track.stop() } catch { /* ignore */ }
        }
        return { ok: false, cancelled: true }
      }

      // Created before it is stored in `audioCtx`, so both the stale path and
      // the error path below close it themselves (#61).
      let ctx: AudioContextLike | null = null
      const releaseUnowned = async (): Promise<void> => {
        for (const track of acquired.getTracks()) {
          try { track.stop() } catch { /* ignore */ }
        }
        if (ctx !== null && ctx !== audioCtx) {
          try { await ctx.close() } catch { /* ignore */ }
        }
      }
      try {
        const ctxFactory = options.createAudioContext ?? defaultAudioContextFactory
        ctx = ctxFactory()
        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
          await ctx.resume()
        }
        // stop() may have run while the context was resuming.
        if (gen !== generation) {
          await releaseUnowned()
          return { ok: false, cancelled: true }
        }
        const node = ctx.createAnalyser()
        node.fftSize = fftSize
        node.smoothingTimeConstant = 0.6
        const src = ctx.createMediaStreamSource(acquired)
        src.connect(node)

        stream = acquired
        audioCtx = ctx
        sourceNode = src
        analyser = node
        bins = new Uint8Array(node.frequencyBinCount)
        running = true

        if (options.muxer !== undefined) {
          options.muxer.register(PRIORITY_SLOTS.AUDIO, {
            component: 'audio',
            timeoutMs: DEFAULT_STREAM_TIMEOUT_MS.audio
          })
        }
        pushSample()
        timer = setInterval(() => {
          if (gen === generation && running) {
            pushSample()
          }
        }, pollIntervalMs)
        return { ok: true }
      } catch (error) {
        await releaseUnowned()
        await teardown()
        const msg = error instanceof Error ? error.message : String(error)
        options.onError?.(msg)
        return { ok: false, error: msg }
      }
    },

    async stop (): Promise<void> {
      generation++
      await teardown()
    },

    isRunning (): boolean {
      return running
    },

    setLedCount (nextLeds: number): void {
      const clamped = Math.max(1, Math.round(nextLeds))
      if (clamped === leds) return
      leds = clamped
      colors = allocLedColors(leds)
    },

    setParams (nextParams: AudioReactiveParams): void {
      params = { ...nextParams }
    },

    sampleNow (): AudioBands | null {
      return pushSample()
    }
  }
}
