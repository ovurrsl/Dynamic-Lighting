---
name: ambiflux-review
description: >
  Review an AmbiFlux change before calling it done. Use when asked to
  review, self-check, or verify a branch. Runs the project's own test,
  typecheck, and build commands and checks the control panel when UI changed.
  Named ambiflux-review so it does not replace Cursor's built-in /review.
icon: bug
color: yellow
---

<!-- GENERATED from agents/ — edit there, run npm run agents:sync -->
# Review

Do not report a pass you did not run. Quote the command and its exit status.

## Always

```bash
npm test
npm run typecheck
npm run lint
npm run audit
```

`npm test` needs no network, database, or build. `npm run audit` runs `npm audit --omit=dev --audit-level=high` and fails on high or critical vulnerabilities. A failure there is a failure of the change.

## When the diff touches them

| Area | Also run |
|---|---|
| `extension/`, `lib/extension`, `lib/engine` shipped to the extension | `npm run typecheck:extension` and `npm run build:extension` |
| `app/`, `components/`, CSS | `npm run build`, then the page in a browser |
| API routes | confirm no licence, token, or database client came back |

## UI pass

On the control panel:

- Hero still shows AmbiFlux, the status chip, Aydınlatma, and Ekrandan Yakala. There is no licence state and no activation modal.
- Renk, önizleme, profiller, yerleşim, and cihaz cards still render. Capture controls in the preview card still call the same handlers. Profiles save in this browser.
- Narrow width: the hero stacks and the capture label is not clipped.

## What to flag

- A route file that grew real logic instead of calling `lib/api`.
- A browser API imported from `lib/engine`.
- A new MCP server or skill that `docs/tooling.md` says not to add.
- A secret, `.env`, or `extension/dist` in the diff.
- A hero change that claims a V3 spec the repo does not contain. The labelled interpretation is `components/PanelHero.tsx`.
