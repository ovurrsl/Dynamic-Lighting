/**
 * Transport-neutral video frame source boundary for the pure AmbiFlux engine.
 *
 * A browser `getDisplayMedia` adapter, a WebGPU readback adapter, or a future
 * HDMI/USB capture-card source all implement `FrameSource` and push
 * `CapturedFrame` records without coupling `lib/engine/` to DOM or `chrome.*`
 * APIs.
 */

export interface CapturedFrame {
  readonly width: number
  readonly height: number
  readonly rgba: Uint8ClampedArray | Uint8Array
  readonly timestampMs: number
}

export type FrameListener = (frame: CapturedFrame) => void

export interface FrameSourceStartResult {
  readonly ok: boolean
  readonly cancelled?: boolean
  readonly error?: string
}

export interface FrameSource {
  start (): Promise<FrameSourceStartResult>
  stop (): void
  isRunning (): boolean
  subscribe (listener: FrameListener): () => void
}
