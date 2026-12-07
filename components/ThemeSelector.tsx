'use client'

import { useCallback, useEffect, useState } from 'react'
import { Label, ListBox, Select } from '@heroui/react'

import {
  applyThemeToDocument,
  isThemePreference,
  readThemePreference,
  resolveTheme,
  writeThemePreference,
  type ThemePreference
} from '#lib/theme'

const THEME_LABELS: Record<ThemePreference, string> = {
  dark: 'Koyu',
  light: 'Açık',
  system: 'Sistem'
}

const THEME_OPTIONS: readonly ThemePreference[] = ['dark', 'light', 'system']

/**
 * Light / Dark / System theme selector backed by `#lib/theme` and HeroUI v3
 * `Select`. Preserves dark SSR first paint until client mount reads storage.
 */
export function ThemeSelector () {
  const [preference, setPreference] = useState<ThemePreference>('dark')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    setPreference(readThemePreference())
    setReady(true)
  }, [])

  useEffect(() => {
    if (!ready || typeof window === 'undefined') return
    const mql = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: light)')
      : null
    const applyCurrent = (systemPrefersLight: boolean) => {
      applyThemeToDocument(resolveTheme(preference, systemPrefersLight))
    }
    applyCurrent(mql?.matches ?? false)
    if (preference !== 'system' || mql === null) return

    const onSystemChange = (event: MediaQueryListEvent) => {
      applyCurrent(event.matches)
    }
    mql.addEventListener('change', onSystemChange)
    return () => {
      mql.removeEventListener('change', onSystemChange)
    }
  }, [preference, ready])

  const handleChange = useCallback((value: unknown) => {
    if (!isThemePreference(value)) return
    setPreference(value)
    writeThemePreference(value)
    const systemLight =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: light)').matches
        : false
    applyThemeToDocument(resolveTheme(value, systemLight))
  }, [])

  return (
    <Select
      aria-label="Tema"
      className="w-32"
      data-testid="theme-selector"
      value={preference}
      variant="secondary"
      onChange={handleChange}
    >
      <Label className="sr-only">Tema</Label>
      <Select.Trigger aria-label="Tema seçimi" className="min-h-11">
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {THEME_OPTIONS.map((option) => (
            <ListBox.Item id={option} key={option} textValue={THEME_LABELS[option]}>
              {THEME_LABELS[option]}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  )
}
