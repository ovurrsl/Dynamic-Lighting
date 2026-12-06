/**
 * `browser` on Firefox, `chrome` on Chrome and Edge. Call sites stay the same.
 */
export function extensionApi (): typeof chrome {
  const g = globalThis as { browser?: typeof chrome, chrome?: typeof chrome }
  const api = g.browser ?? g.chrome
  if (api === undefined) throw new Error('no extension api')
  return api
}
