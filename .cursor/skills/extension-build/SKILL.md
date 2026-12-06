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

# Extension

Chrome MV3 extension. Source is `extension/`; the unpacked build is `extension/dist` and is gitignored.

## Commands

```bash
npm run typecheck:extension   # extension/tsconfig, DOM + chrome + Web Serial types
npm run build:extension       # esbuild → extension/dist
```

Load `extension/dist` as an unpacked extension. The manifest `key` keeps the id stable (`data/extension.ts`). Do not regenerate that key.

## How it is split

- `extension/src/sw.ts` — service worker. No DOM, no media, and Chrome may kill it. Do not capture the screen here.
- Offscreen document — capture, the engine, and the serial writer live here so a background tab cannot throttle them.
- Popup — the user gesture for choosing a screen and for pairing a serial port. After pairing, the offscreen document calls `getPorts()`.
- `lib/extension/messages.ts` — the message contract shared with the panel.
- `lib/extension-client.ts` — the panel's side of that contract.
- `lib/browser-capture.ts` and `lib/web-serial.ts` — the in-page path used when the extension is absent.

## Constraints to keep in the UI

- Screen selection lasts for the browser session and cannot be persisted.
- DRM video (Netflix, Prime, Disney+) captures black.
- `externally_connectable.matches` lists the panel origins. Localhost is only port 3000. A new public origin needs a match entry and the same origin in `lib/extension/external.ts`. Do not use a wildcard host or an unpinned localhost.
- USB on the page uses the direct serial link. The extension is not required to light a strip from the panel.

## Check

Typecheck and build the extension, then `npm test` if a shared `lib/engine` or message type changed. Confirm `extension/dist` is not staged.
