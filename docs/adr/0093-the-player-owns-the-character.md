# ADR 0093 — The player owns the character: changes apply, and the other side is told

**Status:** accepted, 2026-12-07 (Ian). In force, amended by:

- **ADR 0101:** the card also takes the character's picture as its portrait, one way, sent as its own `picture` message.

- **Amends:** ADR 0071 (sheet updates: Accept and Dismiss go), ADR 0072 (New PC from player sheet: no longer a request), ADR 0090 (how HP and conditions follow the table) and ADR 0091 (one character waiting for the next PC; Take another character stays); `DATA-FORMATS.md` (`joined.json`, the PC card, `players.json`); `PLAYER-CONNECTOR.md` (messages); `PLAYER-MODE.md`, "My characters and Sheets" and "Sheet updates".
- **Prompted by:** a player with two characters in a campaign seeing only one in My characters, and a GM's Dismiss being able to undo a player's work.

## Since then

Checked against the code on 2026-12-10 (ADR 0096):

- The GM's notices kept in `players.json` → in their own file, `campaigns/<slug>/sheet-notices.json` at version 1, written only by main; `players.json` keeps its version and simply loses `sheets.autoAccept` (`packages/schema/src/sync.ts`, `apps/desktop/src/main/table/sheetNotices.ts`).
- `CreatureView` gains `numbers` → it gains `card`, the card's values (name, numbers, sheet link, HP and conditions), with `pending`, the values still waiting for the GM's pick (`packages/rules/src/table/types.ts`).
- `sheetAnswer` goes, with a `resolved` message → there is no `resolved` message: the player's Trifold learns the GM's pick when the value leaves `pending` and reads the card. `sheetAnswer` stays, always accepted, for an offer without `base` from a player's Trifold before this, and when a new character's card is handed over (`apps/desktop/src/main/table/sheets.ts`).
- `answered` migrates to `synced`, and synced values replace the changed-away mark → `synced` keeps both sides' values (`{ sheet, card }`); the migration drops `answered` and starts `synced` at null, found again at the next connection, where the sheet's changed-away mark (ADR 0090), still kept, decides whether its HP and conditions or the card's are the starting point (`freshBase` in `packages/rules/src/table/sync.ts`; `packages/schema/migrations/index.ts`).

## Context

**Two characters in a campaign, one shown.** A character's campaign (ADR 0091) can be shared by any number of characters, but only a pairing puts one at the table, and at most one pairing may wait for a new PC. A player who moves two characters into a campaign sees one of them in My characters, and nothing says why.

**A Dismiss loses the player's work.** Today the GM answers each sheet update (ADR 0071):

- **Dismiss leaves the card behind.** The player's numbers stay on their sheet, but the card keeps the old ones, and the same numbers are never offered again. Sheet and card disagree from then on, and nobody is told.
- **Dismiss overwrites the player's HP and conditions.** A changed-away status (ADR 0090) is replaced on the player's sheet by the card's values once the GM answers, accepted or not. One misclick undoes a player's between-sessions changes.

**The only real conflict** is the GM and the player both changing the same value while apart. Everything else has one side that changed and one that did not, and needs no decision.

## Decision

### The player owns the character; the GM runs the table

- **Changes apply.** Neither side can refuse the other's change. Each side is told what the other changed, in a notice it reads when it chooses.
- **Nothing is lost.** Where both sides changed the same value, the GM picks, and the value not picked is kept in both sides' notices, so it can be entered again.
- **Notices are never dialogs.** Each one waits in its place (below) until **Got it**, so a player joining mid-fight interrupts nobody (CLAUDE.md, no modal dialogs during combat).

### Which values

The values a PC card takes from a sheet (ADR 0071): name, class line, level, max HP, AC, initiative, speed, passives, saves, spell save DC and the sheet link; and, as ADR 0090 added, current HP, temporary HP and conditions. Spells, items and the rest of the sheet never reach the card and are the player's alone.

### Last synced values

- **The player's Trifold keeps, for each paired character, the values the sheet and the card last agreed on** (`joined.json`, `synced` on each pairing). They are saved whenever the two agree at the table: on connecting, after each change applied either way, and on leaving.
- **They replace `answered`** (ADR 0071) and the sheet's changed-away mark (ADR 0090): both tried to say "what has changed since the table last saw it", and the synced values say it for both sides.

### On connecting

The player's Trifold compares, value by value, the sheet now, the card now (the table sends a held PC's full card numbers, below) and the synced values:

| Sheet | Card | Result |
|---|---|---|
| as synced | as synced | nothing |
| changed | as synced | the sheet's value goes to the card; the GM is told |
| as synced | changed | the card's value comes to the sheet; the player is told |
| changed | changed, to the same value | nothing; the synced value moves on |
| changed | changed, differently | **a conflict**: the GM picks |

- **The sheet's changes** travel as today's `sheetOffer`, now with the synced values beside them (`base`). The GM's Trifold checks them against the card and writes them, with no Accept. It writes only what the sheet changed, onto the card as it is when the write lands (audit 2026-12-13): HP moves by the sheet's change, conditions are added or taken off one by one, and any other value is written only if the card still shows what the table compared against, so a change the GM made in that moment stands.
- **The card's changes** are written to the sheet by the player's Trifold.
- **A conflict.** The card keeps its value until the GM picks. The GM's notice shows both, "HP: Sam's sheet 38 · the table 30", with **Use 38** and **Keep 30**. The player's notice says "Your GM is choosing between 38 and 30" until then, and what was kept after.
- **At the table**, changes flow as they do now: the sheet follows the card's HP and conditions live (ADR 0090), and a change on the sheet is sent at once.

### The notices

- **The GM's**, in Player devices, with the dot other requests put on the Player devices button, the VTT tab and the strip's VTT section: "Sam's changes to Gimbal, since last session: Level 4 → 5 · Max HP 31 → 38 · HP 18 → 38 · Poisoned removed". Conflicts lead the notice, with their picks.
- **The player's**, at the top of My characters and on the character's sheet: "Your GM changed Gimbal, since last session: AC 17 → 18 · HP 38 → 30 · Cursed added".
- **Kept until Got it.** A notice not yet read when the table closes is still there at the next session; the GM's in `players.json`, the player's in `joined.json`.

### Adding a character

- **A character is in the campaign when its campaign says so** (ADR 0091), set in the Library, in New character, or by **Add a character** in My characters, offline too. My characters lists every one, at the table or not, each with its PC once it has one.
- **Each one without a PC is added at the next connection, or at once when connected.** The player's Trifold sends `sheetOffer` without a `creatureId`, with the character's id as `character`. The GM's Trifold makes the PC card from it, as **New PC from player sheet** did (ADR 0072), and hands it to the device. The GM is told: "Sam brought Pip (Rogue 3)". Mid-session too.
- **Several can wait.** The one-waiting-pairing rule (ADR 0091) goes: a pairing with no PC yet is a character waiting for its card.
- **The card knows its character.** The card keeps the character's id (`character`), and the table sends it with each held PC. The player's Trifold pairs a new card by it, never by order or by name, so two characters added at once, or a card the GM renames, still pair right. It also finds the same card after a release, on another device, or when the GM made the card earlier by hand and set its character.
- **A character the GM already has a card for**, by its `character`, gets that card back rather than a second one.
- **Take another character** (ADR 0091) stays, for claiming a PC the GM made, such as a pre-generated one.

### Removing a character

- **The player removes it** with **Remove from this campaign** in My characters, offline too, or by moving it to another campaign or archiving it. At the next connection, or at once, its PC is released and **leaves the campaign**: it is gone from the party, the picker, the tracker and the map. The GM is told: "Sam took Gimbal out of the campaign".
- **The card is kept**, marked as having left, under **Left the campaign** at the foot of the party, with **Bring back** and Delete. It holds the GM's notes and history, which ground rule 6 keeps; a character added again gets this card back.
- **The GM removes it** with **Remove from campaign** on the card. The device holding it releases it, and the player is told at once or at the next connection: "Your GM took Gimbal out of Greyford. Gimbal is still in your Library." The character's campaign becomes No campaign, so it is not added straight back at the next connection; adding it again is a new add, which tells the GM.

### One device per character

A PC is held by one device at a time, as now (`decideClaim`): a computer and a phone cannot both hold Gimbal.

### Messages and files

- **`sheetOffer`** gains `base` (the synced values) and, without a `creatureId`, `character`. **`CreatureView`** gains, for a held PC, `numbers` (the card's full values) and `character`. A new client message, **`leave {creatureId}`**, removes a character; a new server message, **`removed {character, name}`**, tells a device the GM removed one. `sheetAnswer` goes, with a `resolved` message carrying the GM's picks.
- **An older table** keeps asking its GM to Accept or Dismiss, and to add a new PC; the player's Trifold sends one new character at a time to it. **An older player's Trifold** sends offers without `base`: every value that differs from the card is then a conflict for the GM to pick, so nothing is overwritten unseen.
- **Files.** `joined.json` version 3: `synced` and `notices` on pairings, `answered` dropped. PC card version up: `character` and `left`. `players.json`: the GM's notices; `sheets.autoAccept` goes, since every change now applies. Each with a migration; `answered` migrates to `synced`.

## Consequences

- **A player's work cannot be undone by a click.** The worst a misclick does is pick the other side's value in a conflict, and that value is still in both notices.
- **Both sides see what changed while apart**, every session, in one place each.
- **A GM no longer approves level-ups.** The rules check (ADR 0086) still flags options the campaign does not allow, and the GM can still change the card, which tells the player.
- **Players add and remove characters themselves**, offline, and the GM is always told. A character the player had moved into a campaign before this is added at the first connection after it ships.
- **More is sent and kept:** a held PC's full card numbers, and the synced values per pairing.

## Order of work

1. **Synced values and notices,** both ways, for the values a card takes; conflicts with the GM's picks; Accept, Dismiss and Accept sheet updates automatically go.
2. **Adding:** the card's `character`, several waiting, My characters listing every character in the campaign, **Add a character** offline.
3. **Removing:** `leave` and Left the campaign on the GM's side; Remove from campaign on the card and `removed` on the player's.
