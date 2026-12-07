/**
 * Strict Content Security Policy and opt-in HSTS helpers.
 *
 * Kept free of Next.js runtime imports so unit tests can verify policy
 * generation directly without booting a server.
 */

export const HSTS_HEADER_VALUE = 'max-age=63072000; includeSubDomains'

export interface CspOptions {
  nonce: string
  isDev?: boolean
  includeWasmEval?: boolean
  upgradeInsecure?: boolean
}

export function isHstsEnabled (env: Record<string, string | undefined> = process.env): boolean {
  const raw = env.SECURITY_HSTS?.trim().toLowerCase()
  return raw === '1' || raw === 'true'
}

export function generateCspNonce (): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

export function buildCspHeader (options: CspOptions): string {
  const {
    nonce,
    isDev = false,
    includeWasmEval = true,
    upgradeInsecure = false
  } = options

  const scriptParts = [
    "'self'",
    `'nonce-${nonce}'`,
    "'strict-dynamic'"
  ]
  if (includeWasmEval) scriptParts.push("'wasm-unsafe-eval'")
  if (isDev) scriptParts.push("'unsafe-eval'")

  const directives = [
    "default-src 'self'",
    `script-src ${scriptParts.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    "worker-src 'self' blob:",
    "connect-src 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'"
  ]

  if (upgradeInsecure) {
    directives.push('upgrade-insecure-requests')
  }

  return `${directives.join('; ')};`
}
