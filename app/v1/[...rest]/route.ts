import { notFound } from '#lib/api/notfound'
import { corsPreflight } from '#lib/http'

// Thin adapter. Catches every method under /v1/ that no real route matched.
//
// Static and dynamic segments both win over a catch-all in Next's route
// precedence, so this cannot shadow a real /v1 route.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = notFound
export const POST = notFound
export const PUT = notFound
export const PATCH = notFound
export const DELETE = notFound
export const OPTIONS = (request: Request) => corsPreflight(request, 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
