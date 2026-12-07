import assert from 'node:assert/strict'
import test from 'node:test'

import { GET as getServerCard } from '#app/.well-known/mcp/server-card.json/route'
import { GET as getMarkdown } from '#app/api/markdown/route'
import { GET as getLlmsTxt } from '#app/llms.txt/route'
import { GET as getRobotsTxt } from '#app/robots.txt/route'
import {
  buildHomepageJsonLd,
  buildLlmsTxt,
  buildPageMarkdown,
  buildRobotsTxt,
  buildServerCard,
  CONTACT_EMAIL,
  PUBLIC_PAGES,
  SAME_AS,
  SITE_URL
} from '#data/site'
import { APP_VERSION } from '#data/version'
import {
  buildAgentLinkHeader,
  normalizePagePath,
  prefersMarkdown
} from '#lib/agent-negotiation'
import { registerAmbiFluxWebMcpTools, type WebMcpTool } from '#lib/webmcp'

test('buildServerCard publishes SEP-1649 metadata with name, version, endpoint and capabilities', () => {
  const card = buildServerCard('https://example.com')
  assert.equal(card.name, 'AmbiFlux')
  assert.equal(card.version, APP_VERSION)
  assert.equal(card.endpoint, 'https://example.com/v1')
  assert.equal(card.serverInfo.version, APP_VERSION)
  assert.equal(card.transport.endpoint, 'https://example.com/v1')
  assert.ok(card.capabilities)
  assert.equal(card.documentationUrl, 'https://example.com/llms.txt')
})

test('buildRobotsTxt declares Sitemap and Content-Signal directives', () => {
  const robots = buildRobotsTxt('https://example.com')
  assert.match(robots, /^User-agent: \*/m)
  assert.match(robots, /^Allow: \/$/m)
  assert.match(robots, /^Disallow: \/v1\/$/m)
  assert.match(robots, /^Content-Signal: search=yes, ai-input=yes, ai-train=no$/m)
  assert.match(robots, /^Sitemap: https:\/\/example\.com\/sitemap\.xml$/m)
})

test('buildLlmsTxt links key pages, MCP card, and contact details', () => {
  const llms = buildLlmsTxt('https://example.com')
  assert.ok(llms.startsWith('# AmbiFlux\n'))
  for (const page of PUBLIC_PAGES) {
    const expected = page.path === '/' ? 'https://example.com/' : `https://example.com${page.path}`
    assert.ok(llms.includes(expected), `missing ${expected} in llms.txt`)
  }
  assert.ok(llms.includes('https://example.com/.well-known/mcp/server-card.json'))
  assert.ok(llms.includes(`mailto:${CONTACT_EMAIL}`))
})

test('buildHomepageJsonLd includes Organization, WebSite, SoftwareApplication, WebPage and sameAs', () => {
  const graph = buildHomepageJsonLd('https://example.com')['@graph']
  const types = new Set(graph.map((node) => node['@type']))
  assert.ok(types.has('Organization'))
  assert.ok(types.has('WebSite'))
  assert.ok(types.has('SoftwareApplication'))
  assert.ok(types.has('WebPage'))

  const org = graph.find((node) => node['@type'] === 'Organization') as Record<string, unknown>
  assert.equal(org.email, CONTACT_EMAIL)
  assert.deepEqual(org.address, {
    '@type': 'PostalAddress',
    addressLocality: 'Istanbul',
    addressCountry: 'TR'
  })
  assert.equal('telephone' in org, false)
  assert.deepEqual(org.sameAs, [...SAME_AS])
  assert.ok(Array.isArray(org.contactPoint) && org.contactPoint.length > 0)
})

test('prefersMarkdown respects Accept media type quality weights', () => {
  assert.equal(prefersMarkdown('text/markdown'), true)
  assert.equal(prefersMarkdown('text/markdown, text/html;q=0.9'), true)
  assert.equal(prefersMarkdown('text/html;q=0.8, text/markdown;q=0.9'), true)
  assert.equal(prefersMarkdown('text/html, text/markdown;q=0.5'), false)
  assert.equal(prefersMarkdown('text/markdown;q=0'), false)
  assert.equal(
    prefersMarkdown('text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'),
    false
  )
  assert.equal(prefersMarkdown(null), false)
})

test('normalizePagePath and buildAgentLinkHeader emit RFC 8288 links', () => {
  assert.equal(normalizePagePath('/about/'), '/about')
  assert.equal(normalizePagePath('/'), '/')

  const link = buildAgentLinkHeader('/about/')
  assert.ok(link.includes('</llms.txt>; rel="describedby"; type="text/plain"'))
  assert.ok(link.includes('</api/markdown?path=%2Fabout>; rel="alternate"; type="text/markdown"'))
  assert.ok(
    link.includes('</.well-known/mcp/server-card.json>; rel="service-desc"; type="application/json"')
  )
})

test('buildPageMarkdown serves all public pages and returns null for unknown paths', () => {
  for (const page of PUBLIC_PAGES) {
    const md = buildPageMarkdown(page.path, 'https://example.com')
    assert.ok(md !== null && md.startsWith('# '), `expected Markdown for ${page.path}`)
  }
  assert.equal(buildPageMarkdown('/missing'), null)
})

test('agent-ready route handlers return HTTP 200 with expected content types and headers', async () => {
  const cardRes = getServerCard()
  assert.equal(cardRes.status, 200)
  assert.match(cardRes.headers.get('content-type') ?? '', /^application\/json/)
  const cardJson = (await cardRes.json()) as { name: string; endpoint: string }
  assert.equal(cardJson.name, 'AmbiFlux')
  assert.equal(cardJson.endpoint, `${SITE_URL}/v1`)

  const robotsRes = getRobotsTxt()
  assert.equal(robotsRes.status, 200)
  assert.match(robotsRes.headers.get('content-type') ?? '', /^text\/plain/)
  const robotsBody = await robotsRes.text()
  assert.ok(robotsBody.includes(`Sitemap: ${SITE_URL}/sitemap.xml`))
  assert.ok(robotsBody.includes('Content-Signal:'))

  const llmsRes = getLlmsTxt()
  assert.equal(llmsRes.status, 200)
  assert.match(llmsRes.headers.get('content-type') ?? '', /^text\/plain/)
  assert.ok((await llmsRes.text()).includes('# AmbiFlux'))

  const mdRes = getMarkdown(new Request(`${SITE_URL}/api/markdown?path=%2F`))
  assert.equal(mdRes.status, 200)
  assert.match(mdRes.headers.get('content-type') ?? '', /^text\/markdown/)
  assert.equal(mdRes.headers.get('vary'), 'Accept')
  assert.ok((mdRes.headers.get('link') ?? '').includes('rel="describedby"'))
  assert.ok((await mdRes.text()).includes('# AmbiFlux'))

  const notFoundMd = getMarkdown(new Request(`${SITE_URL}/api/markdown?path=%2Funknown`))
  assert.equal(notFoundMd.status, 404)
})

test('registerAmbiFluxWebMcpTools registers tools with schema/execute and unregisters on cleanup', async () => {
  const registered = new Map<string, WebMcpTool>()
  const unregistered: string[] = []

  const cleanup = registerAmbiFluxWebMcpTools(
    {
      modelContext: {
        registerTool: (tool) => { registered.set(tool.name, tool) },
        unregisterTool: (name) => { unregistered.push(name); registered.delete(name) }
      }
    },
    {
      fetchMarkdown: async (path) => `# Mock ${path}`,
      listPresets: () => [{ id: 'desk', name: 'Desk', updatedAt: '2026-12-07T00:00:00.000Z' }]
    }
  )

  assert.deepEqual([...registered.keys()], [
    'ambiflux_get_site_info',
    'ambiflux_get_markdown',
    'ambiflux_get_presets'
  ])

  const info = await registered.get('ambiflux_get_site_info')?.execute({}) as { name: string; contactEmail: string }
  assert.equal(info.name, 'AmbiFlux')
  assert.equal(info.contactEmail, CONTACT_EMAIL)

  const md = await registered.get('ambiflux_get_markdown')?.execute({ path: '/about' }) as { path: string; markdown: string }
  assert.deepEqual(md, { path: '/about', markdown: '# Mock /about' })

  const presets = await registered.get('ambiflux_get_presets')?.execute({}) as { count: number; presets: Array<{ id: string }> }
  assert.equal(presets.count, 1)
  assert.equal(presets.presets[0]?.id, 'desk')

  cleanup()
  assert.deepEqual(unregistered, [
    'ambiflux_get_site_info',
    'ambiflux_get_markdown',
    'ambiflux_get_presets'
  ])
  assert.equal(registered.size, 0)
})

test('registerAmbiFluxWebMcpTools is a safe no-op when navigator.modelContext is unavailable', () => {
  const cleanup = registerAmbiFluxWebMcpTools(undefined)
  assert.doesNotThrow(() => cleanup())
})
