import { buildPageMarkdown } from '#data/site'
import { buildAgentLinkHeader } from '#lib/agent-negotiation'

export const runtime = 'nodejs'

export function GET (request: Request) {
  const url = new URL(request.url)
  const rawPath = url.searchParams.get('path') ?? '/'
  const markdown = buildPageMarkdown(rawPath)

  if (markdown === null) {
    return new Response('Not Found\n', {
      status: 404,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        vary: 'Accept'
      }
    })
  }

  return new Response(markdown, {
    status: 200,
    headers: {
      'content-type': 'text/markdown; charset=utf-8',
      vary: 'Accept',
      link: buildAgentLinkHeader(rawPath),
      'cache-control': 'public, max-age=300'
    }
  })
}
