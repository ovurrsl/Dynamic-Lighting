import { build } from 'esbuild'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

/**
 * Three unpacked trees, one shared engine:
 *   extension/dist/chrome   MV3 service worker + offscreen
 *   extension/dist/edge     the same Chromium build, its own manifest
 *   extension/dist/firefox  background script + content-script bridge
 *
 * No popup, options page, side panel, or native messaging host.
 */
rmSync('extension/dist', { recursive: true, force: true })

const chromium = {
  entryPoints: ['extension/src/sw.ts', 'extension/src/offscreen.ts'],
  bundle: true,
  format: 'esm',
  target: 'chrome116',
  platform: 'browser',
  sourcemap: true,
  minify: false,
  logLevel: 'info'
}

for (const target of ['chrome', 'edge']) {
  const outdir = `extension/dist/${target}`
  mkdirSync(outdir, { recursive: true })
  await build({ ...chromium, outdir })
  const manifestName = target === 'chrome' ? 'extension/manifest.json' : 'extension/manifest.edge.json'
  cpSync(manifestName, `${outdir}/manifest.json`)
  cpSync('extension/src/offscreen.html', `${outdir}/offscreen.html`)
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
  logLevel: 'info'
})
cpSync('extension/manifest.firefox.json', `${firefoxDir}/manifest.json`)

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
