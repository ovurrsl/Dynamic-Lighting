import { createGpuCaptureSampler, type GpuCaptureSampler } from '#lib/capture-gpu'
import type { Border, CropRect, LedRect } from '#lib/engine/types'

/**
 * Reads display frames off the page thread.
 *
 * The page transfers a `MediaStreamTrackProcessor` readable stream. This
 * worker is not a document, so a hidden tab does not throttle it the way
 * `requestVideoFrameCallback` is throttled. By default each `VideoFrame` is
 * drawn to a 128×72 2D canvas and the RGBA buffer is transferred back. When
 * `gpuCapture` is explicitly opted in, it attempts WebGPU zero-copy sampling
 * (`importExternalTexture` -> `copyTo`/ImageBitmap -> WebGL2 -> Canvas 2D)
 * inside the worker.
 */

const WIDTH = 128
const HEIGHT = 72

interface WorkerMessage {
  type: 'init' | 'start' | 'config'
  readable?: ReadableStream<VideoFrame>
  gpuCapture?: boolean
  layout?: readonly LedRect[]
  crop?: CropRect
  border?: Border
}

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<WorkerMessage>) => void) | null
  postMessage: (message: unknown, transfer?: Transferable[]) => void
}

let gpuCaptureEnabled = false
let currentLayout: readonly LedRect[] = []
let currentCrop: CropRect | undefined
let currentBorder: Border | undefined
let gpuSampler: GpuCaptureSampler | null = null
let runSeq = 0

async function ensureGpuSampler (): Promise<GpuCaptureSampler> {
  if (gpuSampler !== null) return gpuSampler
  gpuSampler = await createGpuCaptureSampler({
    optIn: true,
    layout: currentLayout,
    ...(currentCrop !== undefined ? { crop: currentCrop } : {}),
    ...(currentBorder !== undefined ? { border: currentBorder } : {}),
    onTierChange: (tier, reason) => {
      scope.postMessage({ type: 'tier', tier, reason })
    }
  })
  scope.postMessage({ type: 'tier', tier: gpuSampler.tier() })
  return gpuSampler
}

scope.onmessage = (event: MessageEvent<WorkerMessage>) => {
  const msg = event.data
  if (msg === undefined || msg === null) return

  if (msg.type === 'init' || msg.type === 'config') {
    if (msg.gpuCapture !== undefined) {
      const nextGpu = msg.gpuCapture === true
      if (!nextGpu && gpuSampler !== null) {
        gpuSampler.destroy()
        gpuSampler = null
      }
      gpuCaptureEnabled = nextGpu
    }
    if (msg.layout !== undefined) currentLayout = msg.layout
    if ('crop' in msg) currentCrop = msg.crop
    if ('border' in msg) currentBorder = msg.border
    if (gpuSampler !== null) {
      gpuSampler.setLayout(currentLayout, currentCrop, currentBorder)
    }
    if (msg.type === 'init' && gpuCaptureEnabled) {
      void ensureGpuSampler().catch(() => {
        gpuCaptureEnabled = false
      })
    }
    return
  }

  if (msg.type !== 'start' || msg.readable === undefined) return
  const seq = ++runSeq
  if (msg.gpuCapture !== undefined) gpuCaptureEnabled = msg.gpuCapture === true
  if (msg.layout !== undefined) currentLayout = msg.layout
  if ('crop' in msg) currentCrop = msg.crop
  if ('border' in msg) currentBorder = msg.border

  const readable = msg.readable
  const canvas = new OffscreenCanvas(WIDTH, HEIGHT)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (ctx === null) {
    scope.postMessage({ type: 'error', message: 'OffscreenCanvas 2D yok.' })
    return
  }
  const reader = readable.getReader()
  void (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done || value === undefined) break
        if (seq !== runSeq) {
          value.close()
          break
        }
        if (gpuCaptureEnabled) {
          try {
            const sampler = await ensureGpuSampler()
            const res = await sampler.sampleFrame(value, performance.now())
            if (res !== null) {
              if (res.tier === 'webgpu' && currentLayout.length > 0) {
                const colorsCopy = new Float32Array(res.colors)
                const transfer: Transferable[] = [colorsCopy.buffer]
                let rgbaBuf: ArrayBuffer | undefined
                if (res.rgba !== null) {
                  const rgbaCopy = new Uint8ClampedArray(res.rgba)
                  rgbaBuf = rgbaCopy.buffer
                  transfer.push(rgbaBuf)
                }
                scope.postMessage(
                  { type: 'colors', colors: colorsCopy.buffer, rgba: rgbaBuf, tier: res.tier },
                  transfer
                )
              } else if (res.rgba !== null) {
                const copy = new Uint8ClampedArray(res.rgba)
                scope.postMessage({ type: 'frame', rgba: copy.buffer, tier: res.tier }, [copy.buffer])
              }
            }
            continue
          } catch {
            // Fall through to 2D readback if GPU sampler fails before closing frame.
          }
        }
        try {
          ctx.drawImage(value, 0, 0, WIDTH, HEIGHT)
          const rgba = ctx.getImageData(0, 0, WIDTH, HEIGHT).data
          const copy = new Uint8ClampedArray(rgba)
          scope.postMessage({ type: 'frame', rgba: copy.buffer }, [copy.buffer])
        } finally {
          value.close()
        }
      }
      scope.postMessage({ type: 'ended' })
    } catch (error) {
      scope.postMessage({
        type: 'error',
        message: error instanceof Error ? error.message : String(error)
      })
    }
  })()
}
