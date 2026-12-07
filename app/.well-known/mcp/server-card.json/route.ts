import { buildServerCard } from '#data/site'

export const runtime = 'nodejs'

export function GET () {
  return Response.json(buildServerCard(), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=3600',
      'access-control-allow-origin': '*'
    }
  })
}
