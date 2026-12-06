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

# Review

Do not report a pass you did not run. Quote the command and its exit status.

## Always

```bash
npm test
npm run typecheck
```

`npm test` needs no network, database, or build. A failure there is a failure of the change.

## When the diff touches them

| Area | Also run |
|---|---|
| `extension/`, `lib/extension`, `lib/engine` shipped to the extension | `npm run typecheck:extension` and `npm run build:extension` |
| `app/`, `components/`, CSS | `npm run build`, then the page in a browser |
| Licence signing or storage | re-read `lib/licence.ts` and the API tests; confirm no key was committed |

## UI pass

On the control panel, with no licence and with the activation modal:

- Hero still shows AmbiFlux, the licence state, the status chip, Aydınlatma, and Ekrandan Yakala.
- Lisans ekle opens the modal and Kapat / success still returns to the panel. The panel underneath must stay mounted.
- Renk, önizleme, profiller, yerleşim, and cihaz cards still render. Capture controls in the preview card still call the same handlers.
- Narrow width: the hero stacks and the capture label is not clipped.

## What to flag

- A route file that grew real logic instead of calling `lib/api`.
- A browser API imported from `lib/engine`.
- A new MCP server or skill that `docs/tooling.md` says not to add.
- A secret, `.env`, or `extension/dist` in the diff.
- A hero change that claims a V3 spec the repo does not contain. The labelled interpretation is `components/PanelHero.tsx`.
