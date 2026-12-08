import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const BANNER = 'GENERATED from agents/ — edit there, run npm run agents:sync'

export function splitFrontmatter (rawText) {
  const text = rawText.replace(/\r\n/g, '\n')
  if (!text.startsWith('---\n')) return { meta: {}, body: text }
  const end = text.indexOf('\n---\n', 4)
  if (end === -1) return { meta: {}, body: text }
  const raw = text.slice(4, end)
  const body = text.slice(end + 5)
  const meta = {}
  for (const line of raw.split('\n')) {
    const cut = line.indexOf(':')
    if (cut === -1) continue
    const key = line.slice(0, cut).trim()
    let value = line.slice(cut + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    if (value === 'true') meta[key] = true
    else if (value === 'false') meta[key] = false
    else meta[key] = value
  }
  return { meta, body }
}

export function antigravityFrontmatter (meta) {
  if (meta.alwaysApply === true) return { trigger: 'always_on' }
  if (typeof meta.globs === 'string' && meta.globs.length > 0) {
    return { trigger: 'glob', globs: meta.globs }
  }
  return { trigger: 'model_decision', description: meta.description ?? '' }
}

function yaml (obj) {
  return Object.entries(obj).map(([key, value]) => {
    const text = String(value)
    const quoted = /[:#*]/.test(text) || text.includes(',') ? JSON.stringify(text) : text
    return `${key}: ${quoted}`
  }).join('\n')
}

function injectBanner (rawSource) {
  const source = rawSource.replace(/\r\n/g, '\n')
  const mark = `<!-- ${BANNER} -->\n`
  const stripped = source.replace(new RegExp(`<!-- ${BANNER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} -->\\n`, 'g'), '')
  if (stripped.startsWith('---\n')) {
    const end = stripped.indexOf('\n---\n', 4)
    if (end !== -1) {
      return `${stripped.slice(0, end + 5)}\n${mark}${stripped.slice(end + 5).replace(/^\n/, '')}`
    }
  }
  return `${mark}${stripped}`
}

function withBanner (front, body) {
  const mark = `<!-- ${BANNER} -->\n`
  const cleaned = body.replace(new RegExp(`<!-- ${BANNER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} -->\\n`, 'g'), '')
  if (front) return `---\n${front}\n---\n\n${mark}${cleaned.replace(/^\n/, '')}`
  return `${mark}\n${cleaned}`
}

function walk (dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path, out)
    else out.push(path)
  }
  return out
}

// Every agent gets the same skills: Cursor, Antigravity, Claude Code, Grok Build.
const SKILL_DIRS = ['.cursor/skills', '.agents/skills', '.claude/skills', '.grok/skills']
// Directories this script owns entirely; a sync clears them first so a skill
// or rule removed from agents/ disappears everywhere.
const GENERATED_DIRS = ['.cursor/rules', '.agents/rules', '.grok/rules', ...SKILL_DIRS]

/**
 * One server list, three dialects. Claude Code (and Grok Build, which reads
 * Claude's .mcp.json) takes `type` + `url`; Cursor takes a bare `url`;
 * Antigravity takes `serverUrl`. stdio entries are the same everywhere.
 */
export function mcpJson (servers, dialect) {
  const out = {}
  for (const [name, server] of Object.entries(servers)) {
    if (server.type !== 'http') {
      out[name] = server
    } else if (dialect === 'claude') {
      out[name] = { type: 'http', url: server.url }
    } else if (dialect === 'cursor') {
      out[name] = { url: server.url }
    } else {
      out[name] = { serverUrl: server.url }
    }
  }
  return JSON.stringify({ mcpServers: out }, null, 2) + '\n'
}

export function buildTree () {
  const files = new Map()
  const rulesDir = join(root, 'agents/rules')
  const ruleNames = readdirSync(rulesDir).filter((name) => name.endsWith('.md')).sort()
  const skillNames = readdirSync(join(root, 'agents/skills')).filter((name) => statSync(join(root, 'agents/skills', name)).isDirectory()).sort()

  for (const name of ruleNames) {
    const source = readFileSync(join(rulesDir, name), 'utf8')
    const { meta, body } = splitFrontmatter(source)
    const cursorFront = yaml({
      description: meta.description ?? '',
      ...(meta.globs ? { globs: meta.globs } : {}),
      alwaysApply: meta.alwaysApply === true
    })
    const base = name.replace(/\.md$/, '')
    files.set(join(root, '.cursor/rules', `${base}.mdc`), withBanner(cursorFront, body))
    const anti = antigravityFrontmatter(meta)
    files.set(join(root, '.agents/rules', `${base}.md`), withBanner(yaml(anti), body))
    // Grok Build reads every *.md in .grok/rules/ and strips frontmatter, so
    // the body is enough.
    files.set(join(root, '.grok/rules', `${base}.md`), withBanner('', body))
  }

  for (const name of skillNames) {
    const src = join(root, 'agents/skills', name)
    for (const file of walk(src)) {
      const rel = relative(src, file)
      const text = readFileSync(file)
      for (const destRoot of SKILL_DIRS.map((dir) => join(root, dir, name))) {
        const dest = join(destRoot, rel)
        if (rel === 'SKILL.md') {
          files.set(dest, injectBanner(text.toString('utf8')))
        } else {
          files.set(dest, text)
        }
      }
    }
  }

  const servers = JSON.parse(readFileSync(join(root, 'agents/mcp/servers.json'), 'utf8')).mcpServers
  files.set(join(root, '.mcp.json'), mcpJson(servers, 'claude'))
  files.set(join(root, '.cursor/mcp.json'), mcpJson(servers, 'cursor'))
  files.set(join(root, '.agents/mcp_config.json'), mcpJson(servers, 'antigravity'))

  const base = readFileSync(join(root, 'agents/AGENTS.base.md'), 'utf8').replace(/\r\n/g, '\n')
  const index = [
    '## Rules',
    ...ruleNames.map((name) => `- \`agents/rules/${name}\``),
    '',
    '## Skills',
    ...skillNames.map((name) => `- \`agents/skills/${name}/SKILL.md\``),
    ''
  ].join('\n')
  files.set(join(root, 'AGENTS.md'), withBanner('', `${base.trim()}\n\n${index}`))
  const pointer = 'Bu deponun ajan yönergesi [AGENTS.md](./AGENTS.md) dosyasındadır. Kaynak `agents/` altındadır.\n'
  files.set(join(root, 'CLAUDE.md'), `@AGENTS.md\n\n<!-- ${BANNER} -->\n`)
  files.set(join(root, 'GEMINI.md'), withBanner('', pointer))
  return files
}

function writeTree (files) {
  for (const dir of GENERATED_DIRS) rmSync(join(root, dir), { recursive: true, force: true })
  for (const [path, contents] of files) {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, contents)
  }
}

function checkTree (files) {
  const problems = []
  for (const [path, contents] of files) {
    let rawCurrent
    try {
      rawCurrent = readFileSync(path)
    } catch {
      problems.push(`missing ${relative(root, path)}`)
      continue
    }
    const current = rawCurrent.toString('utf8').replace(/\r\n/g, '\n')
    const expected = Buffer.isBuffer(contents)
      ? contents.toString('utf8').replace(/\r\n/g, '\n')
      : contents.replace(/\r\n/g, '\n')
    if (current !== expected) problems.push(`differs ${relative(root, path)}`)
  }
  return problems
}

function isMain () {
  return process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]
}

if (isMain()) {
  const files = buildTree()
  if (process.argv.includes('--check')) {
    const problems = checkTree(files)
    if (problems.length > 0) {
      console.error(problems.join('\n'))
      process.exit(1)
    }
  } else {
    writeTree(files)
  }
}
