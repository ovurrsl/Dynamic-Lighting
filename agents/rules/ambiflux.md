---
description: AmbiFlux stack, architecture boundaries, and where the source of truth lives
alwaysApply: true
---

# AmbiFlux

Next.js 16, React 19, HeroUI v3, Tailwind 4, Zod. The app is free; there is no licence database. Read `README.md` before inventing a second architecture.

- This Next.js is not the one you remember. Before using a Next API, read the matching guide in `node_modules/next/dist/docs/` and heed deprecation notices.
- HeroUI v2 patterns are wrong here (no `HeroUIProvider`, no flat props, no Tailwind v3 theme package). Visual contract: `DESIGN.md`. Component map: the HeroUI index in `AGENTS.md`. Fetch the component doc before writing UI.
- HTTP logic lives in `lib/api/`. Each `app/**/route.ts` is a three-line adapter: URL, `runtime`, method. Do not move handler logic into the route file.
- `lib/engine/` is pure TypeScript. No DOM, `window`, or `chrome`.
- The control panel copy is Turkish, sentence case. Keep new UI strings in Turkish.
- Dark is the default first paint (`class="dark"` and `data-theme="dark"` on `<html>` in `app/layout.tsx`). Do not flip the app to light-by-default.
- Do not add third-party MCP servers or skills for Vercel, Next.js, React, or Tailwind. Official-only rule: `docs/tooling.md`.
- Agent tooling has one source: `agents/` (rules, skills, `mcp/servers.json`). `npm run agents:sync` writes it for Cursor, Antigravity, Claude Code and Grok Build. Do not edit the generated copies.
- The live site runs on Hostinger (`light.opex.help`). The Hostinger MCP and skills are for operating that deploy; app code stays host-agnostic (no Hostinger branches, headers or files in `app/` or `lib/`).
- Never commit secrets. `.env` stays in the host environment. MCP config may reference `${env:NAME}` and must not contain token values. The app has no licence signing key.
- Cursor setup for this repo: `docs/cursor.md`.
