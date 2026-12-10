# ADR 0094 — One palette: sixteen colours and a rule for the rest

**Status:** accepted, 2026-12-08 (Ian). In force.

- **Amends:** ADR 0004 (the Slate and bone palette) and ADR 0013 (colours from tokens); `docs/TOKENS.md`; `docs/UI-GUIDELINES.md`, which gains §13 Colour and loses the accepted exception for four literal colours.
- **Prompted by:** a review of `global.css` that counted about 32 colours, seven of them reds, and 22 accent tints at 12 different strengths.

## Since then

Checked against the code on 2026-12-10 (DESIGN §10 item 62):

- The map surfaces declare the dark hues again → they also keep the dark theme's `--neutral`, `--accent` and `--accent-contrast`, so a selected token's ring and a two-tone token's glyph stay bone on a map in the light theme (`apps/desktop/src/renderer/styles/global.css`).

## Context

The console's colours grew one at a time. Each new state got its own hex or its own `color-mix()` strength:

- **Seven reds:** danger, enemy, the on-air tally, the fight pill, the damage tint, edge and ink, and the token's enemy edge. Side by side, the tally and danger read as two different errors.
- **Tints at every strength:** a pressed button at 18%, a selected cell at 20%, a drop target at 22%, a marked row at 9% and 15%. Nothing said which to pick for a new one.
- **Roles borrowed health colours:** an ally's row was green and a neutral's amber, the same as healthy and bloodied.
- **Copies drifted silently:** main's window colours, the splash and the phone page's browser colour repeat tokens by hand, and nothing checked them.

## Decision

**Sixteen hand-picked colours:** the ten neutrals keep their values (`--bg` to `--accent-contrast`). Six hues are new or reset:

| Hue | Dark | Light | Means |
|---|---|---|---|
| `--red` | #e0685e | #c2483f | harm and hostility |
| `--amber` | #e0b252 | #a87a18 | warnings, conditions |
| `--green` | #6fb08a | #3f8a5e | health, saved |
| `--blue` | #6fa4e0 | #3b75b8 | allies, temp HP |
| `--rust` | #c45c45 | #a84a30 | the brand and on-air only |
| `--on-rust` | #fff6f4 | #fff6f4 | text on rust |

**Everything else is a step**, worked out once with `color-mix(in srgb, …)` so each theme gets its own:

- **Coloured steps:** ink (60% hue with 40% `--text`), edge 60%, strong 35%, soft 20% and subtle 10% for each of red, amber, green and blue.
- **Accent tints:** edge, strong, soft and subtle.
- **Hover:** `--accent-hover` and `--rust-hover` mix in white.
- **Text on a solid hue:** `--on-hue`, which is `--bg` in dark and `--bg-panel` in light.

The old tints map onto these:

- **Subtle:** rest and marked tints.
- **Soft:** pressed, focused and selected states, and banners.
- **Strong:** pressed under the pointer, and highlights.
- **Edge:** lines, rings and flashes.

**Meanings stay as aliases:**

- `--danger` and `--enemy` are red, `--warn` amber, `--ok` green, `--ally` blue, and the new `--neutral` is `--text-muted`.
- `--tally` is rust.
- The damage, heal, temp and condition tints are their hue's subtle, edge and ink.

Styles name colours by meaning, or by hue and step for a tint. `--fight` goes: the encounter's fight pill is soft red with an edge and ink.

**Roles and health are separate:**

- **Side:** a combatant's row, token and chip take `--enemy`, `--ally` or `--neutral` (red, blue, grey).
- **Health:** the HP bar, bloodied and the difficulty bands keep ok, warn and danger.

**The map surfaces keep the dark hues:**

- **Which surfaces:** the TV window and the phone page never take the light theme, and the console's map does.
- **How:** `global.css` declares the dark hues again on `.player`, `.map-surface`, `.pc-map-surface`, `.pc-tv-top` and `.pc-tv-corner`, and declares the steps on those selectors as well as on `:root`. A custom property worked out on `:root` reaches children already computed and would not follow their hues.
- **Why not the whole `.pc-map`:** the player console's own cards and pills float there on theme panels.

**The last literals become tokens:**

- **Scrims:** `--scrim`, `--scrim-soft` and `--scrim-strong` replace the four `--tv-scrim*` tokens.
- **TV block:** `--tv-dark-muted`, `--token-shade`, `--glyph-edge` and `--drag-shadow` join it.
- **Brand:** `--brand-frame` and `--brand-core` colour the logo mark.

**Copies are tested:**

- **`src/main/palette.ts`** holds the window colours main needs.
- **`src/main/palette.test.ts`** checks it, the splash, the phone page's `theme-color`, the map hues and the logo's fallbacks against `global.css`.
- **`apps/desktop/styles.test.ts`** fails on any literal colour in a stylesheet outside the token declarations.

## Consequences

- **What the DM sees:**
  - Allies are blue and neutrals grey in the tracker.
  - The on-air button is the logo's rust, not a second red.
  - The fight pill and the warning badges are soft tints with coloured text.
- **A new colour is a choice of hue and step.** It never needs a new hex, and the test stops one.
- **Tints are see-through now.** Banners and the timer's done state used to be mixed with the panel colour and now show what is under them. The sheet's edit bar stays opaque because it is sticky.
- **Two contrast notes:**
  - **Text on dark rust:** the brand's dark rust under `--on-rust` is 4.0:1, about the old tally's 4.1:1, below 4.5:1 for small text. The on-air button's label is bold.
  - **Text on light amber and green:** neither reaches 4.5:1 under any one text colour. The `warn` badge moved to soft amber with ink, which passes, and nothing else puts text on solid green.
