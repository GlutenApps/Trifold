# Design tokens

Palette "Slate and bone": near-monochrome slate surfaces, warm bone as the only accent, so ally, enemy, healthy, bloodied and down carry all the colour. Sixteen colours are picked by hand, ten neutrals and six hues, and every other colour is a step worked out from one of them (ADR 0094). The CSS custom properties in `apps/desktop/src/renderer/styles/global.css` are the source; this page lists them. Features use the tokens, never literal colours; [UI-GUIDELINES.md](UI-GUIDELINES.md) §13 says which to use.

## Neutrals

| Token | Dark | Light | Use |
| --- | --- | --- | --- |
| bg | #14181D | #F3F0E8 | window background |
| bg-rail | #11151A | #EAE6DC | rails, bars, docks |
| bg-panel | #1C2229 | #FFFDF8 | panels, cards |
| bg-hover | #232A33 | #E6E1D6 | hover |
| bg-active | #252D36 | #DDD6C7 | selected, pressed, menus |
| border | #333D48 | #CFC7B5 | every border |
| text | #E6E1D6 | #1F2429 | text |
| text-muted | #9AA3AD | #5C6670 | secondary text, icons at rest, neutral combatants |
| accent | #C5BEAF | #1C2229 | primary buttons, focus, live, count badges |
| accent-contrast | #14181D | #F3F0E8 | text on accent |

The light theme's accent is the brand's slate rather than a darkened bone, so selection and primary buttons read as slate on paper.

## Hues

| Token | Dark | Light | Means |
| --- | --- | --- | --- |
| red | #E0685E | #C2483F | harm and hostility: errors, delete, enemies, bloodied, damage, high difficulty |
| amber | #E0B252 | #A87A18 | warnings, conditions, moderate difficulty |
| green | #6FB08A | #3F8A5E | health, saved, low difficulty |
| blue | #6FA4E0 | #3B75B8 | allies, temp HP |
| rust | #C45C45 | #A84A30 | the brand (logo) and the on-air button |
| on-rust | #FFF6F4 | #FFF6F4 | text on rust |

## Steps

Worked out with `color-mix(in srgb, …)`, so each theme gets its own:

| Step | Rule | Use |
| --- | --- | --- |
| `--X-ink` | 60% X + 40% `--text` | coloured text on the hue's tints |
| `--X-edge` | 60% X over transparent | lines, rings, flashes |
| `--X-strong` | 35% | pressed under the pointer, highlights |
| `--X-soft` | 20% | pressed, focused, selected; banners |
| `--X-subtle` | 10% | marked rows, resting tints |

X is `red`, `amber`, `green` or `blue`; the accent has edge, strong, soft and subtle. `--accent-hover` and `--rust-hover` mix in white. `--on-hue` (text on a solid hue) is `--bg` in dark and `--bg-panel` in light. `--code-bg` is `--bg` darkened.

## Meanings

| Token | Is |
| --- | --- |
| danger, enemy | red |
| warn | amber |
| ok | green |
| ally | blue |
| neutral | text-muted |
| tally / tally-contrast | rust / on-rust |
| damage-tint / -edge / -ink | red subtle / edge / ink |
| heal-tint / -edge / -ink | green subtle / edge / ink |
| temp-tint / -edge / -ink | blue subtle / edge / ink |
| cond-tint / -edge / -ink | amber subtle / edge / ink |
| brand-frame / brand-core | #E6E1D6 / rust in dark, #14181D / rust in light |

Health bar: healthy `ok` → bloodied `warn` → down `danger`.

## The TV's palette

The player window and the console's map canvas ignore the console theme. Their colours are fixed tokens in both themes: `--tv-*` for scene backdrops (dark, parchment, stone) and the ink on each, `--tv-dark-muted` for a title card's subtitle, `--scrim`, `--scrim-soft` and `--scrim-strong` behind overlays and labels; `--token-*` for token faces and edges, `--token-shade` and `--glyph-edge` for an engraved token, `--drag-shadow` under a dragged one; `--fog-mist` and `--fog-hatch` for fog; `--ruler` and `--ruler-casing` for the measuring ruler, and `--area-fill` for the squares an area shape covers. The map surfaces also keep the dark theme's hues, so `--token-enemy-edge` (red edge) and `--token-neutral-edge` (the dark text-muted) look the same in both themes.

## Type

- UI: Outfit, weights 400 and 600. Base 13 px, line height 1.4. Panel titles 13 px/600, section labels 12 px/600 muted, big numbers (dice totals, round) 26 px mono.
- Numbers, dice, codes, initiative, hotkeys: IBM Plex Mono 400/500.
- Sentence case everywhere. No all-caps except small section labels (12 px, letter-spacing 0.06 em).

## Shape and size

- Radii: panels 14 px (`--radius-lg`), cards 10 px (`--radius`), every control (buttons, icon buttons, fields, toolbars) 6 px (`--radius-control`), badges pill.
- Control scale (see [UI-GUIDELINES.md](UI-GUIDELINES.md)): regular 30 px for buttons, icon buttons and fields (`--control-h`); compact 26 px in window chrome (`--control-h-compact`); row actions 22 px, icon-only, always on screen and quiet until their row is in use (`--control-h-row`, `--quiet`). Icons 16 px in icon buttons, 14 px in rows and beside text. Dice chips 34 px (26 px in the compact tray), tabs 28 px.
- Top bar 44 px; tab strips and panel headers 34 px; live strip 42 px; gutters 8 px; panel padding 10 × 12 px; card padding 12 px; row gap 6 px.
- Borders 1 px `border`; focus ring 2 px `accent` inset; live and selected states use an `accent` border; a focused-but-idle panel is `border` only.
- Shadows only on floating things (menus, drag ghosts): `--shadow`.

## Component looks

- Initiative row: 4 px left rule in the enemy, ally or neutral colour, active row gets an accent border, HP as `28/44`, badges for hidden / holding / conditions.
- Dice chip: mono label, accent border and `--accent-soft` fill when in the pool, accent count badge top-right.
- Tab-like segments (Normal / Adv / Dis): joined buttons, pressed one filled with accent.
- Empty states: one muted sentence plus the one action that fixes it.
