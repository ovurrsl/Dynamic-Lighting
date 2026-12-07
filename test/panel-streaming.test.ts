import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('the page paints a hero shell and streams the unified monitor workspace and device card', () => {
  const page = readFileSync(new URL('../app/page.tsx', import.meta.url), 'utf8')
  const panel = readFileSync(new URL('../components/ControlPanel.tsx', import.meta.url), 'utf8')
  const layoutCard = readFileSync(new URL('../components/LayoutCard.tsx', import.meta.url), 'utf8')
  assert.match(page, /HeroShell/)
  assert.match(page, /dynamic\(/)
  assert.doesNotMatch(page, /use client/)
  assert.match(panel, /Suspense/)
  assert.match(panel, /import\('#components\/LayoutCard'\)/)
  assert.match(panel, /import\('#components\/DeviceCard'\)/)
  assert.match(panel, /PanelHero/)
  // Monitor preview is unified inside LayoutCard rather than duplicated in ControlPanel.
  assert.doesNotMatch(panel, /LedColorPreview/)
  assert.match(panel, /applyContentPolicy/)
  assert.match(layoutCard, /LedColorPreview/)
  assert.match(layoutCard, /LiveScreenVideo/)
  assert.match(layoutCard, /LedFrame/)
})
