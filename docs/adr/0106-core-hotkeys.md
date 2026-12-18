# ADR 0106 · A core set of hotkeys, matched by where the key sits

**Status:** accepted, 2026-12-17 (Ian chose the keys on 2026-12-17). In force. Built: DESIGN §10 item 78.

- **Amends:** `DESIGN.md` §9 "Keyboard-first" and the UI convention in `CLAUDE.md`, both of which said every table-time action has a hotkey. It also amends the ADRs that gave a dropped key to their feature: ADR 0003 (layouts), ADR 0008 (the TV tab), ADR 0019 (counters), ADR 0021 (timers), ADR 0030 (clear the scene), ADR 0046 (the scene keys), ADR 0050 (area shapes) and ADR 0103 (messages).

## Context

Trifold had about 47 fixed combos, plus `Ctrl+1` to `Ctrl+9` for layouts. Few people learn more than a dozen keys, and a long list hides the ones that matter at the table. The combos also went by the character a key typed (`KeyboardEvent.key`), so on a French or German keyboard some of them sat on odd keys or could not be pressed at all. `Ctrl+/` is one example: the slash needs Shift on those layouts.

## Decision

- **The core 15**, the keys for table time:

  | Key | Action |
  | --- | --- |
  | `N`, `P` | Next and previous turn |
  | `Ctrl+Enter` | Apply the damage in the pop-up |
  | `Ctrl+Shift+B` | Blackout the TV |
  | `Ctrl+Shift+Z` | Undo the last scene change on the TV |
  | `Ctrl+Shift+P` | Go live, or end it |
  | `F`, `R` | Fog tools, and the ruler, on the map |
  | `Ctrl+Z` | Undo the last fog change |
  | `Ctrl+D` | Dice |
  | `Ctrl+F` | Search |
  | `Ctrl+Alt+P` | Play or pause music |
  | `Ctrl+Alt+M` | Panic mute |
  | `Escape` | Close a pop-up or flyout |
  | `Ctrl+/` | The hotkey sheet |

- **The usual keys**, outside that count because every app has them and nobody has to learn them:
  - `Ctrl+S` saves a quick note.
  - `Ctrl+N` starts a quick note.
  - `Ctrl+,` opens Settings.
  - `Ctrl+=`, `Ctrl+Shift+=`, `Ctrl+-` and `Ctrl+0` zoom a web tab.
  - The arrow, Page and Home/End keys step a focused counter.
- **Dropped.** Each dropped key's action keeps its button, and its tooltip no longer names a key:
  - section jumps (`Ctrl+J`, `Ctrl+K`, `Ctrl+G`, `Ctrl+T`);
  - tools (`Ctrl+M`, `Ctrl+Alt+T`, `Ctrl+Alt+C`, `Ctrl+Alt+E`);
  - combat and maximize (`A` adds to the fight; `Ctrl+Shift+M` maximizes);
  - music (`Ctrl+Alt+Left`, `Ctrl+Alt+Right` and `Ctrl+Alt+L`: next, previous and loop);
  - scenes (`Alt+arrows`, `Ctrl+Alt+Up`, `Ctrl+Alt+Down` and `Ctrl+Shift+X`);
  - area shapes (`S`);
  - layouts (`Ctrl+1` to `Ctrl+9`).
- **By position.** A combo is matched by where its key sits (`KeyboardEvent.code`), named as on a US keyboard: `KeyZ` is `Z`, `Slash` is `/`. A key that has no place in that table goes by what it is: Enter, Escape, the arrows, an event without a code. Keys echoed from a web tab carry their code too.
- **Shown as the keyboard labels it.** `hk()` shows the label printed on that key of the keyboard in use, read from Chromium's keyboard layout map before the first render and again when the window regains focus. On AZERTY, fog undo shows as `Ctrl+W`. Where the map cannot be read, the US names show.
- **No more without asking.** A new table-time action gets a button. A new key is the owner's decision.

## Consequences

- The hotkey sheet is short enough to read at a glance.
- Players with other layouts press the same physical keys as everyone else and see them named as their own keycaps.
- Text fields keep their own undo, redo and typing; only the hotkeys go by position.
- A GM who used a dropped key now clicks its button.
