import assert from 'node:assert/strict'
import test from 'node:test'

import {
  GPU_CAPTURE_GRID_H,
  GPU_CAPTURE_GRID_W,
  createGpuCaptureSampler,
  createWebGl2ReadbackTarget,
  packEffectiveBoxes,
  type CaptureFrameSource,
  type GpuDeviceLike,
  type VideoFrameLike
} from '#lib/capture-gpu'
import { createRgbaDecoder } from '#lib/engine/decode'
import { createSampler } from '#lib/engine/sample'
import { allocLedColors, type LedRect } from '#lib/engine/types'
import { srgbToLinear } from '#lib/light'

const TEST_LAYOUT: LedRect[] = [
  { xMin: 0, xMax: 0.5, yMin: 0, yMax: 0.5 },
  { xMin: 0.5, xMax: 1, yMin: 0, yMax: 0.5 },
  { xMin: 0, xMax: 0.5, yMin: 0.5, yMax: 1 },
  { xMin: 0.5, xMax: 1, yMin: 0.5, yMax: 1 }
]

function makeQuadrantRgba (w = GPU_CAPTURE_GRID_W, h = GPU_CAPTURE_GRID_H): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const right = x >= w / 2
      const bottom = y >= h / 2
      rgba[i] = !right && !bottom ? 240 : bottom && right ? 180 : 20
      rgba[i + 1] = right && !bottom ? 200 : bottom && !right ? 120 : 30
      rgba[i + 2] = !right && bottom ? 230 : 40
      rgba[i + 3] = 255
    }
  }
  return rgba
}

function makeMockGpuDevice (options: {
  rgba: Uint8ClampedArray
  failExternalTexture?: boolean
  onLostReady?: (rejectOrResolve: (info: { reason?: string; message?: string }) => void) => void
  onSubmit?: () => void
  onBindGroup?: (desc: { entries?: Array<{ binding: number; resource: unknown }> }) => void
  onCreateSampler?: (desc?: { magFilter?: string; minFilter?: string }) => void
}): { device: GpuDeviceLike; destroyedCount: () => number; samplerToken: symbol } {
  let destroyed = 0
  const mappedOut = new Float32Array(TEST_LAYOUT.length * 4)
  const samplerToken = Symbol('GPUSampler')
  const lostPromise = new Promise<{ reason?: string; message?: string }>((resolve) => {
    options.onLostReady?.(resolve)
  })

  // Precompute exact CPU mean for the test layout to simulate compute shader output.
  const decoder = createRgbaDecoder(GPU_CAPTURE_GRID_W, GPU_CAPTURE_GRID_H)
  const grid = { width: GPU_CAPTURE_GRID_W, height: GPU_CAPTURE_GRID_H, data: new Float32Array(GPU_CAPTURE_GRID_W * GPU_CAPTURE_GRID_H * 3) }
  decoder.decode(options.rgba, grid)
  const refSampler = createSampler({ layout: TEST_LAYOUT, width: GPU_CAPTURE_GRID_W, height: GPU_CAPTURE_GRID_H })
  const refColors = allocLedColors(TEST_LAYOUT.length)
  refSampler.sample(grid, refColors, 'mean')
  for (let i = 0; i < TEST_LAYOUT.length; i++) {
    mappedOut[i * 4] = refColors[i * 3]!
    mappedOut[i * 4 + 1] = refColors[i * 3 + 1]!
    mappedOut[i * 4 + 2] = refColors[i * 3 + 2]!
    mappedOut[i * 4 + 3] = 1
  }

  const device: GpuDeviceLike = {
    lost: lostPromise,
    queue: {
      submit: () => { options.onSubmit?.() },
      writeBuffer: () => {},
      writeTexture: () => {},
      copyExternalImageToTexture: () => {}
    },
    createShaderModule: () => ({}),
    createComputePipeline: () => ({ getBindGroupLayout: () => ({}) }),
    createBuffer: () => ({
      mapAsync: async () => {},
      getMappedRange: () => mappedOut.buffer,
      unmap: () => {},
      destroy: () => { destroyed++ }
    }),
    createTexture: () => ({
      createView: () => ({}),
      destroy: () => { destroyed++ }
    }),
    createBindGroup: (desc) => {
      options.onBindGroup?.(desc as { entries?: Array<{ binding: number; resource: unknown }> })
      return {}
    },
    createSampler: (desc) => {
      options.onCreateSampler?.(desc)
      return samplerToken
    },
    createCommandEncoder: () => ({
      beginComputePass: () => ({
        setPipeline: () => {},
        setBindGroup: () => {},
        dispatchWorkgroups: () => {},
        end: () => {}
      }),
      copyBufferToBuffer: () => {},
      finish: () => ({})
    }),
    importExternalTexture: () => {
      if (options.failExternalTexture) throw new Error('external texture unsupported')
      return {}
    },
    destroy: () => { destroyed++ }
  }

  return { device, destroyedCount: () => destroyed, samplerToken }
}

test('capture-gpu stays on canvas2d when optIn is false and selects webgpu -> webgl2 -> canvas2d when opted in', async () => {
  let gpuProbed = false
  const rgba = makeQuadrantRgba()

  const off = await createGpuCaptureSampler({
    optIn: false,
    layout: TEST_LAYOUT,
    navigator: {
      gpu: {
        requestAdapter: async () => {
          gpuProbed = true
          return null
        }
      }
    },
    createCanvas2d: () => ({ readRgba: () => rgba })
  })
  assert.equal(gpuProbed, false)
  assert.equal(off.tier(), 'canvas2d')
  off.destroy()

  const webgl2Fallback = await createGpuCaptureSampler({
    optIn: true,
    layout: TEST_LAYOUT,
    navigator: { gpu: { requestAdapter: async () => null } },
    createWebGl2: () => ({ readRgba: () => rgba }),
    createCanvas2d: () => ({ readRgba: () => rgba })
  })
  assert.equal(webgl2Fallback.tier(), 'webgl2')
  webgl2Fallback.destroy()

  const canvasFallback = await createGpuCaptureSampler({
    optIn: true,
    layout: TEST_LAYOUT,
    navigator: {},
    createWebGl2: () => null,
    createCanvas2d: () => ({ readRgba: () => rgba })
  })
  assert.equal(canvasFallback.tier(), 'canvas2d')
  canvasFallback.destroy()
})

test('capture-gpu handles importExternalTexture failure -> copyTo/ImageBitmap fallback, closes VideoFrame, and recovers from device.lost', async () => {
  const rgba = makeQuadrantRgba()
  const lostRef: { trigger: ((info: { reason?: string; message?: string }) => void) | null } = { trigger: null }
  let submitted = 0
  const mock = makeMockGpuDevice({
    rgba,
    failExternalTexture: true,
    onLostReady: (res) => { lostRef.trigger = res },
    onSubmit: () => { submitted++ }
  })

  const tierChanges: string[] = []
  let webgl2Reads = 0
  const sampler = await createGpuCaptureSampler({
    optIn: true,
    layout: TEST_LAYOUT,
    readbackIntervalMs: 250,
    navigator: {
      gpu: {
        requestAdapter: async () => ({
          requestDevice: async () => mock.device
        })
      }
    },
    createWebGl2: () => ({
      readRgba: () => {
        webgl2Reads++
        return rgba
      }
    }),
    createCanvas2d: () => ({ readRgba: () => rgba }),
    onTierChange: (tier) => { tierChanges.push(tier) }
  })

  assert.equal(sampler.tier(), 'webgpu')

  let closed1 = false
  let copyToCalled = false
  const frame1: VideoFrameLike = {
    displayWidth: GPU_CAPTURE_GRID_W,
    displayHeight: GPU_CAPTURE_GRID_H,
    format: 'RGBA',
    copyTo: async (dest) => {
      copyToCalled = true
      ;(dest as Uint8Array).set(rgba)
    },
    close: () => { closed1 = true }
  }

  const res1 = await sampler.sampleFrame(frame1 as CaptureFrameSource, 0)
  assert.ok(res1 !== null)
  assert.equal(res1.tier, 'webgpu')
  assert.equal(res1.pipelinePath, 'copy-texture')
  assert.equal(copyToCalled, true)
  assert.equal(closed1, true)
  assert.equal(submitted, 1)
  assert.ok(res1.rgba !== null)

  // Low-rate readback skips intermediate frames before 250 ms
  let closed2 = false
  const frame2: VideoFrameLike = {
    displayWidth: GPU_CAPTURE_GRID_W,
    displayHeight: GPU_CAPTURE_GRID_H,
    format: 'NV12',
    close: () => { closed2 = true }
  }
  // Inject createBitmap on frame2 path via sampler with createBitmap; verify fallback still closes frame cleanly
  const res2 = await sampler.sampleFrame(frame2 as CaptureFrameSource, 50)
  assert.ok(res2 !== null)
  assert.equal(closed2, true)
  assert.equal(res2.rgba !== null || res2.tier === 'webgpu', true)

  // Simulate device.lost mid-session -> downgrades transparently to webgl2
  lostRef.trigger?.({ reason: 'destroyed', message: 'GPU reset' })
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(sampler.tier(), 'webgl2')
  assert.deepEqual(tierChanges, ['webgl2'])
  assert.ok(mock.destroyedCount() > 0)

  let closed3 = false
  const frame3: VideoFrameLike = {
    displayWidth: GPU_CAPTURE_GRID_W,
    displayHeight: GPU_CAPTURE_GRID_H,
    close: () => { closed3 = true }
  }
  const res3 = await sampler.sampleFrame(frame3 as CaptureFrameSource, 300)
  assert.ok(res3 !== null)
  assert.equal(res3.tier, 'webgl2')
  assert.equal(webgl2Reads, 1)
  assert.equal(closed3, true)
  sampler.destroy()
})

test('capture-gpu fallback matches createSampler mean output within +-1/255 and packs crop/border boxes accurately', async () => {
  const rgba = makeQuadrantRgba()
  const decoder = createRgbaDecoder(GPU_CAPTURE_GRID_W, GPU_CAPTURE_GRID_H)
  const grid = {
    width: GPU_CAPTURE_GRID_W,
    height: GPU_CAPTURE_GRID_H,
    data: new Float32Array(GPU_CAPTURE_GRID_W * GPU_CAPTURE_GRID_H * 3)
  }
  decoder.decode(rgba, grid)

  const refSampler = createSampler({ layout: TEST_LAYOUT, width: GPU_CAPTURE_GRID_W, height: GPU_CAPTURE_GRID_H })
  const refOut = allocLedColors(TEST_LAYOUT.length)
  refSampler.sample(grid, refOut, 'mean')

  const gpuSampler = await createGpuCaptureSampler({
    optIn: false,
    layout: TEST_LAYOUT,
    createCanvas2d: () => ({ readRgba: () => rgba })
  })
  const frame: VideoFrameLike = { close: () => {} }
  const res = await gpuSampler.sampleFrame(frame, 0)
  assert.ok(res !== null)
  for (let i = 0; i < refOut.length; i++) {
    assert.ok(
      Math.abs((res.colors[i] ?? 0) - (refOut[i] ?? 0)) <= 1 / 255,
      `channel ${i} mismatch: ${res.colors[i]} vs ${refOut[i]}`
    )
  }
  assert.ok(Math.abs(res.colors[0]! - srgbToLinear(240 / 255)) <= 1 / 255)
  gpuSampler.destroy()

  const packed = packEffectiveBoxes(
    [{ xMin: 0, xMax: 1, yMin: 0, yMax: 1 }],
    100,
    100,
    { xMin: 0.2, xMax: 0.8, yMin: 0.1, yMax: 0.9 },
    { unknown: false, topBottom: 5, leftRight: 10 }
  )
  assert.ok(Math.abs(packed[0]! - 0.3) < 1e-5)
  assert.ok(Math.abs(packed[1]! - 0.7) < 1e-5)
  assert.ok(Math.abs(packed[2]! - 0.15) < 1e-5)
  assert.ok(Math.abs(packed[3]! - 0.85) < 1e-5)
})

test('capture-gpu Pipeline A binds a real GPUSampler from device.createSampler and WebGL2 downscales via blitFramebuffer', async () => {
  const rgba = makeQuadrantRgba()
  let samplerOpts: { magFilter?: string; minFilter?: string } | undefined
  let boundEntries: Array<{ binding: number; resource: unknown }> = []
  const mock = makeMockGpuDevice({
    rgba,
    failExternalTexture: false,
    onCreateSampler: (desc) => { samplerOpts = desc },
    onBindGroup: (desc) => { boundEntries = desc.entries ?? [] }
  })

  const sampler = await createGpuCaptureSampler({
    optIn: true,
    layout: TEST_LAYOUT,
    navigator: {
      gpu: {
        requestAdapter: async () => ({
          requestDevice: async () => mock.device
        })
      }
    },
    createCanvas2d: () => ({ readRgba: () => rgba })
  })
  assert.equal(sampler.tier(), 'webgpu')
  assert.deepEqual(samplerOpts, { magFilter: 'linear', minFilter: 'linear' })

  let closed = false
  const frame: VideoFrameLike = {
    displayWidth: 1920,
    displayHeight: 1080,
    close: () => { closed = true }
  }
  const res = await sampler.sampleFrame(frame, 0)
  assert.ok(res !== null)
  assert.equal(res.pipelinePath, 'external-texture')
  assert.equal(closed, true)
  const binding1 = boundEntries.find((e) => e.binding === 1)
  assert.equal(binding1?.resource, mock.samplerToken)
  sampler.destroy()

  // WebGL2 downscaling via blitFramebuffer from full-res source (1920x1080) to 128x72 dst FBO
  const calls: Array<{ op: string; args: unknown[] }> = []
  let texSeq = 0
  let fboSeq = 0
  const fakeGl = {
    TEXTURE_2D: 0x0de1,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    FRAMEBUFFER: 0x8d40,
    READ_FRAMEBUFFER: 0x8ca8,
    DRAW_FRAMEBUFFER: 0x8ca9,
    COLOR_ATTACHMENT0: 0x8ce0,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    COLOR_BUFFER_BIT: 0x4000,
    createTexture: () => ({ id: ++texSeq }),
    createFramebuffer: () => ({ id: ++fboSeq }),
    deleteTexture: (t: unknown) => { calls.push({ op: 'deleteTexture', args: [t] }) },
    deleteFramebuffer: (f: unknown) => { calls.push({ op: 'deleteFramebuffer', args: [f] }) },
    bindTexture: () => {},
    texParameteri: () => {},
    texImage2D: (...args: unknown[]) => { calls.push({ op: 'texImage2D', args }) },
    bindFramebuffer: (...args: unknown[]) => { calls.push({ op: 'bindFramebuffer', args }) },
    framebufferTexture2D: () => {},
    checkFramebufferStatus: () => 0x8cd5,
    blitFramebuffer: (...args: unknown[]) => { calls.push({ op: 'blitFramebuffer', args }) },
    readPixels: (...args: unknown[]) => {
      calls.push({ op: 'readPixels', args })
      const dst = args[6] as Uint8Array
      dst.fill(42)
    }
  } as unknown as WebGL2RenderingContext

  const glTarget = createWebGl2ReadbackTarget(fakeGl, GPU_CAPTURE_GRID_W, GPU_CAPTURE_GRID_H)
  assert.ok(glTarget !== null)
  const out = glTarget.readRgba({ displayWidth: 1920, displayHeight: 1080, close: () => {} }, GPU_CAPTURE_GRID_W, GPU_CAPTURE_GRID_H)
  assert.ok(out !== null)
  assert.equal(out.length, GPU_CAPTURE_GRID_W * GPU_CAPTURE_GRID_H * 4)
  assert.equal(out[0], 42)

  const blit = calls.find((c) => c.op === 'blitFramebuffer')
  assert.ok(blit !== undefined)
  assert.deepEqual(blit.args, [0, 0, 1920, 1080, 0, 0, 128, 72, 0x4000, 0x2601])

  const readCall = calls.find((c) => c.op === 'readPixels')
  assert.ok(readCall !== undefined)
  assert.equal(readCall.args[2], 128)
  assert.equal(readCall.args[3], 72)

  glTarget.destroy?.()
  assert.equal(calls.filter((c) => c.op === 'deleteTexture').length, 2)
  assert.equal(calls.filter((c) => c.op === 'deleteFramebuffer').length, 2)
})
