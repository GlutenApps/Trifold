# ADR 0089 — Cast at: one row per spell, its levels inside it

**Status:** accepted, 2026-12-05. Ian's call, after a player found the opened spell offering rolls up to level 9 for a character with level 3 slots. Replaces the upcast menu of ADR 0083. In force, amended by ADR 0090 (the Library sheet rolls too, so Cast at's dice are a click there).

## Context

ADR 0083 put **Cast with a higher slot** beside Cast on every spell row: a menu of slot levels, without the dice each level rolls. An opened spell showed the compendium record's roll buttons, one for every level the record lists (Cure Wounds 2d8 to 18d8), whatever slots the character has, and with a book's `SPELL` placeholder for the caster's modifier left in, which the roller cannot read.

Another sheet lists a spell again under each level it can be cast at. That shows each level's numbers at a glance, but a caster with ten prepared spells that scale sees most of them three to five times, a spell stops being one row (Prepare, the prepared tint, the Known and Prepared filter and a prepared count are all about one spell), and spells that do nothing more when upcast are listed again for no reason.

## Decision

- **A spell is one row.** Its actions are Prepare, Cast and Remove. **Cast** is still one click with the lowest free slot at the spell's level or above (ADR 0083).
- **Cast at**, at the top of an opened spell, has one line for each slot level the sheet has from the spell's level up: the level, that level's dice, how many slots are left, and a Cast that spends one ("Cast Cure Wounds at level 2", named apart from the row's Cast). A spent level's Cast is disabled with the reason; an unprepared spell's all are. A spell with no record opens to its Cast at too, so every spell can be upcast. Amended the same day, after the GM found Alarm offering every slot level: a spell a higher slot does nothing more for has one line, its own level, or the lowest level with a slot left once those are spent (the slot the row's Cast uses), with "A higher slot does nothing more for this spell." A spell does more when its rolls change by slot or its text has a higher-level section or names a higher slot (`spellUpcasts` in `packages/rules`); a spell with no record keeps every line, since nothing says. A cantrip has no Cast at: it has no slot to choose, and its row's Cast is all of it. An opened cantrip shows its record's roll for the character's level instead.
- **A level's dice** are the record's roll for that level; where the record has none for it, the nearest level below (Scorching Ray's 2d6 a ray). `spellRollsFor` in `packages/rules` picks them, and a cantrip's roll for the character's level. A levelled spell's own roll buttons are not shown on the sheet; the Compendium keeps them.
- **The caster's modifier.** A book's `SPELL` (or `%0`, DATA-FORMATS.md §2.14) becomes the sheet's spellcasting ability modifier (`2d8+4`), by `spellRollDice` in `packages/rules`. In the Compendium, where nobody casts, the button says "+ spellcasting modifier" and rolls the dice alone. This was `DESIGN.md` §10's "Spell rolls with the caster's own modifier", added and built in the same pull request.

## Consequences

- An upcast shows what it does before it is spent, and only the levels the character has.
- The row loses its fourth action, and the sheet's spell list stays as long as the spells on it.
- A roll's dice are a click in Cast at where the sheet can roll (ADR 0075); on a sheet that cannot roll yet, they are read only.
