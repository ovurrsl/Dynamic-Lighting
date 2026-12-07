import { readyz } from '#lib/api/health'
import { corsPreflight } from '#lib/http'

// Thin adapter. The handler lives in lib/api so it can be tested without a
// build; this file owns only the URL, the runtime and the method mapping.
//
// dynamic: a cached readiness response would hide a broken configuration.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = readyz
export const OPTIONS = (request: Request) => corsPreflight(request)
