---
name: api-licence
description: >
  Work on the AmbiFlux control-plane API and licence flow: activate, refresh,
  presets, health, signing, and storage. Use when editing lib/api, app route
  adapters, lib/licence.ts, auth, grants, or the API tests.
icon: shield
color: blue
---

# API and licence

The control plane is a Next.js app. HTTP behaviour lives in `lib/api/` and is tested without starting a server.

## Where the code is

| Piece | Path |
|---|---|
| Handlers | `lib/api/licence.ts`, `presets.ts`, `health.ts`, `updates.ts`, `notfound.ts` |
| Route adapters | `app/**/route.ts` — re-export the handler, set `runtime` and `dynamic` |
| Signing | `lib/licence.ts` (Ed25519, sorted `features`, ASCII signing input) |
| Request auth | `lib/auth.ts` |
| What the client stores | `lib/client-api.ts` (`LicenceGrant`) |
| Storage | `lib/storage/` — memory in dev, Supabase in production |
| Tests | `test/api.test.ts`, `test/client-api.test.ts`, `test/backend-hardening.test.ts`, `test/harness.ts` |

## Rules that are easy to break

- Keep the handler in `lib/api`. A route file stays a three-line adapter. Licence routes use `runtime = 'nodejs'` because `node:crypto` Ed25519 is not available on the edge, and `dynamic = 'force-dynamic'` so a cached token is never served to the wrong machine.
- The bearer token is the only credential. Presets do not have a separate session.
- `features` is inside the signed payload. The client must read rights from the verified grant. A local boolean that "turns a feature on" is the bug this design exists to prevent.
- `POST /v1/licence/refresh` accepts an expired token. The panel clears the stored token only on 401, 403, or 404.
- Tests construct a `Request` and call the handler. Do not add a test that needs a port, Postgres, or the network.
- `npm run dev` may mint a temporary signing key and seed `AF-DEV-0000-0000` in memory. Production must keep rejecting `STORAGE=memory`. `next start` sets `NODE_ENV=production`.
- RLS is enabled with no policies. The API uses the service role and bypasses RLS. Do not add a permissive policy.
- Never print or commit `LICENCE_SIGNING_KEY`.

## Check

```bash
npm test
npm run typecheck
```

Read `lib/licence.ts` and the failing test before changing the signed bytes. The encoding and the sort order are pinned on purpose.
