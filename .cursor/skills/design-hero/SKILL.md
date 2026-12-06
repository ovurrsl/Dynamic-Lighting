---
name: design-hero
description: >
  Change the AmbiFlux control-panel look, including the hero. Use when
  editing components, app/styles.css, app/layout.tsx, or DESIGN.md.
  Follow HeroUI v3 and DESIGN.md. There is no separate V3 hero mockup.
icon: book-open
color: brand
---

<!-- GENERATED from agents/ — edit there, run npm run agents:sync -->
# Design and hero

## Read first

1. `DESIGN.md` — tokens, type, radius, elevation, do and don't.
2. The `heroui-react` skill already in `.claude/skills/heroui-react/` and `.agents/skills/heroui-react/`. Fetch the component's `.mdx` (or run that skill's `scripts/get_component_docs.mjs`) before using a component. HeroUI v2 APIs are wrong.
3. `app/styles.css` and `app/layout.tsx`. Tailwind is imported before `@heroui/styles`. Dark is set on `<html>` with both `class` and `data-theme`. Do not redeclare the `dark` variant.

## The hero

`components/PanelHero.tsx` is the page hero. The file comment is the label: it is an interpretation of `DESIGN.md`, because the repo has no V3 hero specification (no mockup, no issue, no branch, no comment that defines one).

Keep these when you change it:

- One `Surface`, the HeroUI type scale, Turkish sentence case, one primary button (screen capture). The power switch stays a switch, not a second primary button.
- Status uses `Chip` colours for meaning (off, capture, warning, error). Colour is not the only text.
- The same actions the panel already had: lighting and browser capture. There is no licence button. Do not add one while restyling.
- Semantic tokens only. No second palette, no icon font, no gradient decoration.
- `Card` already applies `shadow-surface`. `Surface` does not, so the hero sets it. Dark mode's surface shadow is transparent; the `border-border` is what matches the cards.

## Check

`npm run typecheck` and `npm run build`. Then open `npm run dev` and use the hero: the lighting switch still toggles, and the capture button still starts and stops. Check a narrow viewport as well as a desktop width. The `next-dev-loop` skill in `.claude/skills/next-dev-loop/` is the runtime check when `next dev` is up.
