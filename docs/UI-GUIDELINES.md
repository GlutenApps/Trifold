# UI guidelines

How Trifold's console looks and why. Read this before building or changing any UI. The rules exist so a row of controls lines up without local fixes, and so a difference in size always means a difference in importance (see ADR 0013).

Colours, fonts and the palette are in [TOKENS.md](TOKENS.md); the CSS tokens live in `apps/desktop/src/renderer/styles/global.css`, and §13 says which colour to use. Never use a literal colour, size or radius where a token exists. The TV's backdrops, scrims and token faces have their own fixed tokens (`--tv-*`, `--token-*`), so the player window follows the same rule.

## 1. The control scale

Every button, icon button, text field, number field and select takes its height from one of three tiers. All controls on one line use the same tier.

| Tier | Height | Token | Where |
|---|---|---|---|
| Regular | 30 px | `--control-h` | Panel content: toolbars, headers, forms, the combat bar, drawers, pop-up bodies; the top bar (44 px tall) |
| Compact | 26 px | `--control-h-compact` | Window chrome: tab strips, dock and pop-up headers, live strip, web bar |
| Row | 22 px | `--control-h-row` | Actions inside a list row; icon-only |

The chrome bars (`.tabs`, `.dock-tabs`, `.dh`, `.fly-head`, `.strip`, `.web-bar`) set `--control-h` to the compact tier, so a plain `btn`, `chrome-btn` or input placed in them is compact automatically. The top bar is the exception: it is the window's title bar, holds the global search and the campaign switcher, and keeps the regular tier. Do not add a new chrome bar without adding it to that list in `shell.css`.

| Class | Gives you |
|---|---|
| `btn` | Text button at the current tier (30, or 26 in chrome) |
| `btn small` | Compact text button (26) inside panel content. Use it only for an inline confirm strip, a segmented choice inside a drawer or pop-up, a hint action in an empty state, or a section heading's Add or Set by hand in the sheet's editing state (ADR 0084). Never mix it with regular controls on one line. |
| `chrome-btn` | Square icon button at the current tier |
| `chrome-btn xs` | Row-tier icon button (22) |
| `icon-toolbar` | A bordered group of `chrome-btn`s, exactly one control tall |
| `seg` | Joined text buttons (segmented choice); all the same class |
| `Stepper` | A count changed by − and + or typed: an `icon-toolbar` holding two 24 px-wide `chrome-btn`s and a borderless number field at the toolbar's inner height (ADR 0084). Use the component; don't rebuild it |
| Set-by-hand field | A number field at the row tier (22 px), only for a worked-out number inside a list row while its section's **Set by hand** toggle is on (ADR 0084) |
| `title-field` | A text field that edits a title at the title's own size: the character name in the sheet's editing state (18 px). The one field with a larger font |

There is no smaller text button: no `btn tiny`.

**No local overrides.** Never set `height`, `min-height`, `padding`, `font-size` or `border-radius` on `.btn`, `.chrome-btn` or a field in a feature stylesheet. If something does not fit, the fix is a layout change or a change to this document and the scale, not a one-off. Width is fine (`input.narrow`, a fixed-width number field).

**The one taller control:** the dice pop-up's Roll button (`.roll-btn`, 36 px) is the hero action of its tool and is deliberately bigger. Anything else that wants to be bigger needs an ADR.

## 2. Hierarchy

Importance comes from colour and placement, not from mixing sizes.

- **Primary:** `primary` (accent fill). At most one per group: the action the group exists for (Damage, Next turn, Set active scene, Create).
- **Danger:** `danger`. Destructive actions and End combat.
- **Secondary:** plain `btn` or `chrome-btn`.
- **Table-critical text buttons.** These stay as words, never icons, because the DM must read them at a glance during play: **Next turn**, **End combat**, **Panic mute**, **Blackout**, **Roll**. They take the tier of the bar they sit in.
- Chrome (compact) is quieter than content (regular), which is quieter than nothing: that is the intended reading order.

## 3. Icons or words

- Prefer an icon button with a `title` tooltip and a matching `aria-label` (name the target: `Remove Goblin`, not just `Remove`).
- Use words when the action has no clear icon, when it is table-critical (above), or when it is a form submit (Create campaign, Save and add another).
- Within one group, use one or the other. A toolbar of icons with one text button in the middle is a mistake unless that button is primary or table-critical.
- Show hotkeys through `hk()` in the tooltip, never as literal text.

## 4. Icon sizes

Set by CSS from the button, never at the call site. Do not pass `size` to an `<Icon>` inside a button.

| Context | Size | Token |
|---|---|---|
| `chrome-btn` (regular or compact) | 16 px | `--icon` |
| `chrome-btn xs` | 14 px | `--icon-row` |
| Icon beside text in a `btn` | 14 px | `--icon-text` |
| Standalone icon in a list row or label | 14 px (pass `size={14}`) |
| Decorative chevron or tab close | 12 px minimum |

`<Icon>` defaults to 16. Never type a glyph (`×`, `−`, `+`, `▲`, `▼`, `✕`) where an icon exists; use `<Icon name="close|minus|plus|up|down">`.

## 5. Type

| Size | Use |
|---|---|
| 11 px | Only keycaps (`.kbd`) and badges (`.badge`, count badges on chips, token order numbers) |
| 12 px | Secondary text (`.small`, `.muted.small`), compact buttons, section labels, counts, meta |
| 13 px | Body text, regular buttons, fields (the base) |
| 16 / 18 / 22 px | Note titles / campaign and page titles / the stat-block name |

Nothing goes below 11 px. Muted text uses `--text-muted`, which keeps about 6:1 contrast in both themes; do not lower it with `opacity`.

**Section headings** inside a panel are `<h2>` (12 px, 600, muted). Sub-sections use `<h3>` (13 px, 600). Do not use `<strong>` or a styled `<span>` as a heading. No `<h1>` inside a panel (ADR 0003); only Library pages carry one.

## 6. Shape

| Thing | Radius |
|---|---|
| Every control: buttons, icon buttons, fields, selects, toolbars | 6 px (`--radius-control`) |
| Cards, panels, banners | 10 px (`--radius`) / 14 px (`--radius-lg`) |
| Chips, badges, pips | pill (`999px`) |

## 7. Click targets

Nothing clickable is smaller than 20 × 20 px, and anything used during combat is at least the row tier (22 px). Small visuals (a tag chip's ×, a tab's close) get a target of at least 16 px inside a larger chip, preferably 20.

## 8. Rows and lists

- **Row actions are always on screen, quiet until the row is in use** (ADR 0020). Wrap them in `.row-actions`: they rest at the `--quiet` opacity and come up to full when the row is hovered, holds focus or is selected; the rule is in `responsive.css` and covers every list, so never hide or reveal actions per feature. A toggle that is on (`aria-pressed`) stays full, so its state reads at rest; use that instead of a separate status badge.
- **No exceptions:** every list uses the same quiet actions, the Encounters list included. Each action keeps its place on every row: when one does not apply (Delete for the fight in progress), it stays in its slot, disabled, with a `title` that says why, rather than disappearing and shifting the others. A disabled icon button is grey, at the fainter `--disabled` opacity, with a not-allowed pointer, so it never passes for a quiet one. An action that can never apply to that kind of row (Prepare on a cantrip, which no class prepares) is not shown at all: an empty `.row-slot` keeps its place (ADR 0084).
- Row actions are `chrome-btn xs`, icon-only. A row that needs words for its action (Restore, Show) is a sign the action belongs in the selected item's inspector, or it gets a `title` and an icon.
- Rows of the same kind look the same everywhere: if PC rows have row actions, NPC rows do too.
- **Columns, not piles** (ADR 0084). Every row in a list has the same cells in the same places, so the eye can run down a column. Numbers sit in fixed-width columns (a grid with set widths, never `auto` or `space-between`), and a cell a row doesn't use keeps its width. Lists that sit together share their columns: the passives use the skills' columns, so their numbers sit under the skills' numbers.
- **A number set by hand** over what the app works out is shown in the warning colour (gold), with "set by hand" for screen readers and the worked-out value in its `title`. No pencil or other mark beside it. Setting numbers by hand is one **Set by hand** toggle per section, not a control on every line.

## 9. Common actions

One pattern each. Reuse these; do not invent a variant.

| Action | Control |
|---|---|
| **Delete** (destroys data) | `trash` icon, `danger`, then the inline confirm |
| **Remove from a list** (the thing survives elsewhere: a track from a playlist, a combatant from a fight, a folder from the music scan) | `close` icon, no confirm |
| **Inline confirm** | Use `<InlineConfirm>` from `features/shell/InlineConfirm.tsx`; never hand-write one. The row's actions become one line: muted "Delete *name*?", `btn small danger` **Delete**, `btn small` **Keep**. Pass `verb` when the action is Remove or Restore, and `question` when the consequence needs saying ("Overwrite the Library with this backup?"). An action that is not a delete passes `action`, `tone="primary"` and `keep` for its own button words (Make it a Trifold character, Keep it External). Keep takes focus; Escape or Keep cancels. No dialogs. Deleting a whole campaign keeps its stronger type-the-word confirm. |
| **Add** | `plus` icon button (`primary` when it is the panel's main action) in the header. When the add must say what it adds (Add action, Goblin Warrior), a `btn` with a `plus` icon and the words. A text submit when it needs a typed name (Create, under Create campaign). Never a typed `+` in a label. |
| **Back** | `left` icon `chrome-btn` at the start of the header, `title="Back to …"` |
| **Close** a pop-up, flyout or drawer | `close` icon `chrome-btn xs` at the end of its header |
| **Edit** | `pencil` icon |
| **Start / play / resume** | `play` icon in a row; `btn primary` with words in a header (Start combat, Set active scene), always the same tier for the same action |
| **Reorder** | `up` / `down` icons at row tier (22 px each), or drag; never squeezed. Where a row is full of other controls, a `grip` handle (`chrome-btn xs drag-handle`) at its start carries the drag, and the arrow keys on the focused handle move it one place |
| **Show an error** (something failed, or what was entered is wrong) | A `banner error` with `role="alert"` where the message belongs, under the field or button it is about. Amber `warn-text` is for notices and warnings that are not errors. No plain red error text |
| **Dismiss** an error banner | `btn small` **Dismiss**, when the error stays until something clears it; none on a field's error that goes when the field changes or the action is tried again |

## 10. Panel widths and layouts

See ADR 0014 for the reasoning behind these.

- **The floor.** A stage panel is never narrower than 480 px, and a dock tool is never narrower than 360 px. The shell guarantees both (`PANEL_MIN`, `DOCK_MIN` in `stores/shellLayout.ts`). Build every panel to work from its floor up, with no sideways scrolling at any width.
- **The shell decides what fits.** When the window narrows, the dock folds to icons first, then two stage groups fold into one stack. Features never need to know about this.
- **Switch points.** A panel's own layout gains a column only at **640** or **960** px, written as `@container panel (min-width: …)` or `(width < …)`, and only when every column then gets the room its content needs. No other panel-level breakpoints. The `panel` container is the panel's content box (24 px of padding inside the panel edge), so a 480 px panel has about 454 px of content, and "960" switches when the panel itself is about 984 px wide.
- **Window chrome** (top bar, live strip, Library nav) responds to the window with `@media` at 1180 or 960 px, shedding what has another home first. One more is on purpose: the player console's strip holds far less than the GM's, so it keeps its dice pool down to 800 px.
- **The phone page is outside these rules.** It chooses between its layouts from the window's own width (640 and 1279 px in `playerUi/web.css`, docs/PLAYER-MODE.md), because a phone, a tablet and a laptop browser are different windows, not panels.
- **Inner parts follow their own width.** A results list, a row or a drawer that has to adapt declares its own container (`container: results / inline-size`) and queries that, not the panel. Example: the compendium list hides its type and size columns when the list is narrow, whatever the panel's width.
- **Secondary content is a strip, not a column.** A log or summary that is usually short sits across the bottom (collapsible) rather than taking a full-height column.
- **List and detail below 960 px:** show the list or the detail, not two short scrolling boxes. Selecting opens the detail with a `left` "Back to …" button; going back keeps the query, filters and scroll position. Campaign Notes (below 640) and the compendium (below 960) work this way.
- **One scroll per panel when stacked.** In a one-column layout the panel scrolls as a whole; avoid fixed-height boxes that scroll separately.
- **Check it** at 480, 640, 960 and a wide width, and for a dock tool at 360.

## 11. Checklist for new UI

1. Every control on each line uses one tier; no `height`/`padding`/`font-size`/`radius` overrides on controls.
2. Hierarchy comes from `primary` / `danger`, at most one primary per group.
3. Icon buttons have `title` and a target-naming `aria-label`; no `size` on icons inside buttons; no typed glyphs.
4. No text below 12 px except keycaps and badges.
5. Row actions are `chrome-btn xs` inside `.row-actions`, always on screen and quiet until the row is in use (ADR 0020).
6. Delete, remove, add, back, close and confirm follow section 9.
7. Colours and radii come from tokens: a hue and a step, never a new colour (§13). Native controls (checkboxes, radios, sliders), selected text, `<mark>` and the fallback focus ring take the accent from `global.css`; never leave a browser or system colour showing.
8. Headings are `h2` / `h3`; no `h1` in a panel.
9. Works from 480 px (360 px for a dock tool) with no sideways scrolling; layout switches only at 640 or 960 (§10).
10. Check it in both themes, at 1366 × 768, and at half of a 1920 screen.

## 12. Accepted exceptions

The owner looked at these after the December 2026 audit and chose to keep them. They are not patterns to copy; a new control follows the sections above.

- **Accept and Deny on a player's request** (Players tool) are words, not icons: the choice is made mid-session and words are harder to misread. The same choice under Sent by players keeps its tick and cross.
- **Share and Send** confirm in their own way and not through `InlineConfirm`.
- **The long rest confirm** (a sheet's Resources) is written by hand and not through `InlineConfirm`: its question also says what the rest brings back (spell slots, uses and hit dice), on a line of its own above **Long rest** and **Keep**. It behaves as the shared one does: Keep takes focus, and Escape or Keep cancels.
- **The music tag editor's fields** and **the between-fights HP editor** keep their own heights.
- **Two labels go under 12 px**, both badge-like: the initials in the picker's 28 px portrait in the player console (11 px), and a token's name under its disc on the map, which follows the token's size down to a floor of 10 px.
- **Hotkey combos** are written once in `hotkeys.ts` and again where a hint shows them.
- **Back in Library › Characters** (one character's bar) is a worded `btn`, the `left` icon and **Characters**, not the icon-only `chrome-btn`: the word says where it goes on a Library page that has no header to name it. Its accessible name is "Back to characters".
- **Blackout, go live, the music keys and panic mute** also work in the Library, with no console on screen. The turn keys do not: they act only while the console is showing.

## 13. Colour

Sixteen colours are picked by hand (ADR 0094): ten neutrals (`--bg`, `--bg-rail`, `--bg-panel`, `--bg-hover`, `--bg-active`, `--border`, `--text`, `--text-muted`, `--accent`, `--accent-contrast`) and six hues. Every other colour in the console is worked out from them.

**The families and what each is for:**

| Hue | Means | Named in styles as |
|---|---|---|
| `--red` | Harm and hostility: errors, delete, enemies, bloodied, damage, a fight in progress, high difficulty | `--danger`, `--enemy`, `--damage-*` |
| `--amber` | Warnings, conditions, a number set by hand, moderate difficulty | `--warn`, `--cond-*` |
| `--green` | Health, saved, low difficulty | `--ok`, `--heal-*` |
| `--blue` | Allies, everywhere, and temp HP | `--ally`, `--temp-*` |
| `--rust` | The brand: the logo, and the on-air button and its pips | `--tally`, `--brand-core` |
| accent (bone, slate in light) | Selection, focus, pressed, primary buttons | `--accent` |

Neutral combatants take `--neutral`, which is `--text-muted`: grey, not a hue.

**Pick a hue and a step, never a new colour.** Each of red, amber, green and blue has five steps, and the accent has the four tints:

- `--X-ink`: coloured text on that hue's own tints. It is the hue mixed with `--text`, and reads at 4.5:1 or better on subtle and soft in both themes.
- `--X-edge` (60%): lines, rings and flashes.
- `--X-strong` (35%): a pressed control under the pointer, highlights and search marks.
- `--X-soft` (20%): pressed, focused or selected; banners; a pill such as the fight in progress.
- `--X-subtle` (10%): a marked row or a resting tint.

Solid buttons lift toward white on hover (`--accent-hover`, `--rust-hover`). Text on a solid red, amber, green or blue is `--on-hue`, and text on rust is `--on-rust`. In the light theme solid amber and green are too light for small text, so a label there sits on the soft step with ink instead (the `warn` badge does). Use a meaning name (`--danger`, `--ally`) where one fits, and the hue's step where it is a tint of that meaning. Only `global.css` knows which hue a meaning is.

**Roles and health are different questions.** A combatant's side colours its row, token and chip: `--enemy` red, `--ally` blue, `--neutral` grey. How it is doing uses the health colours: the HP bar and difficulty bands go `--ok`, `--warn`, `--danger`, and bloodied is `--danger`. Never use green for a side or blue for health.

**Rust is the brand's.** It is the logo's core and the on-air state (the TV is live, a break is up, the table is open) and nothing else, so it never reads as an error.

**The map and the TV keep the dark hues.** The TV window and the phone page never take the light theme. On the console's map and the player console's map and TV overlays (`.player`, `.map-surface`, `.pc-map-surface`, `.pc-tv-top`, `.pc-tv-corner`), `global.css` declares the dark theme's hues again and works the steps out there too, so a token's edge is the same colour on every screen.

**Tests hold it.** `apps/desktop/styles.test.ts` fails on a hex, `rgb()`, `hsl()`, `white` or `black` in any stylesheet outside the token declarations in `global.css`. `apps/desktop/src/main/palette.test.ts` fails when a copy that cannot read CSS (the window colours in `src/main/palette.ts`, the splash, the phone page's browser bar colour, the map surfaces' hues, the logo's fallbacks) drifts from its token.
