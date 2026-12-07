import { build } from 'esbuild'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { panelOrigins } from '#lib/extension/external'

export function extensionMatchPatterns (raw = process.env.AMBIFLUX_EXTENSION_ORIGINS ?? '') {
  return panelOrigins(raw).map((origin) => `${origin}/*`)
}

export function stampManifest (manifest, raw = process.env.AMBIFLUX_EXTENSION_ORIGINS ?? '') {
  const matches = extensionMatchPatterns(raw)
  const next = structuredClone(manifest)
  if (next.externally_connectable && typeof next.externally_connectable === 'object') {
    next.externally_connectable.matches = matches
  }
  if (Array.isArray(next.content_scripts)) {
    for (const script of next.content_scripts) {
      if (script && typeof script === 'object') script.matches = matches
    }
  }
  return next
}

/**
 * Three unpacked trees, one shared engine:
 *   extension/dist/chrome   MV3 service worker + offscreen
 *   extension/dist/edge     the same Chromium build, its own manifest
 *   extension/dist/firefox  background script + content-script bridge
 *
 * No popup, options page, side panel, or native messaging host.
 */
function isMain () {
  return process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]
}

async function main () {
rmSync('extension/dist', { recursive: true, force: true })
const originBanner = `globalThis.__AMBIFLUX_EXTENSION_ORIGINS__=${JSON.stringify(process.env.AMBIFLUX_EXTENSION_ORIGINS ?? '')};\n`

const chromium = {
  entryPoints: ['extension/src/sw.ts', 'extension/src/offscreen.ts'],
  bundle: true,
  format: 'esm',
  target: 'chrome120',
  platform: 'browser',
  sourcemap: true,
  minify: false,
  logLevel: 'info',
  banner: { js: originBanner }
}

for (const target of ['chrome', 'edge']) {
  const outdir = `extension/dist/${target}`
  mkdirSync(outdir, { recursive: true })
  await build({ ...chromium, outdir })
  const manifestName = target === 'chrome' ? 'extension/manifest.json' : 'extension/manifest.edge.json'
  const stamped = stampManifest(JSON.parse(readFileSync(manifestName, 'utf8')))
  writeFileSync(`${outdir}/manifest.json`, `${JSON.stringify(stamped, null, 2)}\n`)
  writeFileSync(`${outdir}/offscreen.html`, readFileSync('extension/src/offscreen.html'))
}

const firefoxDir = 'extension/dist/firefox'
mkdirSync(firefoxDir, { recursive: true })
await build({
  entryPoints: {
    background: 'extension/src/firefox-background.ts',
    bridge: 'extension/src/firefox-bridge.ts'
  },
  outdir: firefoxDir,
  bundle: true,
  format: 'iife',
  target: 'firefox128',
  platform: 'browser',
  sourcemap: true,
  minify: false,
  logLevel: 'info',
  banner: { js: originBanner }
})
const firefoxManifest = stampManifest(JSON.parse(readFileSync('extension/manifest.firefox.json', 'utf8')))
writeFileSync(`${firefoxDir}/manifest.json`, `${JSON.stringify(firefoxManifest, null, 2)}\n`)

const forbidden = ['default_popup', 'options_ui', 'side_panel', 'sidebar_action', 'nativeMessaging']
for (const dir of ['chrome', 'edge', 'firefox']) {
  const manifest = readFileSync(`extension/dist/${dir}/manifest.json`, 'utf8')
  for (const word of forbidden) {
    if (manifest.includes(word)) {
      throw new Error(`${dir} manifest still mentions ${word}`)
    }
  }
  writeFileSync(`extension/dist/${dir}/.built`, 'ui-less\n')
}
}

if (isMain()) {
  await main()
}
