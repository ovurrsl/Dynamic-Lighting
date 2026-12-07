import { updatesManifest } from '#lib/api/updates'
import { corsPreflight } from '#lib/http'

// Thin adapter. The handler lives in lib/api so it can be tested without a
// build; this file owns only the URL, the runtime and the method mapping.
//
// dynamic: the manifest should follow the running build.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = updatesManifest
export const OPTIONS = (request: Request) => corsPreflight(request)
