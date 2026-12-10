# ADR 0084 — The character editor is the sheet in an editing state

**Status:** accepted, 2026-11-25. Ian's call, from a mockup made outside the code (the editor hand-off pack), and the character sheet dev list (docs/CHARACTER-SHEET.md, item 33). In force, amended by ADR 0085 (Level up is on any character whose class its books define, not only the builder's; max HP is worked out from the hit point log where there is one, set by hand on top), ADR 0089 (no spell row has an upcast action) and ADR 0091 (**Campaign** beside the rules in the editing state; Archive in the Library bar beside Export and Delete).

## Context

The character editor (Library › Characters, and the Sheets tab's Edit) was one long column. Every section was open at once, and resources sat above who the character is. The controls didn't fit their content: half-width class names, wide boxes for two-digit levels, ability scores and saves as full number inputs, and 18 dropdowns for skills. Worked-out numbers (saves, skills, passives, spell DC) were editable boxes, so they looked like blanks to fill in. It also repeated the sheet: resources were tracked in both places, and since ADR 0082 spells and items are added and changed in the sheet's own tabs. Ian's words: "a super long wall of text with text boxes that don't really fit what's there."

## Decision

**Edit turns the sheet into its editing state.** There is no separate editor page. The layout is the sheet's (ADR 0080): header, four tiles, abilities and skills pinned on the left from 640 px, and SubTabs on the right. Every value is changed where it is read. Library › Characters opens the sheet with Edit, as the Sheets tab does, and Done goes back to reading. A character made from a blank sheet, or just made a Trifold character, opens ready to edit.

- **The edit bar** takes the turn bar's place, first in the sheet and sticky. It holds an "Editing" pill, a status line naming the last saved change, Undo, Update from PDF… and Done. Below it, a "Not set yet" row jumps to anything empty: name, species, background, attacks, equipment, and a spellcasting ability once there are spells or slots. It is the one band that carries the accent, so the mode can't be missed.
- **Undo** keeps a history while editing: up to 50 changes, cleared on Done. Typing in one field is one step. Its tooltip names what it would take back.
- **Who they are.** The header has the name, as a title-sized field, and the rules as a seg. Species, background and classes sit behind a disclosure that shows the sheet's class line when closed. It opens closed for a filled character and open for an empty one. Level up is beside the classes, for characters the guided builder made.
- **In a fight.** Max HP and Speed are typed into their tiles. AC and Initiative are worked out, so their tiles are buttons with a badge saying where the number comes from ("from equipment", "armour setting", "Dex", "set by hand"). Each opens a panel: where it comes from, the armour fallback (ADR 0081), and set by hand.
- **Defences, senses and speeds** are chips with a remove cross, and one Add with a kind picker of 12 kinds.
- **Abilities** are steppers. Save and skill proficiency are the sheet's diamond as a toggle; a skill cycles through none, proficient and expertise. Other proficiencies are chips grouped Armour, Weapons, Tools, Languages and Other. They are still stored as the one `otherProficiencies` string, read and written by `parseProficiencies` and `formatProficiencies` in `packages/rules`.
- **Columns, not piles.** Every row in a list has the same cells in the same places, with numbers in fixed-width columns, so a column can be scanned: skills and passives share columns, and attacks use the sheet's To hit and Damage columns. The sheet follows the same rule.
- **Tabs.** Attacks, spells, features and items are rows as on the sheet, expanding to read the same way, with quiet Change and Remove actions (ADR 0020). Change opens a recessed panel under the row; Remove asks nothing, and Undo covers it. Renaming a linked row drops its link and says so. Slot counts are steppers on each spell level's heading. In the editing state every tab shows, empty or not, and Forms is a tab.
- **Worked-out numbers are values, not boxes.** Each section that has them carries one **Set by hand** toggle in its heading, in words, that turns its numbers into small fields for the rare override, with the worked-out value as the placeholder; clearing a field resets it. There is no override control on each line. A number set by hand is shown in gold, on the sheet and in the editor alike, with the worked-out value in its tooltip; no pencil or other mark.
- **Every Add** is the compact primary button with a plus and words, in its section's heading, and opens an add bar there. While the bar is open the heading's button steps back, so the bar's own Add is the one bone button. Done is the only full-size primary in the bar; the Editing pill is an accent outline, not a solid fill.
- **Autosave stays.** Every change saves as it is made.

**Resources are not in the editor.** Pips and rests are tracked on the sheet only. The editor sets what they count: uses and charges on the feature or item, slots on the spell level, hit dice from the classes. Reading a character in Library › Characters tracks resources on the sheet, as the Sheets tab does. This replaces ADR 0080's line that the Library editor keeps the pips, with slots under Resources.

An External character keeps its own short form in both places: it has no sheet to put into an editing state.

## Consequences

- `SheetEditor` (with `editorSections` and `editorParts`) replaces `TrifoldSheet`, which is gone. `CharacterEditor` is now the Library bar (Back, Export, Delete) above the sheet or the editor.
- **A `Stepper`** (an `icon-toolbar` holding −, a number field, +) joins the control scale in UI guidelines §1; its inner field drops its own border and padding.
- **Set-by-hand fields at the row tier** (22 px) inside skill rows are a new use of the row tier for a field; the guidelines have a line for it.
- **A title field**: the name is a text field at the sheet's 18 px name size, the one field allowed a larger font (UI guidelines §1).
- **The sheet changed with it** (they share their parts and must stay in step): numbers set by hand are gold rather than marked with a pencil; skills and passives use fixed columns; a cantrip has no Prepare (no class prepares cantrips: the 2014 rules say a cantrip is cast "without being prepared in advance", and the 2024 rules count cantrips known apart from spells prepared) and no upcast, its slots left empty; charge and use pips stay on one line in a row. This revises ADR 0082's disabled Prepare on cantrips and ADR 0083's disabled upcast on them.
- Many accent buttons share a page while editing. If that proves too loud, the Add buttons are the first to step back to plain.
