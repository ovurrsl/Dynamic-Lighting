import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

import { antigravityFrontmatter, mcpJson } from '../scripts/agents-sync.mjs'

test('MCP servers are written in each agent dialect', () => {
  const servers = {
    local: { type: 'stdio', command: 'npx', args: ['-y', 'x'] },
    remote: { type: 'http', url: 'https://example.test/mcp' }
  }
  const read = (dialect) => JSON.parse(mcpJson(servers, dialect)).mcpServers
  assert.deepEqual(read('claude').remote, { type: 'http', url: 'https://example.test/mcp' })
  assert.deepEqual(read('cursor').remote, { url: 'https://example.test/mcp' })
  assert.deepEqual(read('antigravity').remote, { serverUrl: 'https://example.test/mcp' })
  for (const dialect of ['claude', 'cursor', 'antigravity']) {
    assert.deepEqual(read(dialect).local, servers.local)
  }
})

test('Antigravity rule triggers follow the documented modes', () => {
  assert.deepEqual(antigravityFrontmatter({ alwaysApply: true, description: 'all' }), { trigger: 'always_on' })
  assert.deepEqual(antigravityFrontmatter({ globs: '*.ts', description: 'files' }), { trigger: 'glob', globs: '*.ts' })
  assert.deepEqual(antigravityFrontmatter({ description: 'when relevant' }), {
    trigger: 'model_decision',
    description: 'when relevant'
  })
})

test('agents:check passes after a sync, and a second sync stays clean', () => {
  const sync = spawnSync('node', ['scripts/agents-sync.mjs'], { encoding: 'utf8' })
  assert.equal(sync.status, 0, sync.stderr)
  const check = spawnSync('node', ['scripts/agents-sync.mjs', '--check'], { encoding: 'utf8' })
  assert.equal(check.status, 0, check.stderr)
})
