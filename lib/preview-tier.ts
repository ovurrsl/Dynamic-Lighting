/**
 * How the panel paints the LED colour preview.
 *
 * This decision belongs to the panel only. Screen capture
 * (`lib/browser-capture.ts`, the offscreen document) keeps its own canvas and
 * must not call this module.
 *
 * A real WebGPU tier requires a non-null adapter AND a device from
 * `requestDevice()`. `navigator.gpu` existing is not enough. If that device
 * later rejects `device.lost`, the caller drops to WebGL2 and then Canvas 2D.
 */

export type PreviewTier = 'webgpu' | 'webgl2' | 'canvas2d'

export interface PreviewAdapter {
  requestDevice (): Promise<PreviewDevice>
}

export interface PreviewDevice {
  lost: Promise<unknown>
}

export interface PreviewProbe {
  /** Absent when the browser has no WebGPU entry point. */
  requestAdapter?: () => Promise<PreviewAdapter | null>
  webgl2: boolean
  canvas2d: boolean
}

/**
 * Picks a tier. `skipWebGPU` is how a lost device falls through without
 * asking for another adapter.
 */
export async function choosePreviewTier (
  probe: PreviewProbe,
  options: { skipWebGPU?: boolean } = {}
): Promise<PreviewTier> {
  if (options.skipWebGPU !== true && probe.requestAdapter !== undefined) {
    try {
      const adapter = await probe.requestAdapter()
      if (adapter !== null) {
        try {
          await adapter.requestDevice()
          return 'webgpu'
        } catch {
          // requestDevice failed. Fall through.
        }
      }
    } catch {
      // requestAdapter threw. Fall through.
    }
  }
  if (probe.webgl2) return 'webgl2'
  if (probe.canvas2d) return 'canvas2d'
  throw new Error('LED preview has no WebGPU, WebGL2, or Canvas 2D surface')
}
