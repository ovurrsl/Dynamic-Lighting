---
trigger: glob
globs: "components/**/*.tsx,app/**/*.tsx,app/**/*.css"
---

<!-- GENERATED from agents/ — edit there, run npm run agents:sync -->
# Design

`DESIGN.md` is the visual contract. The installed `@heroui/styles` CSS wins if the two disagree. Do not override HeroUI variables or component classes in `app/styles.css`. Tailwind on a HeroUI component is layout only (flex, gap, padding, width). Colour, radius, and shadow stay on the kit tokens.

- Compose HeroUI components before custom primitives. Use compound parts (`Card.Header`, `Button`) and `onPress`, not `onClick`.
- Use semantic tokens (`bg-background`, `bg-surface`, `text-foreground`, `text-muted`, `bg-accent`, `border-border`). Do not hardcode colours or use raw `gray-*` where a semantic token exists.
- One primary action per region. Status colours (success, warning, danger) only for their meaning, and never as the only signal.
- Hierarchy comes from order, type, spacing, and surface level. The spacing base is 4px. Radii stay on the `--radius` scale. Do not stack a second shadow on a component that already elevates itself. `Surface` does not; `Card` does (`shadow-surface`).
- The page hero is `components/PanelHero.tsx`. There is no separate V3 hero spec in the repo; that file is a labelled interpretation of `DESIGN.md`. Do not replace it with an unrelated marketing layout.
- Cards use HeroUI's own border. Do not redeclare it in `app/styles.css`, and do not redeclare HeroUI's `dark` variant.
- Copy is Turkish and sentence case. No all-caps labels. Respect `prefers-reduced-motion`; do not add decorative motion.
