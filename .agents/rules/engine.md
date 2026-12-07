---
trigger: glob
globs: "lib/engine/**/*.ts,test/engine-*.test.ts,lib/light.ts,lib/colour.ts"
---

<!-- GENERATED from agents/ — edit there, run npm run agents:sync -->
# Engine

`lib/engine/` is shared by the extension and by `node --test`. It must not import DOM, `window`, `chrome`, React, or Next.

- Read the module header before changing an algorithm. It records which Hyperion.NG behaviour was ported and which defect was left out. The plan is `docs/hyperion-port-plan.md`.
- Light math is linear. Do not "fix" a mid-sRGB value that lands lower in linear; that is the point of the decode.
- New behaviour needs a test under `test/engine-*.test.ts` that runs with the rest of `npm test` (no browser, no network).
- Layout geometry comes from `resolveLayout`. The panel preview and the engine must keep calling the same function.
