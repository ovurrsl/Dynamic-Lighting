import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { LOCAL_PANEL_ORIGINS, isAllowedExternalOrigin, panelOrigins, parseExtensionOrigins, stripExternalPreview } from '#lib/extension/external'
import type { EngineStats } from '#lib/extension/messages'

const manifest = JSON.parse(readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../extension/manifest.json'),
  'utf8'
)) as { externally_connectable: { matches: string[] } }

test('externally_connectable is localhost until the build adds env origins', () => {
  const matches = manifest.externally_connectable.matches
  assert.deepEqual(matches, LOCAL_PANEL_ORIGINS.map((origin) => `${origin}/*`))
  assert.equal(matches.some((match) => match === 'http://localhost/*' || match === 'http://127.0.0.1/*'), false)
  assert.equal(isAllowedExternalOrigin('http://localhost:3000', ''), true)
  assert.equal(isAllowedExternalOrigin('http://127.0.0.1:3000', ''), true)
  assert.equal(isAllowedExternalOrigin('http://localhost:3001', ''), false)
  assert.equal(isAllowedExternalOrigin('http://localhost', ''), false)
  assert.equal(isAllowedExternalOrigin('https://evil.example', ''), false)
  assert.equal(isAllowedExternalOrigin(undefined, ''), false)
  const extra = 'https://panel.example'
  assert.deepEqual(parseExtensionOrigins(` ${extra}/ , not a url `), [extra])
  assert.deepEqual(parseExtensionOrigins('http://panel.example, http://192.168.1.5:3000, http://localhost:8080, *, https://*, https://*.panel.example, https://user:pass@panel.example'), [])
  assert.deepEqual(parseExtensionOrigins('http://localhost:3000, https://panel.example/*'), ['http://localhost:3000', 'https://panel.example'])
  assert.deepEqual(panelOrigins(`${extra}/*`), [...LOCAL_PANEL_ORIGINS, extra])
  assert.equal(isAllowedExternalOrigin(extra, extra), true)
  assert.equal(isAllowedExternalOrigin('http://panel.example', 'http://panel.example'), false)
})

test('an external status reply drops the LED preview and keeps the counters', () => {
  const stats = {
    state: 'running',
    leds: 2,
    capturedFrames: 1,
    deliveredFps: 1,
    interArrivalMs: { p50: 1, p99: 1, max: 1 },
    captureGaps: 0,
    pipelineDrops: 0,
    processMs: { p50: 1, p99: 1, max: 1 },
    outputFps: 1,
    link: { mode: 'loopback', written: 1, dropped: 0, errors: 0, accepted: 1, rejected: 0 },
    border: { unknown: false, topBottom: 0, leftRight: 0 },
    preview: 'ff000000ff00'
  } satisfies EngineStats
  const stripped = stripExternalPreview(stats)
  assert.equal('preview' in stripped, false)
  assert.equal(stripped.leds, 2)
  assert.equal(stripExternalPreview({ ...stats, preview: undefined }).preview, undefined)
})
