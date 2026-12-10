# ADR 0090 — Playing a character from the Library

**Status:** accepted, 2026-12-05. Ian's call, from a beta tester whose GM does not use Trifold and who wants to build and run their character in it. Replaces ADR 0075's line about the Library; widens ADR 0074's rests away from a table. Partly superseded: joining or rejoining a campaign (changed-away values offered with Accept and Dismiss, the answer kept by the numbers, the sheet taking the card's values once the GM answers) by ADR 0093 (changes apply both ways, each side told in a notice, the GM picking only a value both changed); the rest is in force, amended by ADR 0091 (Dead beside the death saves at 0 HP; a character is in one campaign, paired at one table).

## Context

A Trifold character's sheet works out its numbers and tracks its resources (slots, uses, hit dice, concentration; ADR 0074, ADR 0083) wherever it is opened. Everything that happens to the character in play belongs to the table. Current HP, temporary HP and conditions live on the GM's PC card (ADR 0012, ADR 0049), and the sheet shows them only while its player is connected to a GM's Trifold (ADR 0069). Rolling works the same way: ADR 0075 says "the Library's sheet editor does not roll; it has no table or roll log to send to."

So a player whose GM does not use Trifold can build a character here but cannot play it. Nothing rolls, and nothing holds the character's hit points, conditions or death saves. Library › Characters is where that player already is, and it is the only place that character can be opened without a campaign.

## Decision

**The Library sheet is a play sheet.** Opening a Trifold character in Library › Characters gives the same turn bar as at a table: HP, conditions, Roll with, the last roll, and concentration. It works with no campaign and no network. An External character (ADR 0068) has no sheet and does not change.

**Rolling.**
- Everything that rolls at the table rolls here: saves, skills, initiative, attacks and damage, spell attack, Cast at's dice (ADR 0089), the concentration save and death saves. Roll with (Normal, Advantage, Disadvantage) works as at the table.
- A roll from the Library sheet is always made on the player's computer and never sent to a table, even while a joined campaign is connected. The Library is the player's own; a roll meant for the table is made from the campaign's Sheets tab.
- **Recent rolls.** Beside the last roll, **Recent rolls** opens this character's last ten rolls, newest first, as the roll log shows them: the total, what the roll was for, the dice and the time. Like the roll log, the list is kept in memory and is gone when Trifold restarts.

**What happens to the character in play** is saved on the sheet, in the character file, as `sheet.status`:
- current HP and temporary HP (max HP is the sheet's own, worked out or typed);
- conditions, in the table's shape: a name, and a level for exhaustion;
- death saves, while at 0 HP;
- whether they were **changed away** from a Trifold table (see below).

No status means full HP and no conditions, so a character made before this needs nothing. The file's schema version stays 1, because the field is optional and older files read as they are.

**The bar.**
- **HP** opens the same damage, heal, temporary HP and set editor a PC card uses (`HpChip`, `HpEditor`). Damage takes temporary HP first and stops at 0. Each change is said in the readout, with Undo.
- **Conditions** use the same picker as the table (`HeldConditions`).
- **At 0 HP**, the bar shows three successes and three failures, set by hand or by **Roll death save**. A roll of 10 or higher is a success and below 10 a failure; a 1 counts as two failures, and a 20 brings the character back to 1 HP. Three successes say Stable and three failures say Dead; nothing is removed. Any healing clears them.
- **Concentration.** Damage while concentrating puts the Constitution save's DC beside Con save until it is rolled: 10, or half the damage if that is higher, and at most 30 under the 2024 rules. Dropping to 0 HP ends concentration.
- **Rests** (ADR 0074) now cover HP away from a table. A hit die's healing adds to current HP. A long rest restores HP, clears temporary HP and death saves, and takes one level of exhaustion off.

**Joining or rejoining a campaign.** While the character is at a table, the table stays the one place its HP and conditions are kept, and the GM decides what reaches the card:
- **Changed away.** Any change made on the Library sheet marks the status as changed away from a table.
- **Offered, not written.** While the status is changed away, the sheet offer (ADR 0071) carries current HP, temporary HP and conditions with the numbers. The GM's Player devices list shows them as "HP 31/31 → 18/31" and "Conditions none → Poisoned". **Accept** writes them to the PC card (current HP held under the card's max; a condition the card already has keeps its own entry), and to its combatant if it is in a fight. **Dismiss** keeps the card's values. Accept sheet updates automatically (ADR 0071) covers this too, and so does a request for a new PC (ADR 0072). Death saves are not offered, because a PC card holds none outside a fight.
- **The answer is kept by the numbers.** `sheetAnswered` in `joined.json` keeps the offer without its status, so answers given before this still match. A status is offered again only while it is still changed away.
- **Following the table.** While connected and holding the PC, the player's Trifold copies the table's HP, temporary HP and conditions into `sheet.status` as they change, and the status is no longer changed away. While a changed-away status waits for the GM, it is not overwritten. Once the GM answers, accepted or dismissed, the sheet takes the card's values and follows from there. So a session played at a Trifold table is what the Library sheet shows afterwards, and old values are never offered over newer ones.
- **At the table, the table's.** While the character is held at a connected table, the Library sheet shows HP and conditions read only, with where they are kept, and they are changed only from the campaign.
- A character linked in two joined campaigns offers changed-away values to whichever table it reaches first. Once that table has answered, the status follows it.

## Consequences

- A player can build, level and play a character in Trifold at any table, and bring it to a Trifold table later without the GM retyping anything.
- The GM still sees every change before it reaches the card, as with level-ups.
- ADR 0074's "HP and death saves stay the table's" holds while the character is at a table; away from one, the sheet keeps them.
- No smoke test drives the two-app join with a changed-away status. Unit and integration tests cover the offer, its answer key, the card written on Accept and following the table.
