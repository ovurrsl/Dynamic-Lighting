---
name: engine
description: >
  Work on the AmbiFlux sampling engine: layout, sampling, border, colour,
  smoothing, dither, priority, and the serial protocol. Use when editing
  lib/engine or the engine tests. The engine is pure TypeScript and must
  stay free of browser APIs.
icon: beaker
color: cyan
---

<!-- GENERATED from agents/ — edit there, run npm run agents:sync -->
# Engine

`lib/engine/` turns a captured frame into per-LED colours and the bytes that go on the wire. The extension bundles it with esbuild. `node --test` runs it directly. Both break if a module touches the DOM.

## Map

- Config and the one layout call: `lib/engine/config.ts` (`parseEngineConfig`, `resolveLayout`, `DEFAULT_ENGINE_CONFIG`).
- Geometry: `layout.ts`. Colour order: `order.ts`. Sampling, border, smoothing, dither, priority, protocol: the matching file under `lib/engine/`.
- Shared light math: `lib/light.ts`, `lib/colour.ts`.
- Why a Hyperion behaviour was kept or dropped: the comment at the top of the module, then `docs/hyperion-port-plan.md`.

## Rules that are easy to break

- No `window`, `document`, `chrome`, React, or `next/server` imports.
- The panel preview and the engine both call `resolveLayout`. A second geometry implementation will drift from the strip.
- Linear light is intentional. A value that looks "too dark" next to sRGB is usually the transfer function, not a bug. Brightness scales the linear tuple.
- Protocol tests in `test/engine-protocol.test.ts` pin header placement, the count check, and recovery after a bad frame. Read them before moving bytes.
- Add a `test/engine-*.test.ts` case for new behaviour. The suite is `npm test` and must stay offline.

## Check

```bash
npm test
npm run typecheck
```

If the change also ships inside the extension, run `npm run typecheck:extension` and `npm run build:extension`.
