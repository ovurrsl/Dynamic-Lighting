import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { gzipSync } from 'node:zlib'

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const INITIAL_GZIP_BUDGET_BYTES = 250 * 1024

function findStaticForbiddenImports (source: string, modules: readonly string[]): string[] {
  const hits: string[] = []
  const staticImportRegex = /^\s*import\s+(?!type\b)[\s\S]*?\s+from\s+['"]([^'"]+)['"]/gm
  let match: RegExpExecArray | null
  while ((match = staticImportRegex.exec(source)) !== null) {
    const spec = match[1] ?? ''
    if (modules.includes(spec)) {
      hits.push(spec)
    }
  }
  return hits
}

test('entry pages and UI cards never statically import heavy capture/flasher/onnx/zod-io modules', () => {
  const forbidden = [
    'onnxruntime-web',
    'esptool-js',
    '#lib/browser-capture',
    '#lib/firmware-flasher',
    '#lib/audio-capture',
    '#lib/local-presets-io',
    '#lib/capture-gpu'
  ]
  const targets = [
    'app/page.tsx',
    'app/layout.tsx',
    'components/ControlPanel.tsx',
    'components/DeviceCard.tsx',
    'components/LayoutCard.tsx',
    'components/LocalPresetsCard.tsx'
  ]
  for (const rel of targets) {
    const source = readFileSync(join(ROOT, rel), 'utf8')
    const hits = findStaticForbiddenImports(source, forbidden)
    assert.deepEqual(hits, [], `${rel} must dynamically import heavy modules instead of static import: ${hits.join(', ')}`)
  }

  const localPresets = readFileSync(join(ROOT, 'lib', 'local-presets.ts'), 'utf8')
  assert.deepEqual(
    findStaticForbiddenImports(localPresets, ['zod', '#lib/schemas']),
    [],
    'lib/local-presets.ts must stay Zod-free to protect initial root layout chunk size'
  )
})

test('initial-load / gzipped JS bundle stays within 250 KiB and excludes heavy modules', () => {
  const manifestPath = join(ROOT, '.next', 'build-manifest.json')
  if (!existsSync(manifestPath)) {
    return
  }

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    polyfillFiles?: string[]
    rootMainFiles?: string[]
    pagesChunkGroupBootstrapParams?: Record<string, { otherChunks?: string[] }>
  }

  const chunkPaths = new Set<string>([
    ...(manifest.polyfillFiles ?? []),
    ...(manifest.rootMainFiles ?? []),
    ...(manifest.pagesChunkGroupBootstrapParams?.['/page']?.otherChunks ?? [])
  ])
  assert.ok(chunkPaths.size > 0, 'Expected non-empty initial chunk list in .next/build-manifest.json')

  let totalGzipBytes = 0
  for (const rel of chunkPaths) {
    const full = join(ROOT, '.next', rel)
    assert.ok(existsSync(full), `Missing build chunk referenced in manifest: ${rel}`)
    const buf = readFileSync(full)
    totalGzipBytes += gzipSync(buf).length

    const text = buf.toString('utf8')
    assert.equal(text.includes('onnxruntime'), false, `Initial chunk ${rel} unexpectedly contains onnxruntime`)
    assert.equal(text.includes('esptool'), false, `Initial chunk ${rel} unexpectedly contains esptool`)
  }

  assert.ok(
    totalGzipBytes <= INITIAL_GZIP_BUDGET_BYTES,
    `Initial-load gzipped JS budget exceeded: ${totalGzipBytes} bytes > ${INITIAL_GZIP_BUDGET_BYTES} bytes`
  )
})
