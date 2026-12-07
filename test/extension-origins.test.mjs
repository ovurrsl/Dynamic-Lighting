import assert from 'node:assert/strict'
import test from 'node:test'

import { stampManifest } from '../scripts/build-extension.mjs'

test('the extension build adds https env origins, keeps localhost, and drops non-https or wildcard entries', () => {
  const stamped = stampManifest({
    externally_connectable: { matches: ['http://localhost:3000/*'] },
    content_scripts: [{ matches: ['http://localhost:3000/*'], js: ['bridge.js'] }]
  }, 'http://insecure.example, https://*, https://panel.example/')
  const matches = ['http://localhost:3000/*', 'http://127.0.0.1:3000/*', 'https://panel.example/*']
  assert.deepEqual(stamped.externally_connectable.matches, matches)
  assert.deepEqual(stamped.content_scripts[0].matches, matches)
})
