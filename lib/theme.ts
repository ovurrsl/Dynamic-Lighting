export type ThemePreference = 'dark' | 'light' | 'system'
export type ResolvedTheme = 'dark' | 'light'

export const THEME_STORAGE_KEY = 'ambiflux.theme'
export const DEFAULT_THEME_PREFERENCE: ThemePreference = 'dark'

export interface ThemeDocumentLike {
  documentElement: {
    classList: {
      remove: (...tokens: string[]) => void
      add: (...tokens: string[]) => void
    }
    dataset: Record<string, string | undefined>
    style: {
      colorScheme?: string
    }
  }
}

export interface ThemeStorageReadLike {
  getItem: (key: string) => string | null
}

export interface ThemeStorageWriteLike {
  setItem: (key: string, value: string) => void
}

export function isThemePreference (value: unknown): value is ThemePreference {
  return value === 'dark' || value === 'light' || value === 'system'
}

export function resolveTheme (
  preference: ThemePreference,
  systemPrefersLight: boolean
): ResolvedTheme {
  if (preference === 'light') return 'light'
  if (preference === 'system' && systemPrefersLight) return 'light'
  return 'dark'
}

export function readThemePreference (
  storage?: ThemeStorageReadLike | null
): ThemePreference {
  try {
    const store = storage === undefined
      ? (globalThis as { localStorage?: ThemeStorageReadLike }).localStorage
      : storage
    if (store == null) return DEFAULT_THEME_PREFERENCE
    const raw = store.getItem(THEME_STORAGE_KEY)
    return isThemePreference(raw) ? raw : DEFAULT_THEME_PREFERENCE
  } catch {
    return DEFAULT_THEME_PREFERENCE
  }
}

export function writeThemePreference (
  preference: ThemePreference,
  storage?: ThemeStorageWriteLike | null
): void {
  try {
    const store = storage === undefined
      ? (globalThis as { localStorage?: ThemeStorageWriteLike }).localStorage
      : storage
    if (store == null) return
    store.setItem(THEME_STORAGE_KEY, preference)
  } catch {
    // Private browsing or blocked site storage should never crash the UI.
  }
}

export function applyThemeToDocument (
  resolved: ResolvedTheme,
  doc: ThemeDocumentLike | null | undefined = (globalThis as { document?: ThemeDocumentLike }).document
): void {
  if (doc == null) return
  const root = doc.documentElement
  root.classList.remove('dark', 'light')
  root.classList.add(resolved)
  root.dataset.theme = resolved
  root.style.colorScheme = resolved
}

/**
 * Synchronous pre-paint script executed inside a nonce-protected <script> in
 * app/layout.tsx before first paint. Keeps dark as the default when storage is
 * empty, invalid, or blocked.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var k=${JSON.stringify(THEME_STORAGE_KEY)};var p=localStorage.getItem(k);var l=p==='light'||(p==='system'&&typeof matchMedia==='function'&&matchMedia('(prefers-color-scheme: light)').matches);var r=l?'light':'dark';var d=document.documentElement;d.classList.remove('dark','light');d.classList.add(r);d.dataset.theme=r;d.style.colorScheme=r;}catch(e){}})();`
