import { buildLlmsTxt } from '#data/site'

export const runtime = 'nodejs'

export function GET () {
  return new Response(buildLlmsTxt(), {
    status: 200,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'public, max-age=3600',
      'access-control-allow-origin': '*'
    }
  })
}
