---
description: Chrome MV3 extension build, capture, and serial constraints
globs: extension/**,lib/extension/**/*.ts,lib/extension-client.ts,lib/browser-capture.ts,lib/web-serial.ts,scripts/build-extension.mjs
alwaysApply: false
---

# Extension

Manifest V3. The service worker has no DOM and no media APIs. Capture and the serial link run in the offscreen document. Build with `npm run build:extension` (esbuild → `extension/dist`, gitignored). Typecheck with `npm run typecheck:extension`.

- Screen-capture permission is requested from a panel user gesture via external messaging; the extension has **no popup, options UI, side panel, or native messaging**.
- `externally_connectable.matches` and `AMBIFLUX_EXTENSION_ORIGINS` allow `http://localhost:3000` / `http://127.0.0.1:3000` for local dev and require `https://` for every other origin (wildcards like `*` or `https://*.example` are rejected).
- `minimum_chrome_version` (`120`) stays aligned with `package.json` `browserslist`.
- The manifest `key` pins the extension id. Do not rotate it to "clean up".
- DRM-protected video captures black. A hidden tab throttles a page, which is why the engine lives in the extension. Say so in UI copy instead of promising otherwise.
- If the extension is absent, the panel still has the in-page capture path and the direct Web Serial link. Do not make the extension the only way to light the strip.

## Manifest permission justifications

Adding any new manifest permission requires documenting its justification here first:

- `offscreen`: hosts `offscreen.html` so Chromium keeps sampling/serial output running when the service worker goes idle or the panel tab is in the background.
- `desktopCapture`: prompts the user to select a screen/window/tab for offscreen capture on behalf of the panel.
- `storage`: persists engine configuration, layout, and colour calibration in `chrome.storage.local` across service worker restarts.
