import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'

import {
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  applyThemeToDocument,
  readThemePreference,
  resolveTheme,
  writeThemePreference,
  type ThemeDocumentLike
} from '#lib/theme'

function createMockDoc () {
  const classes = new Set<string>(['dark'])
  const dataset: Record<string, string | undefined> = { theme: 'dark' }
  const style: { colorScheme?: string } = { colorScheme: 'dark' }
  const doc: ThemeDocumentLike = {
    documentElement: {
      classList: {
        remove: (...tokens) => {
          for (const token of tokens) classes.delete(token)
        },
        add: (...tokens) => {
          for (const token of tokens) classes.add(token)
        }
      },
      dataset,
      style
    }
  }
  return { doc, classes, dataset, style }
}

test('resolveTheme defaults to dark and resolves system preference accurately', () => {
  assert.equal(resolveTheme('dark', false), 'dark')
  assert.equal(resolveTheme('dark', true), 'dark')
  assert.equal(resolveTheme('light', false), 'light')
  assert.equal(resolveTheme('light', true), 'light')
  assert.equal(resolveTheme('system', false), 'dark')
  assert.equal(resolveTheme('system', true), 'light')
})

test('readThemePreference handles empty, invalid, valid, and throwing storage safely', () => {
  assert.equal(readThemePreference(null), 'dark')
  assert.equal(readThemePreference({ getItem: () => null }), 'dark')
  assert.equal(readThemePreference({ getItem: () => 'sepia' }), 'dark')
  assert.equal(readThemePreference({ getItem: () => 'light' }), 'light')
  assert.equal(readThemePreference({ getItem: () => 'system' }), 'system')
  assert.equal(
    readThemePreference({
      getItem: () => {
        throw new Error('SecurityError')
      }
    }),
    'dark'
  )

  const mem = new Map<string, string>()
  writeThemePreference('system', { setItem: (k, v) => { mem.set(k, v) } })
  assert.equal(mem.get(THEME_STORAGE_KEY), 'system')
  assert.equal(readThemePreference({ getItem: (k) => mem.get(k) ?? null }), 'system')
})

test('applyThemeToDocument updates classList, data-theme, and colorScheme', () => {
  const { doc, classes, dataset, style } = createMockDoc()
  applyThemeToDocument('light', doc)
  assert.equal(classes.has('light'), true)
  assert.equal(classes.has('dark'), false)
  assert.equal(dataset.theme, 'light')
  assert.equal(style.colorScheme, 'light')

  applyThemeToDocument('dark', doc)
  assert.equal(classes.has('dark'), true)
  assert.equal(classes.has('light'), false)
  assert.equal(dataset.theme, 'dark')
  assert.equal(style.colorScheme, 'dark')
})

test('THEME_INIT_SCRIPT keeps dark default and applies light/system synchronously without throwing', () => {
  const runScript = (stored: string | null | 'throw', systemLight: boolean) => {
    const { doc, classes, dataset, style } = createMockDoc()
    const sandbox = {
      document: doc,
      localStorage: {
        getItem: () => {
          if (stored === 'throw') throw new Error('blocked')
          return stored
        }
      },
      matchMedia: () => ({ matches: systemLight })
    }
    vm.runInNewContext(THEME_INIT_SCRIPT, sandbox)
    return { classes, dataset, style }
  }

  const dflt = runScript(null, true)
  assert.equal(dflt.classes.has('dark'), true)
  assert.equal(dflt.dataset.theme, 'dark')
  assert.equal(dflt.style.colorScheme, 'dark')

  const light = runScript('light', false)
  assert.equal(light.classes.has('light'), true)
  assert.equal(light.classes.has('dark'), false)
  assert.equal(light.dataset.theme, 'light')
  assert.equal(light.style.colorScheme, 'light')

  const sysLight = runScript('system', true)
  assert.equal(sysLight.classes.has('light'), true)
  assert.equal(sysLight.dataset.theme, 'light')

  const sysDark = runScript('system', false)
  assert.equal(sysDark.classes.has('dark'), true)
  assert.equal(sysDark.dataset.theme, 'dark')

  const hostile = runScript('throw', true)
  assert.equal(hostile.classes.has('dark'), true)
  assert.equal(hostile.dataset.theme, 'dark')
})
