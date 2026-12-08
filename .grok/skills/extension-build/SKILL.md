---
name: extension-build
description: >
  Build and change the AmbiFlux Chrome extension (Manifest V3): screen
  capture, the offscreen engine host, and Web Serial. Use when editing
  extension/, lib/extension, the browser-capture path, or the extension
  build script.
icon: terminal
color: purple
---

<!-- GENERATED from agents/ — edit there, run npm run agents:sync -->
# Extension

UI-less MV3 extension. Source is `extension/`. The build writes three trees, all gitignored: `extension/dist/chrome`, `extension/dist/edge`, `extension/dist/firefox`. There is no popup, options page, side panel, or native host.

## Commands

```bash
npm run typecheck:extension   # extension/tsconfig, DOM + chrome + Web Serial types
npm run build:extension       # esbuild → extension/dist/{chrome,edge,firefox}
```

Load the matching `extension/dist/<browser>` unpacked. The Chromium manifest `key` keeps the id stable (`data/extension.ts`). Do not regenerate that key.

## How it is split

- `extension/src/sw.ts` — Chrome and Edge service worker. No DOM. Do not capture the screen here.
- Offscreen document — Chromium only. Capture, the engine, and the serial writer live here.
- `extension/src/firefox-background.ts` and `firefox-bridge.ts` — Firefox event page and content-script bridge. No offscreen and no desktopCapture; capture stays on the page. TODO(roadmap) marks that gap.
- `extension/src/api.ts` — `browser` or `chrome`.
- `lib/extension/messages.ts` — the message contract shared with the panel.
- `lib/extension-client.ts` — the panel's side. Chrome and Edge use `sendMessage`. Firefox uses `window.postMessage`.
- `lib/browser-capture.ts` and `lib/web-serial.ts` — the in-page path, which is the primary one. The extension is the last resort.

## Constraints to keep in the UI

- Screen selection lasts for the browser session and cannot be persisted.
- DRM video (Netflix, Prime, Disney+) captures black.
- `externally_connectable.matches` lists the panel origins. Localhost is only port 3000. A new public origin needs a match entry and the same origin in `lib/extension/external.ts`. Do not use a wildcard host or an unpinned localhost.
- USB on the page uses the direct serial link. The extension is not required to light a strip from the panel.

## Check

Typecheck and build the extension, then `npm test` if a shared `lib/engine` or message type changed. Confirm `extension/dist` is not staged.
