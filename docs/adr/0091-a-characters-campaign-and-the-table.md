# ADR 0091 — A character's campaign, and which character is at the table

**Status:** accepted, 2026-12-06 (Ian). In force, amended by ADR 0093: every character in the campaign is brought to the table, so several can wait for a card (not one) and each is added without Ask your GM; moving or archiving a character takes it out of the campaign and releases its PC; `joined.json` is at version 3, with synced values in place of `answered`; `sheetAnswer` stays only for a player's Trifold from before ADR 0093.

- **Amends:** ADR 0069 (linking a character), ADR 0072 (New PC from player sheet), ADR 0078 (character setup at the table), ADR 0086 (`builtFor`) and ADR 0090 (the turn bar at 0 HP); `DATA-FORMATS.md` §5.7 and its `joined.json` row; `PLAYER-MODE.md`, "My characters and Sheets" and "A character that leaves the campaign".
- **Prompted by:** a campaign filter for Library › Characters.

## Since then

Checked against the code on 2026-12-10 (ADR 0096):

- Unpairing leaves the character in the campaign → **Unlink** in My characters also takes it out of the campaign, to No campaign, since a character in a campaign is brought to its table (`apps/desktop/src/renderer/features/joined/CharacterLink.tsx`).
- A character from another campaign says so in a sentence ("Ash is in Greyford. Picking Ash moves Ash here.") → the pick list says it in the option: "Ash (in Greyford: moves here)" (`CharacterLink.tsx`, `WaitingCharacters.tsx` in `apps/desktop/src/renderer/features/joined/`).

## Context

Two fields tie a Library character to a campaign, and they overlap:

- **`builtFor`** on the character (ADR 0086): the campaign picked in New character's **For which campaign?** The builder, Level up and the rules check read its Player Character Content. It is set once and never changes.
- **`characterId`** in a joined campaign's `joined.json` (ADR 0069): the one character that is the sheet for the PC this Library holds at that table. Sheet shares (ADR 0078), sheet updates (ADR 0071, with `sheetAnswered`) and the Sheets tab read it.

When both are set and differ, the link wins (`contentForCharacter`). So "which campaign is this character in?" has two answers and a rule to choose between them, and a campaign filter would have to match either.

The link is also too narrow: it allows one character per joined campaign. Players keep more than one (looked into on 2026-12-06):

- **Backup and replacement characters**, kept for when one dies. Campaigns on other character apps are full of them.
- **Open-table (West Marches) campaigns**, where each player keeps a stable of characters, often up to three, and picks one per session.
- **Two at once** in a small group, which the 5e rules on group size allow for a player who wants it.

The table already lets a device hold two PCs (`PlayersStore.claim` sets no limit). The GM's side already takes sheet shares and updates by PC: `sheetShare` and `sheetOffer` carry `creatureId` and are checked against what the device holds. Only the player's side has room for one: one `characterId`, one `offerPc` (the first PC in `mine`), one `sheetAnswered`, and Sheets reads `mine[0]`.

A Library with several characters per campaign also needs a way to set aside the ones no longer played: one that died, and one put away.

**Considered and not taken: NPCs on Library › Characters.** An NPC lives inside its campaign, wraps that campaign's stat block, and is edited with the campaign open. A row for it would open something unlike a character. NPCs stay on their campaign's NPCs tab, which gains its own filters (ADR 0092).

## Decision

Each of the two questions gets one home:

- **Which campaign is this character in?** One field on the character.
- **Which character is at the table?** The claim: in a joined campaign, each PC this Library holds is paired with one character.

### The character's campaign

- **`campaign: { campaignId, name }`** on the character replaces `builtFor`. When it is absent, the character is in no campaign. The name is kept so the campaign can still be named after it is left or deleted.
- **It is set** by For which campaign? in New character (as today), by pairing the character with a PC at a table (below), and by hand.
- **By hand:** **Campaign** sits in the sheet's edit state beside the rules. It lists the campaigns this Library runs and plays in, plus **No campaign**. A change applies from the next build or Level up, and the check runs again, as it does when a campaign's setting changes (ADR 0086). Moving a character that is paired at a table drops that pairing, and the field says so before the change.
- **Many characters can share a campaign.** There is no limit and no main character.
- **Everything that read either field reads this one:** the builder, Level up and the rules check (`contentForCharacter` reads only the character).
- **Leaving a campaign** keeps the field and its name. A campaign this Library no longer has reads as the whole Library, as `builtFor` does today.
- **It is not shared with the GM.** `PlayerSheet` omits it, because the GM's side checks a shared sheet against the GM's own campaign (ADR 0086). A `builtFor` already kept in a PC card's shared sheet is dropped when the card is read.
- **A pre-generated character** made for the GM's own campaign carries that campaign's id. A joined campaign's id is the GM's campaign id, so the character file, exported and imported into a player's Library, lands in the right campaign with nothing to change.

### "No longer available" names the book

An option whose shared text is gone (`PLAYER-MODE.md`, "A character that leaves the campaign") names the book it came from: `SheetRef.from.book`, which is the book's name or the name of the GM's shared source. With no name it says "from shared content". It no longer names a campaign, so a character that moves never names the wrong one, and the sheet's `SheetCampaign` context goes.

### Which character is at the table

- **`joined.json` keeps pairings**, in place of `characterId` and `sheetAnswered`: `sheets: [{ pcId, characterId, answered }]`. `answered` is that PC's last answered sheet update (ADR 0071).
  - Each PC has at most one pairing, and so does each character.
  - At most one pairing has `pcId: null`: the character for the next PC this Library holds that has no pairing. Ask your GM to add <name> (ADR 0072) sends it, and Add PC fills in the new card's id.
- **Pairing a character with a PC sets the character's campaign** to this one. A character from another campaign says so inline in the list ("Ash is in Greyford. Picking Ash moves Ash here."), with no dialog. A character that moves drops its pairing in the campaign it left.
- **Where a pairing is made.** It can be made in two places. Both list this campaign's characters first, then the rest of the Library, then New character and Import from PDF.
  - **My characters**, on each held PC's row: **Link a character**, or "Your sheet: <name>" with **Unlink**, as ADR 0069 has them for the one row today.
  - **The prompt above the map** for a held PC with no sheet (ADR 0078).
- **A pairing outlives the claim.** Switch character or a release by the GM leaves it in place, so claiming the same PC next session brings the same sheet back. Claiming a PC with no pairing asks, as today.
- **Every held PC is served.** The player's Trifold shares the paired sheet and offers its numbers for each PC it holds: `offerPc` becomes one entry per held PC. The Sheets switcher shows each held PC's own sheet. The GM's side changes in one place: `sheetAnswer` names the PC it answers for in an optional `creatureId`. A player's Trifold talking to a table from before this gives an unnamed answer to the one update waiting, and keeps none when several wait.
- **Taking a second PC.** My characters gains **Take another character**, which opens the picker without releasing what is held. The campaign's reclaim mode applies as for any claim.
  - **Bringing a new character?** shows under the picker too, so a player holding a PC can ask the GM to add a second. Characters are never made from inside a campaign: the new one is linked or built in the Library first.
  - **The GM's side changes for this** (amending ADR 0072): a device holding a PC may ask for a new one, and it gets the picker too, without what it holds. Cancel drops only the new-PC ask, never an update waiting for a PC it holds. A table from before this refuses the ask ("You already have a character at this table.") and sends a holding device an empty picker: the player sees why, and the GM can still hand the PC over from their side.
  - The character brought for the new card goes to the PC newly held, never to one held already without a sheet.
  - A roll names the creature it is for: `roll` gains an optional `as`, checked against what the device holds.
  - A Trifold table from before this ignores the field and names the roll for the first PC, so `TABLE_PROTOCOL` stays at 1.
  - The phone page keeps one PC.

### Dead and archived

Two marks, kept apart because they mean different things: a dead character can stay on the list, and a living one can be put away. Both belong to the player. `PlayerSheet` omits them, so the GM is not told, and neither changes anything at the table.

**Dead** (`dead: true`):

- **At 0 HP the turn bar shows the death saves, as today, with Dead beside them**, whatever brought HP to 0: three failed saves, one big hit, or a spell. The player can press it without rolling a save. At a table the HP is the table's (ADR 0090), so 0 HP from the GM's tracker shows it too.
- **Once pressed, it stays.** The turn bar shows **Dead** with **Mark alive** until the player presses Mark alive, whatever the HP does in between. Healing and a 20 on a death save do not clear it; whether the character comes back is the GM's ruling.
- **Nothing locks.** A dead character's sheet still reads, rolls and edits.
- **On Library › Characters** it keeps its row with a **dead** label, as NPC rows have, and sorts after the living. Pick lists put it last, with the label.
- **It keeps its campaign and its pairing**, so a GM who brings it back finds it where it was.
- **By hand:** **Mark dead** and **Mark alive** are also on the character's card. That covers an External character, which has no turn bar, and a death Trifold never saw.

**Archived** (`archived: true`):

- **Archive** and **Unarchive** are on the character's card and in the bar of its page, beside Export and Delete.
- **An archived character is hidden** from Library › Characters and from every pick list until **Show archived** is ticked. The box sits beside the filters and shows while any character is archived.
- **Archiving a character paired at a table** asks inline first ("Ash is your sheet at Greyford. Archiving takes Ash off the table.") and drops the pairing.
- **It is the same word and behaviour** as the campaign Archive (`DESIGN.md` §6.3; then planned as §10 item 10, built 2026-12-10).

**Duplicate** makes a living, unarchived copy. Export and import keep both marks.

### Library › Characters

- **A campaign filter.** It offers All, each campaign a character names (by its kept name, marked when this Library no longer has it) and No campaign. A search by name sits beside it. Both appear once there are more characters than `FILTER_FROM` (8), as the Campaigns page's filter does.
- **The campaign at a glance.** Each card's detail line starts with a campaign pill: the campaign icon and the campaign's name, with an accent border, so it reads before the class line.
  - **While paired at a table,** "At the table as <PC>" follows the pill, after a dot in `--ok`. The card's accent border (`live`), for the character in use in the open joined campaign, stays as it is.
  - **A campaign this Library no longer has** keeps its pill, muted with a dashed border; its `title` says "Not in this Library any more".
  - **No campaign:** no pill, so the cards that have one stand out.
  - **The marks follow the pill:** a **dead** label, and **archived** while Show archived is ticked.
  - **A long name** is cut short with an ellipsis, the whole name in the pill's `title`.
  - **The pill is not a button.** Filtering stays in the campaign filter, the one place for it.

### Files

- **Character, version 3.** The migration renames `builtFor` to `campaign`. The version goes up because an older build would drop `campaign`, `dead` and `archived` when it saves.
- **Joined, version 2.** The migration turns `characterId` into one pairing with `pcId: null`, with `sheetAnswered` as its `answered`. That pairing means what the link meant before: the character for the PC this Library holds or asks for. The first connection fills in the PC, where `offerPc` is found today.
- **The pairing wins.** Whenever the Library's characters are listed, a character paired in a joined campaign whose `campaign` says otherwise is moved to that campaign, as `contentForCharacter` decided before. If two joined campaigns pair the same character, the one opened most recently keeps it and the other's pairing is dropped. This brings version 1 links in line once, and any file restored or copied in later the same way, so the character's campaign and its pairings cannot disagree.

## Consequences

- **"Which campaign?" has one answer.** The filter, the builder and the check agree, and the override rule goes.
- **Several characters per campaign work.** Backups, open-table stables and two characters at once are all supported, and a pairing comes back with its PC.
- **Characters no longer played can be set aside** without deleting them, by marking them dead or archiving them.
- **"Built for A, playing in B" is no longer kept.** Pairing with B moves the character to B, and unpairing leaves it there. Picking A again moves it back.
- **The files and messages change.** Two schema versions go up, each with a migration, and the table protocol gains two optional fields: `sheetAnswer.creatureId` and `roll.as`.
- **A GM on an older Trifold** reads a sheet shared by a player on this version as too new until they update, as after the last character version change. The sheet's content for the GM is the same; only its version moves.

## Order of work

1. **The character's fields:** character version 3 with `campaign`, `dead` and `archived`; the rename and every reader; **Campaign** in the edit state; `PlayerSheet` without the three; the book-first message.
2. **Pairings:** joined version 2 with its migration and the link-wins step; shares, offers and Sheets per held PC; My characters and the prompt above the map per PC; Ask your GM through the pairing with no PC.
3. **Library › Characters:** the campaign filter, the search and the campaign pill; Dead in the turn bar and on the card; Archive on the card and the page; Show archived; the marks in pick lists.
4. **Two at once:** Take another character, and `roll.as`.
