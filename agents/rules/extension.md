---
description: Chrome MV3 extension build, capture, and serial constraints
globs: extension/**,lib/extension/**/*.ts,lib/extension-client.ts,lib/browser-capture.ts,lib/web-serial.ts,scripts/build-extension.mjs
alwaysApply: false
---

# Extension

Manifest V3. The service worker has no DOM and no media APIs. Capture and the serial link run in the offscreen document. Build with `npm run build:extension` (esbuild → `extension/dist`, gitignored). Typecheck with `npm run typecheck:extension`.

- Screen-capture permission and Web Serial pairing need a user gesture. They are requested from the popup, then the offscreen document takes over the port via `getPorts()`.
- `externally_connectable.matches` is the allowlist the panel uses to talk to the extension. Add a new origin there when the panel is served from a new host. Do not widen it to all http(s).
- The manifest `key` pins the extension id. Do not rotate it to "clean up".
- DRM-protected video captures black. A hidden tab throttles a page, which is why the engine lives in the extension. Say so in UI copy instead of promising otherwise.
- If the extension is absent, the panel still has the in-page capture path and the direct Web Serial link. Do not make the extension the only way to light the strip.
