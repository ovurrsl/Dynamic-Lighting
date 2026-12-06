import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('the page paints a hero shell and streams the panel, layout, and device cards', () => {
  const page = readFileSync(new URL('../app/page.tsx', import.meta.url), 'utf8')
  const panel = readFileSync(new URL('../components/ControlPanel.tsx', import.meta.url), 'utf8')
  assert.match(page, /HeroShell/)
  assert.match(page, /dynamic\(/)
  assert.doesNotMatch(page, /use client/)
  assert.match(panel, /Suspense/)
  assert.match(panel, /import\('#components\/LayoutCard'\)/)
  assert.match(panel, /import\('#components\/DeviceCard'\)/)
  assert.match(panel, /PanelHero/)
})
