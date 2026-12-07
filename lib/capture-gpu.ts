import { createRgbaDecoder } from '#lib/engine/decode'
import { createSampler } from '#lib/engine/sample'
import { NO_BORDER, allocLedColors, type Border, type CropRect, type LedColors, type LedRect } from '#lib/engine/types'
import { srgbToLinear } from '#lib/light'

/**
 * Opt-in WebGPU zero-copy capture sampler (`importExternalTexture` -> `copyTo` /
 * `ImageBitmap` `texture_2d<f32>` -> WebGL2 -> Canvas 2D fallback).
 *
 * Strictly isolated from `lib/preview-tier.ts` and OFF by default (`optIn: false`).
 * When opted in, reduces video frames directly on the GPU into `leds * 3` linear
 * floats (`±1/255` parity with `createSampler('mean')`) and periodically emits
 * a `128x72` RGBA grid for `BorderDetector`, `createFrameHealth`, and `onSample`.
 */

export type CaptureGpuTier = 'webgpu' | 'webgl2' | 'canvas2d'

export const GPU_READBACK_INTERVAL_MS = 250
export const GPU_CAPTURE_GRID_W = 128
export const GPU_CAPTURE_GRID_H = 72

export interface VideoFrameLike {
  readonly displayWidth?: number
  readonly displayHeight?: number
  readonly codedWidth?: number
  readonly codedHeight?: number
  readonly format?: string | null
  copyTo?: (dest: Uint8Array, options?: { format?: 'RGBA' }) => Promise<unknown>
  close: () => void
}

export type CaptureFrameSource = VideoFrameLike | HTMLVideoElement | ImageBitmap

export interface GpuDeviceLike {
  readonly lost?: Promise<{ reason?: string; message?: string }>
  readonly queue: {
    submit (commands: unknown[]): void
    writeBuffer (buffer: unknown, bufferOffset: number, data: ArrayBufferView): void
    writeTexture?: (
      destination: { texture: unknown },
      data: ArrayBufferView,
      dataLayout: { bytesPerRow: number; rowsPerImage?: number },
      size: [number, number]
    ) => void
    copyExternalImageToTexture?: (
      source: { source: unknown },
      destination: { texture: unknown },
      copySize: [number, number]
    ) => void
  }
  createShaderModule (desc: { code: string }): unknown
  createComputePipeline (desc: unknown): unknown
  createBuffer (desc: { size: number; usage: number }): GpuBufferLike
  createTexture (desc: {
    size: [number, number]
    format: string
    usage: number
  }): GpuTextureLike
  createBindGroup (desc: unknown): unknown
  createSampler (desc?: { magFilter?: 'nearest' | 'linear'; minFilter?: 'nearest' | 'linear' }): unknown
  createCommandEncoder (): {
    beginComputePass (): {
      setPipeline (pipeline: unknown): void
      setBindGroup (index: number, group: unknown): void
      dispatchWorkgroups (x: number): void
      end (): void
    }
    copyBufferToBuffer (src: unknown, srcOffset: number, dst: unknown, dstOffset: number, size: number): void
    finish (): unknown
  }
  importExternalTexture?: (desc: { source: unknown }) => unknown
  destroy?: () => void
}

export interface GpuBufferLike {
  mapAsync (mode: number): Promise<void>
  getMappedRange (): ArrayBuffer
  unmap (): void
  destroy?: () => void
}

export interface GpuTextureLike {
  createView (): unknown
  destroy?: () => void
}

export interface GpuNavigatorLike {
  gpu?: {
    requestAdapter (options?: { powerPreference?: string }): Promise<{
      requestDevice (): Promise<GpuDeviceLike | null>
    } | null>
  }
}

export interface CaptureGpuOptions {
  optIn: boolean
  layout: readonly LedRect[]
  crop?: CropRect
  border?: Readonly<Border>
  gridWidth?: number
  gridHeight?: number
  readbackIntervalMs?: number
  navigator?: GpuNavigatorLike
  createWebGl2?: (width: number, height: number) => WebGl2ReadbackTarget | null
  createCanvas2d?: (width: number, height: number) => Canvas2dReadbackTarget | null
  createBitmap?: (frame: VideoFrameLike) => Promise<ImageBitmap>
  onTierChange?: (tier: CaptureGpuTier, reason?: string) => void
}

export interface WebGl2ReadbackTarget {
  readRgba (source: CaptureFrameSource, width: number, height: number): Uint8ClampedArray | null
  destroy?: () => void
}

export interface Canvas2dReadbackTarget {
  readRgba (source: CaptureFrameSource, width: number, height: number): Uint8ClampedArray | null
  destroy?: () => void
}

export interface CaptureGpuSampleResult {
  readonly tier: CaptureGpuTier
  readonly colors: LedColors
  readonly rgba: Uint8ClampedArray | null
  readonly pipelinePath: 'external-texture' | 'copy-texture' | 'webgl2' | 'canvas2d'
}

export interface GpuCaptureSampler {
  tier (): CaptureGpuTier
  setLayout (layout: readonly LedRect[], crop?: CropRect, border?: Readonly<Border>): void
  sampleFrame (source: CaptureFrameSource, now: number): Promise<CaptureGpuSampleResult | null>
  destroy (): void
}

/**
 * Pipeline A (zero-copy preferred): samples directly from `texture_external`
 * bound via `device.importExternalTexture(...)` without CPU pixel upload.
 */
export const WGSL_EXTERNAL_TEXTURE_SHADER = /* wgsl */ `
struct LedBox {
  xMin: f32,
  xMax: f32,
  yMin: f32,
  yMax: f32,
};

struct Params {
  ledCount: u32,
  gridW: u32,
  gridH: u32,
  _pad: u32,
};

@group(0) @binding(0) var frameTex: texture_external;
@group(0) @binding(1) var frameSampler: sampler;
@group(0) @binding(2) var<storage, read> boxes: array<LedBox>;
@group(0) @binding(3) var<storage, read_write> outColors: array<vec4<f32>>;
@group(0) @binding(4) var<uniform> params: Params;

fn srgbToLinear(c: f32) -> f32 {
  if (c <= 0.04045) {
    return c / 12.92;
  }
  return pow((c + 0.055) / 1.055, 2.4);
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let led = gid.x;
  if (led >= params.ledCount) { return; }
  let box = boxes[led];
  if (box.xMax - box.xMin < 1e-6 || box.yMax - box.yMin < 1e-6) {
    outColors[led] = vec4<f32>(0.0, 0.0, 0.0, 1.0);
    return;
  }
  var acc = vec3<f32>(0.0, 0.0, 0.0);
  var count = 0u;
  let steps = 4u;
  for (var sy = 0u; sy < steps; sy = sy + 1u) {
    let fy = (f32(sy) + 0.5) / f32(steps);
    let v = mix(box.yMin, box.yMax, fy);
    for (var sx = 0u; sx < steps; sx = sx + 1u) {
      let fx = (f32(sx) + 0.5) / f32(steps);
      let u = mix(box.xMin, box.xMax, fx);
      let rgb = textureSampleBaseClampToEdge(frameTex, frameSampler, vec2<f32>(u, v)).rgb;
      acc = acc + vec3<f32>(srgbToLinear(rgb.r), srgbToLinear(rgb.g), srgbToLinear(rgb.b));
      count = count + 1u;
    }
  }
  let mean = acc / f32(max(count, 1u));
  outColors[led] = vec4<f32>(mean, 1.0);
}
`

/**
 * Pipeline B (`copyTo` / `copyExternalImageToTexture` fallback): samples from a
 * regular `texture_2d<f32>` backed by an `rgba8unorm` `GPUTexture`.
 */
export const WGSL_TEXTURE_2D_SHADER = /* wgsl */ `
struct LedBox {
  xMin: f32,
  xMax: f32,
  yMin: f32,
  yMax: f32,
};

struct Params {
  ledCount: u32,
  gridW: u32,
  gridH: u32,
  _pad: u32,
};

@group(0) @binding(0) var frameTex: texture_2d<f32>;
@group(0) @binding(1) var<storage, read> boxes: array<LedBox>;
@group(0) @binding(2) var<storage, read_write> outColors: array<vec4<f32>>;
@group(0) @binding(3) var<uniform> params: Params;

fn srgbToLinear(c: f32) -> f32 {
  if (c <= 0.04045) {
    return c / 12.92;
  }
  return pow((c + 0.055) / 1.055, 2.4);
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let led = gid.x;
  if (led >= params.ledCount) { return; }
  let box = boxes[led];
  if (box.xMax - box.xMin < 1e-6 || box.yMax - box.yMin < 1e-6) {
    outColors[led] = vec4<f32>(0.0, 0.0, 0.0, 1.0);
    return;
  }
  let dim = textureDimensions(frameTex);
  let w = max(dim.x, 1u);
  let h = max(dim.y, 1u);
  let minX = min(u32(round(f32(w) * box.xMin)), w - 1u);
  let maxX = min(max(u32(round(f32(w) * box.xMax)), minX + 1u), w);
  let minY = min(u32(round(f32(h) * box.yMin)), h - 1u);
  let maxY = min(max(u32(round(f32(h) * box.yMax)), minY + 1u), h);
  var acc = vec3<f32>(0.0, 0.0, 0.0);
  var count = 0u;
  for (var y = minY; y < maxY; y = y + 1u) {
    for (var x = minX; x < maxX; x = x + 1u) {
      let rgb = textureLoad(frameTex, vec2<i32>(i32(x), i32(y)), 0).rgb;
      acc = acc + vec3<f32>(srgbToLinear(rgb.r), srgbToLinear(rgb.g), srgbToLinear(rgb.b));
      count = count + 1u;
    }
  }
  let mean = acc / f32(max(count, 1u));
  outColors[led] = vec4<f32>(mean, 1.0);
}
`

function isVideoFrameLike (source: CaptureFrameSource): source is VideoFrameLike {
  return typeof (source as VideoFrameLike).close === 'function' &&
    !('tagName' in (source as object))
}

function safeCloseSource (source: CaptureFrameSource): void {
  if (isVideoFrameLike(source)) {
    try {
      source.close()
    } catch {
      // Already closed.
    }
  }
}

export function packEffectiveBoxes (
  layout: readonly LedRect[],
  gridW: number,
  gridH: number,
  crop?: CropRect,
  border: Readonly<Border> = NO_BORDER
): Float32Array {
  const c = crop ?? { xMin: 0, xMax: 1, yMin: 0, yMax: 1 }
  const cropX0 = Math.max(0, Math.min(gridW - 1, Math.round(gridW * c.xMin)))
  const cropX1 = Math.min(gridW, Math.max(cropX0 + 1, Math.round(gridW * c.xMax)))
  const cropY0 = Math.max(0, Math.min(gridH - 1, Math.round(gridH * c.yMin)))
  const cropY1 = Math.min(gridH, Math.max(cropY0 + 1, Math.round(gridH * c.yMax)))

  const cropW = cropX1 - cropX0
  const cropH = cropY1 - cropY0
  const lr = border.unknown ? 0 : Math.min(border.leftRight, Math.floor((cropW - 1) / 2))
  const tb = border.unknown ? 0 : Math.min(border.topBottom, Math.floor((cropH - 1) / 2))

  const xOff = (cropX0 + lr) / gridW
  const activeW = (cropW - 2 * lr) / gridW
  const yOff = (cropY0 + tb) / gridH
  const activeH = (cropH - 2 * tb) / gridH

  const out = new Float32Array(layout.length * 4)
  for (let i = 0; i < layout.length; i++) {
    const r = layout[i]!
    const o = i * 4
    if (r.xMax - r.xMin < 1e-6 || r.yMax - r.yMin < 1e-6) {
      out[o] = 0
      out[o + 1] = 0
      out[o + 2] = 0
      out[o + 3] = 0
      continue
    }
    out[o] = xOff + r.xMin * activeW
    out[o + 1] = xOff + r.xMax * activeW
    out[o + 2] = yOff + r.yMin * activeH
    out[o + 3] = yOff + r.yMax * activeH
  }
  return out
}

function reduceRgbaMeanLinear (
  rgba: Uint8ClampedArray | Uint8Array,
  srcW: number,
  srcH: number,
  layout: readonly LedRect[],
  out: LedColors,
  crop?: CropRect,
  border: Readonly<Border> = NO_BORDER
): LedColors {
  if (srcW === GPU_CAPTURE_GRID_W && srcH === GPU_CAPTURE_GRID_H) {
    const decoder = createRgbaDecoder(srcW, srcH)
    const grid = { width: srcW, height: srcH, data: new Float32Array(srcW * srcH * 3) }
    decoder.decode(rgba, grid)
    const sampler = createSampler({ layout, width: srcW, height: srcH, ...(crop !== undefined ? { crop } : {}) })
    sampler.setBorder(border)
    return sampler.sample(grid, out, 'mean')
  }

  const boxes = packEffectiveBoxes(layout, srcW, srcH, crop, border)
  for (let led = 0; led < layout.length; led++) {
    const b = led * 4
    const xMin = boxes[b]!
    const xMax = boxes[b + 1]!
    const yMin = boxes[b + 2]!
    const yMax = boxes[b + 3]!
    if (xMax - xMin < 1e-6 || yMax - yMin < 1e-6) {
      out[led * 3] = 0
      out[led * 3 + 1] = 0
      out[led * 3 + 2] = 0
      continue
    }
    const px0 = Math.min(srcW - 1, Math.round(srcW * xMin))
    const px1 = Math.min(srcW, Math.max(px0 + 1, Math.round(srcW * xMax)))
    const py0 = Math.min(srcH - 1, Math.round(srcH * yMin))
    const py1 = Math.min(srcH, Math.max(py0 + 1, Math.round(srcH * yMax)))
    let sr = 0
    let sg = 0
    let sb = 0
    let n = 0
    for (let y = py0; y < py1; y++) {
      for (let x = px0; x < px1; x++) {
        const idx = (y * srcW + x) * 4
        sr += srgbToLinear((rgba[idx] ?? 0) / 255)
        sg += srgbToLinear((rgba[idx + 1] ?? 0) / 255)
        sb += srgbToLinear((rgba[idx + 2] ?? 0) / 255)
        n++
      }
    }
    const inv = n > 0 ? 1 / n : 0
    out[led * 3] = sr * inv
    out[led * 3 + 1] = sg * inv
    out[led * 3 + 2] = sb * inv
  }
  return out
}

function defaultCanvas2dFactory (width: number, height: number): Canvas2dReadbackTarget | null {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height)
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (ctx === null) return null
    return {
      readRgba (source, w, h) {
        ctx.drawImage(source as unknown as CanvasImageSource, 0, 0, w, h)
        return ctx.getImageData(0, 0, w, h).data
      }
    }
  }
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (ctx === null) return null
    return {
      readRgba (source, w, h) {
        ctx.drawImage(source as unknown as CanvasImageSource, 0, 0, w, h)
        return ctx.getImageData(0, 0, w, h).data
      }
    }
  }
  return null
}

function resolveSourceDimensions (
  source: CaptureFrameSource,
  fallbackW: number,
  fallbackH: number
): { width: number; height: number } {
  const s = source as {
    displayWidth?: number
    codedWidth?: number
    videoWidth?: number
    width?: number
    displayHeight?: number
    codedHeight?: number
    videoHeight?: number
    height?: number
  }
  const w = s.displayWidth ?? s.codedWidth ?? s.videoWidth ?? s.width ?? fallbackW
  const h = s.displayHeight ?? s.codedHeight ?? s.videoHeight ?? s.height ?? fallbackH
  return {
    width: Number.isFinite(w) && w > 0 ? Math.round(w) : fallbackW,
    height: Number.isFinite(h) && h > 0 ? Math.round(h) : fallbackH
  }
}

export function createWebGl2ReadbackTarget (
  gl: WebGL2RenderingContext,
  width: number,
  height: number
): WebGl2ReadbackTarget | null {
  const srcTex = gl.createTexture()
  const dstTex = gl.createTexture()
  const srcFbo = gl.createFramebuffer()
  const dstFbo = gl.createFramebuffer()
  const buf = new Uint8Array(width * height * 4)
  if (srcTex === null || dstTex === null || srcFbo === null || dstFbo === null) {
    if (srcTex !== null) gl.deleteTexture(srcTex)
    if (dstTex !== null) gl.deleteTexture(dstTex)
    if (srcFbo !== null) gl.deleteFramebuffer(srcFbo)
    if (dstFbo !== null) gl.deleteFramebuffer(dstFbo)
    return null
  }

  gl.bindTexture(gl.TEXTURE_2D, dstTex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
  gl.bindFramebuffer(gl.FRAMEBUFFER, dstFbo)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, dstTex, 0)
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
    gl.deleteTexture(srcTex)
    gl.deleteTexture(dstTex)
    gl.deleteFramebuffer(srcFbo)
    gl.deleteFramebuffer(dstFbo)
    return null
  }

  return {
    readRgba (source, w, h) {
      const dims = resolveSourceDimensions(source, w, h)
      gl.bindTexture(gl.TEXTURE_2D, srcTex)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source as unknown as TexImageSource)

      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, srcFbo)
      gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, srcTex, 0)
      if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return null

      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dstFbo)
      gl.blitFramebuffer(0, 0, dims.width, dims.height, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.LINEAR)

      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, dstFbo)
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf)
      return new Uint8ClampedArray(buf)
    },
    destroy () {
      gl.deleteTexture(srcTex)
      gl.deleteTexture(dstTex)
      gl.deleteFramebuffer(srcFbo)
      gl.deleteFramebuffer(dstFbo)
    }
  }
}

function defaultWebGl2Factory (width: number, height: number): WebGl2ReadbackTarget | null {
  let gl: WebGL2RenderingContext | null = null
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height)
    gl = canvas.getContext('webgl2')
  } else if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    gl = canvas.getContext('webgl2')
  }
  if (gl === null) return null
  return createWebGl2ReadbackTarget(gl, width, height)
}

export async function createGpuCaptureSampler (options: CaptureGpuOptions): Promise<GpuCaptureSampler> {
  const gridW = options.gridWidth ?? GPU_CAPTURE_GRID_W
  const gridH = options.gridHeight ?? GPU_CAPTURE_GRID_H
  const readbackIntervalMs = options.readbackIntervalMs ?? GPU_READBACK_INTERVAL_MS
  const createCanvas2d = options.createCanvas2d ?? defaultCanvas2dFactory
  const createWebGl2 = options.createWebGl2 ?? defaultWebGl2Factory

  let layout = options.layout
  let crop = options.crop
  let border = options.border ?? NO_BORDER
  let cpuSampler = createSampler({
    layout,
    width: gridW,
    height: gridH,
    ...(crop !== undefined ? { crop } : {})
  })
  cpuSampler.setBorder(border)
  const decoder = createRgbaDecoder(gridW, gridH)
  const linearGrid = { width: gridW, height: gridH, data: new Float32Array(gridW * gridH * 3) }
  let colors = allocLedColors(layout.length)
  let lastReadbackAt = -Infinity
  let destroyed = false

  let skipWebGpu = !options.optIn
  let gpuDevice: GpuDeviceLike | null = null
  let gpuExtPipeline: unknown = null
  let gpuTexPipeline: unknown = null
  let gpuSamplerResource: unknown = null
  let gpuBoxesBuffer: GpuBufferLike | null = null
  let gpuOutBuffer: GpuBufferLike | null = null
  let gpuReadbackBuffer: GpuBufferLike | null = null
  let gpuUniformBuffer: GpuBufferLike | null = null
  let gpuUploadTexture: GpuTextureLike | null = null
  let gpuUploadW = 0
  let gpuUploadH = 0
  let webgl2Target: WebGl2ReadbackTarget | null = null
  let canvas2dTarget: Canvas2dReadbackTarget | null = null
  let currentTier: CaptureGpuTier = 'canvas2d'

  const GPU_BUFFER_USAGE = {
    MAP_READ: 0x0001,
    COPY_SRC: 0x0004,
    COPY_DST: 0x0008,
    UNIFORM: 0x0040,
    STORAGE: 0x0080
  }
  const GPU_TEXTURE_USAGE = {
    COPY_DST: 0x0002,
    TEXTURE_BINDING: 0x0004,
    RENDER_ATTACHMENT: 0x0010
  }
  const GPU_MAP_MODE_READ = 0x0001

  const destroyGpuResources = (): void => {
    try { gpuBoxesBuffer?.destroy?.() } catch { /* ignore */ }
    try { gpuOutBuffer?.destroy?.() } catch { /* ignore */ }
    try { gpuReadbackBuffer?.destroy?.() } catch { /* ignore */ }
    try { gpuUniformBuffer?.destroy?.() } catch { /* ignore */ }
    try { gpuUploadTexture?.destroy?.() } catch { /* ignore */ }
    try { gpuDevice?.destroy?.() } catch { /* ignore */ }
    gpuBoxesBuffer = null
    gpuOutBuffer = null
    gpuReadbackBuffer = null
    gpuUniformBuffer = null
    gpuUploadTexture = null
    gpuUploadW = 0
    gpuUploadH = 0
    gpuExtPipeline = null
    gpuTexPipeline = null
    gpuSamplerResource = null
    gpuDevice = null
  }

  const updateGpuBuffers = (device: GpuDeviceLike): void => {
    const ledCount = Math.max(1, layout.length)
    const boxBytes = ledCount * 16
    const outBytes = ledCount * 16
    gpuBoxesBuffer?.destroy?.()
    gpuOutBuffer?.destroy?.()
    gpuReadbackBuffer?.destroy?.()
    gpuUniformBuffer?.destroy?.()

    gpuBoxesBuffer = device.createBuffer({
      size: boxBytes,
      usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST
    })
    gpuOutBuffer = device.createBuffer({
      size: outBytes,
      usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_SRC
    })
    gpuReadbackBuffer = device.createBuffer({
      size: outBytes,
      usage: GPU_BUFFER_USAGE.MAP_READ | GPU_BUFFER_USAGE.COPY_DST
    })
    gpuUniformBuffer = device.createBuffer({
      size: 16,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST
    })

    const packed = packEffectiveBoxes(layout, gridW, gridH, crop, border)
    device.queue.writeBuffer(gpuBoxesBuffer, 0, packed.length > 0 ? packed : new Float32Array(4))
    device.queue.writeBuffer(gpuUniformBuffer, 0, new Uint32Array([layout.length, gridW, gridH, 0]))
  }

  const downgradeFromWebGpu = (reason: string): void => {
    skipWebGpu = true
    destroyGpuResources()
    if (webgl2Target === null) {
      webgl2Target = createWebGl2(gridW, gridH)
    }
    if (webgl2Target !== null) {
      currentTier = 'webgl2'
    } else {
      if (canvas2dTarget === null) canvas2dTarget = createCanvas2d(gridW, gridH)
      currentTier = 'canvas2d'
    }
    options.onTierChange?.(currentTier, reason)
  }

  const init = async (): Promise<void> => {
    if (!skipWebGpu) {
      const nav = options.navigator ?? (globalThis as { navigator?: GpuNavigatorLike }).navigator
      if (nav?.gpu !== undefined) {
        try {
          const adapter = await nav.gpu.requestAdapter({ powerPreference: 'low-power' })
          const device = adapter !== null ? await adapter.requestDevice() : null
          if (device !== null) {
            gpuDevice = device
            const extModule = device.createShaderModule({ code: WGSL_EXTERNAL_TEXTURE_SHADER })
            const texModule = device.createShaderModule({ code: WGSL_TEXTURE_2D_SHADER })
            gpuExtPipeline = device.createComputePipeline({
              layout: 'auto',
              compute: { module: extModule, entryPoint: 'main' }
            })
            gpuTexPipeline = device.createComputePipeline({
              layout: 'auto',
              compute: { module: texModule, entryPoint: 'main' }
            })
            gpuSamplerResource = device.createSampler({ magFilter: 'linear', minFilter: 'linear' })
            updateGpuBuffers(device)
            currentTier = 'webgpu'
            void device.lost?.then((info) => {
              if (!destroyed && gpuDevice === device) {
                downgradeFromWebGpu(info?.message ?? info?.reason ?? 'WebGPU device lost')
              }
            })
            return
          }
        } catch {
          destroyGpuResources()
        }
      }
      skipWebGpu = true
    }

    if (options.optIn) {
      webgl2Target = createWebGl2(gridW, gridH)
      if (webgl2Target !== null) {
        currentTier = 'webgl2'
        return
      }
    }

    canvas2dTarget = createCanvas2d(gridW, gridH)
    currentTier = 'canvas2d'
  }

  await init()

  const ensureUploadTexture = (device: GpuDeviceLike, w: number, h: number): GpuTextureLike => {
    if (gpuUploadTexture !== null && gpuUploadW === w && gpuUploadH === h) {
      return gpuUploadTexture
    }
    gpuUploadTexture?.destroy?.()
    gpuUploadTexture = device.createTexture({
      size: [w, h],
      format: 'rgba8unorm',
      usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.COPY_DST | GPU_TEXTURE_USAGE.RENDER_ATTACHMENT
    })
    gpuUploadW = w
    gpuUploadH = h
    return gpuUploadTexture
  }

  const runComputeAndReadback = async (
    device: GpuDeviceLike,
    pipeline: unknown,
    bindEntries: Array<{ binding: number; resource: unknown }>
  ): Promise<boolean> => {
    if (gpuOutBuffer === null || gpuReadbackBuffer === null) return false
    const bindGroup = device.createBindGroup({
      layout: (pipeline as { getBindGroupLayout?: (index: number) => unknown }).getBindGroupLayout?.(0),
      entries: bindEntries
    })
    const encoder = device.createCommandEncoder()
    const pass = encoder.beginComputePass()
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, bindGroup)
    pass.dispatchWorkgroups(Math.max(1, Math.ceil(layout.length / 64)))
    pass.end()
    encoder.copyBufferToBuffer(gpuOutBuffer, 0, gpuReadbackBuffer, 0, Math.max(1, layout.length) * 16)
    device.queue.submit([encoder.finish()])
    await gpuReadbackBuffer.mapAsync(GPU_MAP_MODE_READ)
    try {
      const mapped = new Float32Array(gpuReadbackBuffer.getMappedRange())
      for (let led = 0; led < layout.length; led++) {
        colors[led * 3] = mapped[led * 4] ?? 0
        colors[led * 3 + 1] = mapped[led * 4 + 1] ?? 0
        colors[led * 3 + 2] = mapped[led * 4 + 2] ?? 0
      }
    } finally {
      gpuReadbackBuffer.unmap()
    }
    return true
  }

  const readFallbackRgba = (source: CaptureFrameSource): Uint8ClampedArray | null => {
    if (webgl2Target !== null) {
      const data = webgl2Target.readRgba(source, gridW, gridH)
      if (data !== null) return data
    }
    if (canvas2dTarget === null) canvas2dTarget = createCanvas2d(gridW, gridH)
    return canvas2dTarget?.readRgba(source, gridW, gridH) ?? null
  }

  const maybeReadLowRateRgba = (source: CaptureFrameSource, now: number): Uint8ClampedArray | null => {
    if (now - lastReadbackAt < readbackIntervalMs) return null
    lastReadbackAt = now
    if (canvas2dTarget === null) canvas2dTarget = createCanvas2d(gridW, gridH)
    return canvas2dTarget?.readRgba(source, gridW, gridH) ?? null
  }

  const uploadViaCopyOrBitmap = async (
    device: GpuDeviceLike,
    source: CaptureFrameSource
  ): Promise<GpuTextureLike | null> => {
    if (isVideoFrameLike(source)) {
      const w = source.displayWidth ?? source.codedWidth ?? gridW
      const h = source.displayHeight ?? source.codedHeight ?? gridH
      const fmt = source.format
      if (typeof source.copyTo === 'function' && (fmt === 'RGBA' || fmt === 'RGBX') && typeof device.queue.writeTexture === 'function') {
        const rgba = new Uint8Array(w * h * 4)
        await source.copyTo(rgba, { format: 'RGBA' })
        const tex = ensureUploadTexture(device, w, h)
        device.queue.writeTexture({ texture: tex }, rgba, { bytesPerRow: w * 4, rowsPerImage: h }, [w, h])
        return tex
      }
      const bmpFn = options.createBitmap ?? (typeof createImageBitmap === 'function' ? (f) => createImageBitmap(f as unknown as ImageBitmapSource) : undefined)
      if (bmpFn !== undefined && typeof device.queue.copyExternalImageToTexture === 'function') {
        const bmp = await bmpFn(source)
        try {
          const bw = bmp.width || w
          const bh = bmp.height || h
          const tex = ensureUploadTexture(device, bw, bh)
          device.queue.copyExternalImageToTexture({ source: bmp }, { texture: tex }, [bw, bh])
          return tex
        } finally {
          bmp.close?.()
        }
      }
      return null
    }

    if (typeof device.queue.copyExternalImageToTexture === 'function') {
      const w = (source as { videoWidth?: number; width?: number }).videoWidth ?? (source as { width?: number }).width ?? gridW
      const h = (source as { videoHeight?: number; height?: number }).videoHeight ?? (source as { height?: number }).height ?? gridH
      const tex = ensureUploadTexture(device, w, h)
      device.queue.copyExternalImageToTexture({ source }, { texture: tex }, [w, h])
      return tex
    }
    return null
  }

  return {
    tier (): CaptureGpuTier {
      return currentTier
    },

    setLayout (nextLayout: readonly LedRect[], nextCrop?: CropRect, nextBorder: Readonly<Border> = NO_BORDER): void {
      layout = nextLayout
      crop = nextCrop
      border = nextBorder
      cpuSampler = createSampler({
        layout,
        width: gridW,
        height: gridH,
        ...(crop !== undefined ? { crop } : {})
      })
      cpuSampler.setBorder(border)
      if (colors.length !== layout.length * 3) {
        colors = allocLedColors(layout.length)
      }
      if (gpuDevice !== null) {
        updateGpuBuffers(gpuDevice)
      }
    },

    async sampleFrame (source: CaptureFrameSource, now: number): Promise<CaptureGpuSampleResult | null> {
      if (destroyed) return null
      try {
        if (!skipWebGpu && gpuDevice !== null && gpuBoxesBuffer !== null && gpuOutBuffer !== null && gpuUniformBuffer !== null) {
          const device = gpuDevice
          // Pipeline A: zero-copy importExternalTexture
          if (typeof device.importExternalTexture === 'function' && gpuExtPipeline !== null && gpuSamplerResource !== null) {
            try {
              const external = device.importExternalTexture({ source })
              const ok = await runComputeAndReadback(device, gpuExtPipeline, [
                { binding: 0, resource: external },
                { binding: 1, resource: gpuSamplerResource },
                { binding: 2, resource: { buffer: gpuBoxesBuffer } },
                { binding: 3, resource: { buffer: gpuOutBuffer } },
                { binding: 4, resource: { buffer: gpuUniformBuffer } }
              ])
              if (ok) {
                const rgba = maybeReadLowRateRgba(source, now)
                return {
                  tier: 'webgpu',
                  colors,
                  rgba,
                  pipelinePath: 'external-texture'
                }
              }
            } catch {
              // Fall through to Pipeline B (texture_2d<f32> via copyTo / ImageBitmap).
            }
          }

          // Pipeline B: copyTo / ImageBitmap -> texture_2d<f32>
          if (gpuTexPipeline !== null) {
            try {
              const tex = await uploadViaCopyOrBitmap(device, source)
              if (tex !== null) {
                const ok = await runComputeAndReadback(device, gpuTexPipeline, [
                  { binding: 0, resource: tex.createView() },
                  { binding: 1, resource: { buffer: gpuBoxesBuffer } },
                  { binding: 2, resource: { buffer: gpuOutBuffer } },
                  { binding: 3, resource: { buffer: gpuUniformBuffer } }
                ])
                if (ok) {
                  const rgba = maybeReadLowRateRgba(source, now)
                  return {
                    tier: 'webgpu',
                    colors,
                    rgba,
                    pipelinePath: 'copy-texture'
                  }
                }
              }
            } catch {
              downgradeFromWebGpu('WebGPU pipeline failure')
            }
          }
        }

        // WebGL2 or Canvas 2D readback + exact linear reduction
        const rgba = readFallbackRgba(source)
        if (rgba === null) return null
        if (rgba.length === gridW * gridH * 4) {
          decoder.decode(rgba, linearGrid)
          cpuSampler.sample(linearGrid, colors, 'mean')
        } else {
          reduceRgbaMeanLinear(rgba, gridW, gridH, layout, colors, crop, border)
        }
        return {
          tier: currentTier === 'webgpu' ? 'canvas2d' : currentTier,
          colors,
          rgba,
          pipelinePath: currentTier === 'webgl2' ? 'webgl2' : 'canvas2d'
        }
      } finally {
        safeCloseSource(source)
      }
    },

    destroy (): void {
      destroyed = true
      destroyGpuResources()
      webgl2Target?.destroy?.()
      webgl2Target = null
      canvas2dTarget?.destroy?.()
      canvas2dTarget = null
    }
  }
}
