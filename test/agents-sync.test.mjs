import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

import { antigravityFrontmatter } from '../scripts/agents-sync.mjs'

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
