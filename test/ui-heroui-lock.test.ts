import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import test from 'node:test'

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

function collectTsxFiles (dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) {
      collectTsxFiles(full, out)
    } else if (entry.endsWith('.tsx')) {
      out.push(full)
    }
  }
  return out
}

function toKebabCase (name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1-$2')
    .toLowerCase()
}

function extractHeroUiComponentImports (source: string): string[] {
  const components: string[] = []
  const importRegex = /import\s+(?!type\b)\{([\s\S]*?)\}\s+from\s+['"]@heroui\/react['"]/g
  let match: RegExpExecArray | null
  while ((match = importRegex.exec(source)) !== null) {
    const block = match[1] ?? ''
    for (const rawSpec of block.split(',')) {
      const spec = rawSpec.trim()
      if (spec.length === 0) continue
      if (/^type\s+/.test(spec)) continue
      const importedName = spec.split(/\s+as\s+/)[0]?.trim() ?? ''
      if (importedName.length === 0) continue
      if (/^[A-Z]/.test(importedName)) {
        components.push(importedName)
      }
    }
  }
  return components
}

test('app/**/*.tsx and components/**/*.tsx enforce HeroUI v3 lock and semantic tokens', () => {
  const files = [
    ...collectTsxFiles(join(ROOT, 'app')),
    ...collectTsxFiles(join(ROOT, 'components'))
  ]
  assert.ok(files.length > 0)

  const stylesCss = readFileSync(join(ROOT, 'app', 'styles.css'), 'utf8')
  const heroUiCssDir = join(ROOT, 'node_modules', '@heroui', 'styles', 'dist', 'components')

  const rawElementRegex = /<(button|input|select|textarea)(?=[\s/>])/g
  const rawPaletteRegex = /\b(?:bg|text|border)-(?:gray|zinc|slate|neutral)-\d+\b/g
  const buttonOnClickRegex = /<(?:Button|ToggleButton)\b[^>]*\bonClick\s*=/g

  for (const file of files) {
    const rel = relative(ROOT, file)
    const source = readFileSync(file, 'utf8')

    const rawMatches = source.match(rawElementRegex)
    assert.equal(rawMatches, null, `${rel} contains raw HTML form/button element(s): ${rawMatches?.join(', ')}`)

    const paletteMatches = source.match(rawPaletteRegex)
    assert.equal(paletteMatches, null, `${rel} contains raw neutral palette class(es): ${paletteMatches?.join(', ')}`)

    const onClickMatches = source.match(buttonOnClickRegex)
    assert.equal(onClickMatches, null, `${rel} uses onClick instead of onPress on HeroUI Button/ToggleButton`)

    for (const comp of extractHeroUiComponentImports(source)) {
      const kebab = toKebabCase(comp)
      const cssFile = join(heroUiCssDir, `${kebab}.css`)
      if (existsSync(cssFile)) {
        assert.ok(
          stylesCss.includes(`@heroui/styles/components/${kebab}.css`),
          `app/styles.css is missing @heroui/styles/components/${kebab}.css required by ${comp} in ${rel}`
        )
      }
    }
  }
})

test('app/layout.tsx preserves dark default first paint and pre-paint theme script', () => {
  const layout = readFileSync(join(ROOT, 'app', 'layout.tsx'), 'utf8')
  assert.match(layout, /className="dark"/)
  assert.match(layout, /data-theme="dark"/)
  assert.match(layout, /colorScheme:\s*'dark'/)
  assert.match(layout, /THEME_INIT_SCRIPT/)
})
