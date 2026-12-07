/**
 * Reads display frames off the page thread.
 *
 * The page transfers a `MediaStreamTrackProcessor` readable stream. This
 * worker is not a document, so a hidden tab does not throttle it the way
 * `requestVideoFrameCallback` is throttled. Each `VideoFrame` is drawn to a
 * 128×72 canvas and the RGBA buffer is transferred back. The frame is closed
 * immediately so the decoder can drop late pictures.
 */

const WIDTH = 128
const HEIGHT = 72

interface StartMessage {
  type: 'start'
  readable: ReadableStream<VideoFrame>
}

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<StartMessage>) => void) | null
  postMessage: (message: unknown, transfer?: Transferable[]) => void
}

scope.onmessage = (event: MessageEvent<StartMessage>) => {
  if (event.data?.type !== 'start') return
  const readable = event.data.readable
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
