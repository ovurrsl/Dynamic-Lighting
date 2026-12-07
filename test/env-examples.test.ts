import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

function keys (source: string): string[] {
  return source
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .map((line) => line.split('=')[0] ?? '')
    .filter((key) => key.length > 0)
    .sort()
}

test('.env.example and .env.local.example list the same variable names', () => {
  const server = readFileSync(new URL('../.env.example', import.meta.url), 'utf8')
  const local = readFileSync(new URL('../.env.local.example', import.meta.url), 'utf8')
  const serverKeys = keys(server)
  const localKeys = keys(local)
  assert.deepEqual(localKeys, serverKeys)
  assert.deepEqual(serverKeys, [
    'AMBIFLUX_EXTENSION_ORIGINS',
    'CLIENT_IP_HEADER',
    'CLIENT_IP_HOPS',
    'CORS_ORIGINS',
    'LOG_LEVEL',
    'NEXT_PUBLIC_SITE_URL',
    'RATE_LIMIT_MAX',
    'RATE_LIMIT_WINDOW_MS',
    'SECURITY_HSTS'
  ])
  const normalizedServer = server.replace(/\r\n/g, '\n')
  assert.equal(
    normalizedServer.includes('AMBIFLUX_EXTENSION_ORIGINS=\n') ||
      normalizedServer.endsWith('AMBIFLUX_EXTENSION_ORIGINS='),
    true
  )
  assert.equal(server.includes('vercel.app'), false)
  assert.equal(local.includes('hostingersite.com'), false)
  assert.equal(server.includes('LICENCE_'), false)
  assert.equal(local.includes('LICENCE_'), false)
  assert.equal(server.includes('SUPABASE_'), false)
  assert.equal(local.includes('SUPABASE_'), false)
})
