import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

import {
  buildAgentLinkHeader,
  normalizePagePath,
  prefersMarkdown
} from '#lib/agent-negotiation'
import {
  HSTS_HEADER_VALUE,
  buildCspHeader,
  generateCspNonce,
  isHstsEnabled
} from '#lib/security-headers'

const AGENT_PAGE_PATHS = new Set(['/', '/about', '/contact', '/terms'])

export function proxy (request: NextRequest) {
  const rawPathname = request.nextUrl.pathname
  const pathname = normalizePagePath(rawPathname)
  const isAgentPage = AGENT_PAGE_PATHS.has(pathname)
  const hstsEnabled = isHstsEnabled(process.env)
  const nonce = generateCspNonce()
  const cspHeader = buildCspHeader({
    nonce,
    isDev: process.env.NODE_ENV === 'development',
    upgradeInsecure: hstsEnabled
  })

  if (
    isAgentPage &&
    (request.method === 'GET' || request.method === 'HEAD') &&
    prefersMarkdown(request.headers.get('accept'))
  ) {
    const rewriteUrl = new URL('/api/markdown', request.url)
    rewriteUrl.searchParams.set('path', pathname)
    const response = NextResponse.rewrite(rewriteUrl)
    response.headers.set('Content-Security-Policy', cspHeader)
    if (hstsEnabled) response.headers.set('Strict-Transport-Security', HSTS_HEADER_VALUE)
    return response
  }

  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('Content-Security-Policy', cspHeader)

  const response = NextResponse.next({
    request: {
      headers: requestHeaders
    }
  })

  response.headers.set('Content-Security-Policy', cspHeader)
  if (hstsEnabled) {
    response.headers.set('Strict-Transport-Security', HSTS_HEADER_VALUE)
  }

  if (isAgentPage) {
    response.headers.set('Link', buildAgentLinkHeader(pathname))
    response.headers.append('Vary', 'Accept')
  }

  return response
}

export const config = {
  matcher: [
    {
      source: '/((?!_next/static|_next/image|favicon.ico).*)'
    }
  ]
}
