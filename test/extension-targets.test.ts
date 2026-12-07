import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { LOCAL_PANEL_ORIGINS } from '#lib/extension/external'

function read (path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as Record<string, unknown>
}

const FORBIDDEN = ['default_popup', 'options_ui', 'side_panel', 'sidebar_action', 'nativeMessaging']

test('chrome, edge, and firefox manifests are UI-less and share the panel origins', () => {
  const chrome = read('../extension/manifest.json')
  const edge = read('../extension/manifest.edge.json')
  const firefox = read('../extension/manifest.firefox.json')
  for (const manifest of [chrome, edge, firefox]) {
    const text = JSON.stringify(manifest)
    for (const word of FORBIDDEN) assert.equal(text.includes(word), false, word)
  }
  const matches = (chrome.externally_connectable as { matches: string[] }).matches
  assert.deepEqual(matches, LOCAL_PANEL_ORIGINS.map((origin) => `${origin}/*`))
  const packed = JSON.stringify([chrome, edge, firefox]) + readFileSync(new URL('../lib/extension/external.ts', import.meta.url), 'utf8')
  assert.equal(packed.includes('hostingersite.com'), false)
  assert.equal(packed.includes('vercel.app'), false)
  assert.deepEqual(
    (edge.externally_connectable as { matches: string[] }).matches,
    matches
  )
  const scripts = (firefox.content_scripts as Array<{ matches: string[], js: string[] }>)[0]
  assert.ok(scripts)
  assert.deepEqual(scripts.matches, matches)
  assert.deepEqual(scripts.js, ['bridge.js'])
  assert.deepEqual((firefox.background as { scripts: string[] }).scripts, ['background.js'])
  assert.equal(JSON.stringify(firefox.permissions).includes('desktopCapture'), false)
  assert.equal((chrome.background as { service_worker: string }).service_worker, 'sw.js')
})
