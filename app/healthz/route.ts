import { healthz } from '#lib/api/health'

// Thin adapter. The handler lives in lib/api so it can be tested without a
// build; this file owns only the URL, the runtime and the method mapping.
//
// dynamic: a cached health response would report a dead process as alive.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = healthz
