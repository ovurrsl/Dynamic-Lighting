import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

import {
  buildAgentLinkHeader,
  normalizePagePath,
  prefersMarkdown
} from '#lib/agent-negotiation'

export function proxy (request: NextRequest) {
  const pathname = normalizePagePath(request.nextUrl.pathname)

  if (
    (request.method === 'GET' || request.method === 'HEAD') &&
    prefersMarkdown(request.headers.get('accept'))
  ) {
    const rewriteUrl = new URL('/api/markdown', request.url)
    rewriteUrl.searchParams.set('path', pathname)
    return NextResponse.rewrite(rewriteUrl)
  }

  const response = NextResponse.next()
  response.headers.set('Link', buildAgentLinkHeader(pathname))
  response.headers.append('Vary', 'Accept')
  return response
}

export const config = {
  matcher: ['/', '/about', '/contact', '/terms']
}
