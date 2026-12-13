/* global fetch, setTimeout */
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'

const ROOT = process.cwd()
const OUT_DIR = join(ROOT, 'out')

const buildRes = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], {
  cwd: ROOT,
  stdio: 'inherit',
  shell: process.platform === 'win32'
})
if (buildRes.status !== 0) {
  process.exit(buildRes.status ?? 1)
}

rmSync(OUT_DIR, { recursive: true, force: true })
mkdirSync(OUT_DIR, { recursive: true })

const staticSrc = join(ROOT, '.next', 'static')
const staticDst = join(OUT_DIR, '_next', 'static')
if (existsSync(staticSrc)) {
  mkdirSync(dirname(staticDst), { recursive: true })
  cpSync(staticSrc, staticDst, { recursive: true })
}

const port = 3456
const server = spawn(process.execPath, [join(ROOT, '.next', 'standalone', 'server.js')], {
  cwd: join(ROOT, '.next', 'standalone'),
  env: { ...process.env, PORT: String(port), HOSTNAME: '127.0.0.1', NODE_ENV: 'production' },
  stdio: 'ignore'
})

async function waitForReady () {
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`)
      if (res.ok) return
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error('Standalone server did not become ready in time')
}

const ROUTES = [
  ['/', 'index.html'],
  ['/about', 'about.html'],
  ['/contact', 'contact.html'],
  ['/terms', 'terms.html'],
  ['/icon.svg', 'icon.svg'],
  ['/robots.txt', 'robots.txt'],
  ['/sitemap.xml', 'sitemap.xml'],
  ['/llms.txt', 'llms.txt'],
  ['/.well-known/mcp/server-card.json', '.well-known/mcp/server-card.json']
]

try {
  await waitForReady()
  for (const [route, relOut] of ROUTES) {
    const res = await fetch(`http://127.0.0.1:${port}${route}`)
    if (!res.ok) throw new Error(`Failed to fetch ${route}: ${res.status}`)
    const buf = Buffer.from(await res.arrayBuffer())
    const target = join(OUT_DIR, relOut)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, buf)
  }
  console.log('Static Firebase bundle written to out/')
} finally {
  server.kill()
}
