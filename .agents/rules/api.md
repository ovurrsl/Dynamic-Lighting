---
trigger: glob
globs: "lib/api/**/*.ts,app/**/route.ts,lib/auth.ts,test/api.test.ts,test/backend-hardening.test.ts"
---

<!-- GENERATED from agents/ — edit there, run npm run agents:sync -->
# API

Handlers live in `lib/api/` and take a web `Request`. Route files only re-export them. The app is free: there is no licence, no token, and no database.

- Remaining routes are liveness, readiness, version, and the update manifest. Do not add a licence or account gate.
- Profiles live in the browser (`lib/local-presets.ts`), not on the server.
- Tests call the handlers directly (`test/harness.ts`). Do not require a listening server, a port, or a network call for the suite.
- Rate limits are per route and client address, in process memory.
