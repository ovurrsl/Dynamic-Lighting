'use client'

import { useEffect, useRef, useState } from 'react'

import type { LedRect } from '#lib/engine/types'
import { parsePreviewColor } from '#lib/preview'
import { choosePreviewTier, type PreviewTier } from '#lib/preview-tier'
import { createVisibilityLoop } from '#lib/preview-visibility'

/** Structural WebGPU types. This TypeScript DOM lib does not ship them. */
interface GpuDevice {
  lost: Promise<unknown>
  destroy (): void
  createShaderModule (desc: { code: string }): unknown
  createRenderPipeline (desc: unknown): GpuPipeline
  createBuffer (desc: { size: number, usage: number }): GpuBuffer
  createBindGroup (desc: unknown): unknown
  createCommandEncoder (): GpuEncoder
  queue: { writeBuffer (buffer: GpuBuffer, offset: number, data: BufferSource): void, submit (commands: unknown[]): void }
}
interface GpuBuffer { destroy (): void }
interface GpuPipeline { getBindGroupLayout (index: number): unknown }
interface GpuPass { setPipeline (p: GpuPipeline): void, setBindGroup (i: number, b: unknown): void, draw (v: number, n: number): void, end (): void }
interface GpuEncoder { beginRenderPass (desc: unknown): GpuPass, finish (): unknown }
interface GpuCanvas {
  configure (desc: unknown): void
  getCurrentTexture (): { createView (): unknown }
}
interface GpuApi {
  requestAdapter (): Promise<{ requestDevice (): Promise<GpuDevice> } | null>
  getPreferredCanvasFormat (): string
}
const GPU_STORAGE = 0x80
const GPU_COPY_DST = 0x08

/**
 * Colour preview for the strip. WebGPU when a device is actually obtained,
 * otherwise WebGL2, otherwise Canvas 2D. The layout editor keeps the SVG
 * frame. Capture does not use this component.
 */
export function LedColorPreview ({
  rects,
  aspectRatio,
  colorAt,
  label
}: {
  rects: LedRect[]
  aspectRatio: number
  colorAt: (index: number, count: number) => string
  label: string
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const colorAtRef = useRef(colorAt)
  colorAtRef.current = colorAt
  const deviceRef = useRef<GpuDevice | null>(null)
  const [renderTier, setRenderTier] = useState<PreviewTier>('canvas2d')
  const [tierReady, setTierReady] = useState(false)

  useEffect(() => {
    let cancelled = false

    const acquire = async (skipWebGPU: boolean): Promise<void> => {
      const gpu = (navigator as Navigator & { gpu?: GpuApi }).gpu
      const opened: { device: GpuDevice | null } = { device: null }
      const tier = await choosePreviewTier({
        ...(gpu === undefined ? {} : {
          requestAdapter: async () => {
            const adapter = await gpu.requestAdapter()
            if (adapter === null) return null
            return {
              requestDevice: async () => {
                const next = await adapter.requestDevice()
                opened.device = next
                return next
              }
            }
          }
        }),
        webgl2: typeof WebGL2RenderingContext !== 'undefined',
        canvas2d: typeof CanvasRenderingContext2D !== 'undefined'
      }, { skipWebGPU })
      if (cancelled) {
        opened.device?.destroy()
        return
      }
      deviceRef.current?.destroy()
      deviceRef.current = opened.device
      const used: PreviewTier = tier === 'webgpu' && opened.device !== null ? 'webgpu' : (tier === 'webgpu' ? 'webgl2' : tier)
      setRenderTier(used)
      setTierReady(true)
      if (opened.device !== null) {
        void opened.device.lost.then(() => {
          if (cancelled) return
          deviceRef.current?.destroy()
          deviceRef.current = null
          void acquire(true)
        })
      }
    }

    void acquire(false)
    return () => {
      cancelled = true
      deviceRef.current?.destroy()
      deviceRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!tierReady) return
    const canvas = canvasRef.current
    if (canvas === null) return
    canvas.dataset.previewTier = renderTier

    let cancelled = false

    const paint = (): void => {
      if (typeof document !== 'undefined' && document.hidden) return
      const cells = cellsFrom(canvas, rects, colorAtRef.current)
      if (renderTier === 'webgpu' && deviceRef.current !== null) {
        try {
          drawWebGPU(canvas, deviceRef.current, cells)
          return
        } catch {
          deviceRef.current.destroy()
          deviceRef.current = null
          if (!cancelled) setRenderTier('webgl2')
          return
        }
      }
      if (renderTier === 'webgl2') {
        const gl = canvas.getContext('webgl2')
        if (gl !== null) {
          drawWebGL2(gl, canvas, cells)
          return
        }
        if (!cancelled) setRenderTier('canvas2d')
        return
      }
      drawCanvas2D(canvas, cells)
    }

    const loop = createVisibilityLoop({
      intervalMs: 100,
      isHidden: () => typeof document !== 'undefined' && document.hidden === true,
      onTick: paint,
      subscribeVisibility: (onChange) => {
        if (typeof document === 'undefined') return () => {}
        document.addEventListener('visibilitychange', onChange)
        return () => document.removeEventListener('visibilitychange', onChange)
      },
      setTimer: (fn, ms) => window.setInterval(fn, ms),
      clearTimer: (handle) => window.clearInterval(handle as ReturnType<typeof setInterval>)
    })

    loop.start()
    return () => {
      cancelled = true
      loop.stop()
    }
  }, [rects, renderTier, tierReady])

  const safeAspect = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 16 / 9

  return (
    <canvas
      key={renderTier}
      ref={canvasRef}
      aria-label={label}
      className="w-full rounded-lg bg-black/80"
      data-preview-tier={tierReady ? renderTier : 'pending'}
      height={360}
      role="img"
      style={{ aspectRatio: String(safeAspect) }}
      width={Math.round(360 * safeAspect)}
    />
  )
}

interface Cell { x: number, y: number, w: number, h: number, rgb: [number, number, number] }

function cellsFrom (
  canvas: HTMLCanvasElement,
  rects: LedRect[],
  colorAt: (index: number, count: number) => string
): Cell[] {
  const width = canvas.width
  const height = canvas.height
  const cells: Cell[] = []
  for (let at = 0; at < rects.length; at += 1) {
    const rect = rects[at]
    if (rect === undefined) continue
    const w = (rect.xMax - rect.xMin) * width
    const h = (rect.yMax - rect.yMin) * height
    if (w <= 0 || h <= 0) continue
    cells.push({
      x: rect.xMin * width,
      y: rect.yMin * height,
      w,
      h,
      rgb: parsePreviewColor(colorAt(at, rects.length))
    })
  }
  return cells
}

function drawCanvas2D (canvas: HTMLCanvasElement, cells: Cell[]): void {
  const ctx = canvas.getContext('2d')
  if (ctx === null) return
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  for (const cell of cells) {
    ctx.fillStyle = `rgb(${cell.rgb[0]} ${cell.rgb[1]} ${cell.rgb[2]})`
    ctx.fillRect(cell.x, cell.y, cell.w, cell.h)
  }
}

function drawWebGL2 (gl: WebGL2RenderingContext, canvas: HTMLCanvasElement, cells: Cell[]): void {
  gl.viewport(0, 0, canvas.width, canvas.height)
  gl.clearColor(0, 0, 0, 1)
  gl.clear(gl.COLOR_BUFFER_BIT)
  gl.enable(gl.SCISSOR_TEST)
  for (const cell of cells) {
    gl.scissor(cell.x, canvas.height - cell.y - cell.h, Math.max(1, cell.w), Math.max(1, cell.h))
    gl.clearColor(cell.rgb[0] / 255, cell.rgb[1] / 255, cell.rgb[2] / 255, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
  }
  gl.disable(gl.SCISSOR_TEST)
}

const gpuPipelines = new WeakMap<GpuDevice, GpuPipeline>()

function drawWebGPU (canvas: HTMLCanvasElement, device: GpuDevice, cells: Cell[]): void {
  const gpu = (navigator as Navigator & { gpu?: GpuApi }).gpu
  if (gpu === undefined) throw new Error('no webgpu')
  const context = canvas.getContext('webgpu') as GpuCanvas | null
  if (context === null) throw new Error('no webgpu context')
  const format = gpu.getPreferredCanvasFormat()
  let pipeline = gpuPipelines.get(device)
  if (pipeline === undefined) {
    const shader = device.createShaderModule({
      code: `
struct VsOut { @builtin(position) pos: vec4f, @location(0) color: vec4f }
struct Quad { rect: vec4f, color: vec4f }
@group(0) @binding(0) var<storage, read> quads: array<Quad>;
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VsOut {
  let q = quads[ii];
  var corner = vec2f(0.0, 0.0);
  if (vi == 1u || vi == 3u || vi == 5u) { corner.x = 1.0; }
  if (vi == 2u || vi == 4u || vi == 5u) { corner.y = 1.0; }
  let px = q.rect.x + corner.x * q.rect.z;
  let py = q.rect.y + corner.y * q.rect.w;
  var out: VsOut;
  out.pos = vec4f(px * 2.0 - 1.0, 1.0 - py * 2.0, 0.0, 1.0);
  out.color = q.color;
  return out;
}
@fragment fn fs(in: VsOut) -> @location(0) vec4f { return in.color; }
`
    })
    pipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: shader, entryPoint: 'vs' },
      fragment: { module: shader, entryPoint: 'fs', targets: [{ format }] },
      primitive: { topology: 'triangle-list' }
    })
    gpuPipelines.set(device, pipeline)
  }
  context.configure({ device, format, alphaMode: 'opaque' })
  const data = new Float32Array(Math.max(1, cells.length) * 8)
  cells.forEach((cell, i) => {
    const o = i * 8
    data[o] = cell.x / canvas.width
    data[o + 1] = cell.y / canvas.height
    data[o + 2] = Math.max(cell.w, 1) / canvas.width
    data[o + 3] = Math.max(cell.h, 1) / canvas.height
    data[o + 4] = cell.rgb[0] / 255
    data[o + 5] = cell.rgb[1] / 255
    data[o + 6] = cell.rgb[2] / 255
    data[o + 7] = 1
  })
  const buffer = device.createBuffer({
    size: Math.max(32, data.byteLength),
    usage: GPU_STORAGE | GPU_COPY_DST
  })
  device.queue.writeBuffer(buffer, 0, data)
  const bind = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer } }]
  })
  const encoder = device.createCommandEncoder()
  const view = context.getCurrentTexture().createView()
  const pass = encoder.beginRenderPass({
    colorAttachments: [{
      view,
      clearValue: { r: 0, g: 0, b: 0, a: 1 },
      loadOp: 'clear',
      storeOp: 'store'
    }]
  })
  pass.setPipeline(pipeline)
  pass.setBindGroup(0, bind)
  if (cells.length > 0) pass.draw(6, cells.length)
  pass.end()
  device.queue.submit([encoder.finish()])
  buffer.destroy()
}
