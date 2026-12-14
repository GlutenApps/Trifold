# Character builder (2024): short spec

Status: agreed, 2026-11-23 (Ian's answers are under Decisions). `docs/PLAYER-MODE.md`, Part 3, Way 3 and phase 7 ask for this spec before the builder is built. It writes the same sheet a Trifold character already has (ADR 0068); everything here is about getting a correct sheet with fewer keystrokes.

## Goal

A player makes a 2024-rules character in a few minutes by choosing, not typing: class, origin (background and species), ability scores, equipment and spells, then a review. **Level up** later adds a level the same way. The result is an ordinary Trifold character: every number stays worked out and overridable, and anything the builder cannot describe is entered by hand on the sheet.

## Where the rules come from

Ground rule 3: no game text but the SRD fetched at build time. The repo holds none: the builder reads its game text (class and species features, background traits, equipment lists, spell lists) from the records in the Library: the bundled SRD, and imported books and homebrew. Since ADR 0086 it reads the **content set** of the campaign the character is built for, which that campaign's Player Character Content gives; a character built for no campaign reads the whole Library. Rules arithmetic lives in `packages/rules` as tables, as the CR and XP tables do: spell slots per level by caster type (Open5e's class table has no slot columns for full and half casters, only the caster type), the point-buy costs and the standard array.

What the snapshot holds today, and what it needs:

| Needed | Today | Change |
| --- | --- | --- |
| Class: hit die, saving throws, level features, ASI levels, subclass | In the class records | none |
| Class: skill choices ("Choose 2: …"), weapon and armour training, starting equipment (A/B) | Dropped: Open5e has them in a `CORE_TRAITS_TABLE` feature the normaliser skipped | `proficiency`, `numSkills`, `armor`, `weapons`, `tools`, `extra.equipment` (#108) |
| Class table columns: cantrips, prepared spells, Warlock slots, Rages, Weapon Mastery… | Dropped: `CLASS_TABLE_DATA` features | `extra["table:<column>"]`, one value per level (#108) |
| Class option lists: Metamagic options, Eldritch Invocations | Dropped: `CLASS_FEATURE_OPTION_LIST` features, which have no level | `extra["options:<name>"]`, the list's markdown (ADR 0085) |
| Spell slots for full and half casters | Not in the class table; the caster type is | A rules table by caster type in `packages/rules` |
| Background: three ability scores, feat, two skills, tool, equipment A/B | In the background traits, as text | Parse the traits at build time into typed fields |
| Species: size, speed, traits, choices (such as Draconic Ancestry) | In the species traits | Typed size and speed; traits stay text, with their choices offered as a pick where the text lists them |
| Standard array and point-buy costs | In the rules record "Step 3: Ability Scores" | Rules tables in `packages/rules`, checked against that record in a test |
| Spells by class | Spell records carry `classes` | none |
| Origin feats, fighting style feats | Feat records carry a prerequisite | Read the category from it |

Parsing lives in `packages/importers/src/open5e/` (build time) and the typed reading in `packages/rules/src/character/` (keyed by edition, so the 2014 builder is an addition). Each parser has a fixture with SRD text, per CLAUDE.md. A record the parser cannot read leaves that step to manual entry, with a warning, never an error.

## The flow

The SRD's own five steps, on the Sheets tab or Library › Characters. **New character** keeps its two kinds; a **Trifold character** then starts one of three ways: **Guided builder** (this flow), **Blank sheet** (the sheet filled in by hand, as today) or **Import from PDF** (ADR 0073: the sheet read from a PDF, previewed, then created). Each step can be revisited until Finish; nothing is written before Finish, then the result is a Trifold character.

1. **Class.** The classes with hit die, primary ability and a one-line summary: the SRD's 12, and those of imported books and homebrew (ADR 0085), which name their book. Picks: skills (the class's "Choose n"); weapon mastery, a fighting style and the class's other 1st-level choices come in Features, after Ability scores. A subclass is picked at the level that grants it (Level up), not here.
2. **Origin.** Background (its feat comes with it; a choice inside the feat, such as Magic Initiate's spell list, is offered), then species and its choices, then languages (Common plus two from the SRD list).
3. **Ability scores.** Standard array, point buy (27 points, the SRD costs), or rolled (4d6 drop lowest, rolled with Trifold's dice and shown). Then the background's increase: +2 and +1, or +1 to all three, among its three abilities. Scores and modifiers update as they change.
   - **Features** (ADR 0085), between Ability scores and Equipment, only for a class with a choice at 1st level: a select for each pick, with the picked option's text below it. Divine Order and Primal Order, a Fighting Style feat, weapon masteries, a 2024 Warlock's first Eldritch Invocation, and Expertise among the skills the background and class give. Each pick is kept in `build.picks` at level 1 and written on the sheet.
4. **Equipment.** The class's and the background's option A or B; B's gold is added to coins. Items are linked to their SRD records by name where one matches. Built: body armour and a shield set the sheet's armour (so its AC), and each weapon becomes an attack with the ability it uses (Dexterity for ranged, the better of Strength and Dexterity for finesse) and its damage with that modifier; coins are the sheet's `gp`.
5. **Spells** (casters only). Cantrips and prepared spells up to the class table's counts at 1st level, from the class's list, picked from the compendium with its filters. Spell slots come from the class table. Built: the step shows only for a class with cantrips or prepared spells at 1st level; the lists are the SRD spells whose classes name the class, cantrips and spells up to its highest slot level, with a filter; the sheet gains `slots` (by slot level), filled from the caster type and editable on the sheet.
6. **Review.** The sheet as it will be, numbers worked out: HP is the hit die's maximum plus Con at 1st level. Finish writes it.

## Level up

On any Trifold character whose class one of its books defines (ADR 0085 §4): **Level up** on the sheet (Edit mode). HP: the fixed value (half the die plus one, plus Con) or a roll. New features from the class table are added; the subclass is picked at its level; an ASI level offers +2/+1 or a feat; new cantrips, prepared spells and slots follow the table. A sheet update offer follows as for any change (ADR 0071). Built: **Level up** on the Trifold sheet of a character the builder made (it has `build`), as one panel: hit points fixed or rolled (with Con, at least 1), the new class and subclass features listed, the subclass at its level, at an ASI level +2 to one ability, +1 to two (none above 20) or a feat (origin and general feats other than Ability Score Improvement itself), and new cantrips and prepared spells up to the class table's counts; spell slots follow the class. The build record keeps the hit points, the subclass and each improvement. A higher Constitution modifier adds 1 hit point for every level, the new one included, and a feat whose text raises an ability by 1 ("Increase your Strength or Dexterity score by 1") asks which, up to the cap its text gives (ADR 0085). Each level's die goes in the sheet's hit point log, so max HP is worked out from then on (ADR 0085 item 4c).

**Any character (ADR 0085 §4).** Level up is on every Trifold character, not only the builder's. A character with no `build` gets one the first time, from its sheet: the class and subclass by ref, and the level and max HP the sheet had as `asImported`; nothing asked, and nothing else on the sheet changes. Features the sheet already lists are not added again. The class comes from whichever book defines it, the book named beside it; an imported class's choice features are picked (kept in `build.picks`), and its counters set the limited uses of the features they name. An SRD class's uses (Rage, Second Wind, Channel Divinity and the rest) come from its class table or its rules, set at 1st level by the builder and at each Level up, keeping those already spent. An SRD class's choice features are picked at the levels that grant them: Expertise marks its skills (the 2014 Rogue's may take thieves' tools instead, marked "(expertise)" in the Tools line), Weapon Mastery names its weapons on the feature, and any other pick adds a feature "<Feature>: <Option>" (a Fighting Style feat with its ref). An option already picked is not offered again, unless it is Repeatable. Metamagic and Eldritch Invocations pick from the class's option lists, offering only the options whose prerequisite (a class level, a Pact) the character meets. An SRD subclass's own choices follow the class's (the Champion's Additional Fighting Style, the College of Lore's three skills, the Hunter's options, a sorcerer's dragon or damage type), and its once-a-rest features get their uses too. A 2024 Fighter may replace the Fighting Style at each Fighter level, a 2024 Sorcerer one Metamagic option at each Sorcerer level, and a Warlock one invocation at each Warlock level, and **Change** on the sheet swaps a weapon mastery or a Hunter's option (ADR 0085, "Changing a choice later"). Level up is greyed out, with the reason on hover, for a character with no class, at 20th level, or with no class its books define. **Multiclassing (ADR 0085 item 6):** **Level up in** picks one of the character's classes, or a new class the scores allow (13 in the primary ability of the new class and every current one; one that falls short is listed with what it needs). A sheet with several classes and no log is first asked which class it started in, once. Slots follow the multiclass rules. A feature two classes both give (Channel Divinity for a Cleric and a Paladin, Spellcasting) follows its edition: under 2024 each class has its own row, with its own uses, since the SRD 5.2.1 gives each class "this class's Channel Divinity" and lists no multiclass rule for it; under 2014 the second class's row is added except for a feature with limited uses, which stays one shared row whose uses are the larger of the classes' counts (the SRD 5.1's Channel Divinity rule). Extra Attack and the features that work out Armor Class another way (Unarmored Defense, Draconic Resilience) are never added twice. A row is a class's by its `from` ("Cleric 2"); a row typed by hand or read from a PDF, with no class in `from`, is matched by name as before. A new class adds the proficiencies the multiclassing rules give it (the SRD 5.2.1's "As a Multiclass Character" lines for 2024, kept in `multiclassProficiencies.ts`; the SRD 5.1's Multiclassing Proficiencies table for 2014), with a skill and an instrument picked where the class leaves one to choose; what the sheet's other proficiencies already name is not added twice. A book's own class gives none, with a note to add them by hand. **Update from PDF** keeps `build` in step: what the new sheet agrees with stays, the levels added here that the PDF lacks are named in the preview, and a log for another class or edition is dropped.

## Data model

The sheet stays as it is. A character made by the builder also keeps `build`: the choices made (class and subclass by key, background, species and their choices, the ability method and base scores, the increase, skills, feats, equipment options, spells, and per level the HP gained and the ASI or feat). Level up reads it; editing the sheet by hand never needs it. `build` is additive and optional. Linked records use `SheetRef` (kind, key, name, and from ADR 0086 `from`, where the record was found), so a sheet still reads if a record is gone.

## Legacy options

With a campaign's `allowLegacy` on, the background and species steps also list SRD 5.1 (2014) ones and imported ones. They are applied the way the 2024 rules apply older options: an older background gets the 2024 increase among any three abilities and an origin feat picked from the list; an older species keeps its traits and its listed increases are dropped in favour of the background's. Where the data cannot describe an option, the step says so and leaves it to the sheet. Built: the Origin step's **Include legacy (2014) backgrounds and species** adds the bundled SRD 5.1 ones, badged legacy. A legacy background keeps its skills, equipment and feature, asks for an origin feat, and its increase goes to any abilities (+2/+1, or +1 to three picked); a legacy species keeps its traits, with size and speed read from them and its ability score increases left out. SRD 5.1 subraces (High Elf, Hill Dwarf and the like) are not offered: their records only add to a parent and do not say its speed. Imported options and the campaign's `allowLegacy` default wait for later; ADR 0086 proposes both, as part of a campaign's Player Character Content.

## The 2014 builder

Built (phase 8). Its data and rules: SRD 5.1 classes read their proficiencies, skill choice, equipment lines and caster type from the snapshot (`DATA-FORMATS.md` §4), subraces keep their parent, and `packages/rules/src/character/build2014.ts` reads races with their subraces and ability increases, equipment lines and their items, spells known and prepared (with the bard's, sorcerer's and ranger's spells-known tables, which the snapshot lacks), and the slots that differ from 2024 (half casters from 2nd level, the warlock's slot level). Built too: the flow and Level up. **Guided builder** under New character has **Rules**, 2024 or Legacy (2014); the 2014 builder takes the SRD 5.1's steps:

- **Class:** with its subclass at 1st level for the cleric, sorcerer and warlock.
- **Race:** its subrace, the +1s a race lets the player place, and languages.
- **Background:** the SRD 5.1's, or a 2024 one used the 2014 way, with its skills, tool and kit but no increase or feat.
- **Ability scores:** standard array, point buy or rolled, then the race's increases.
- **Features:** a Fighter's Fighting Style, or a Rogue's Expertise, as in the 2024 builder.
- **Equipment:** line by line, (a) or (b).
- **Spells:** cantrips, and spells known or prepared, or a wizard's spellbook with the first picks prepared.
- **Review.**

The sheet's spellcasting ability is the class's SRD 5.1 one, and the character plays under the 2014 rules. Level up on a 2014 character reads the SRD 5.1's classes, subclasses, spells and feats, and follows the 2014 counts and slots.

## Not in the first version

All built since: spells, feats, species and backgrounds from imported books, through the campaign's content set (ADR 0086); attunement and coins (ADR 0081); the 2014 builder (above); multiclassing (ADR 0085). Encumbrance is `DESIGN.md` §10 item 14.

## Order of work (one PR each)

1. Snapshot: keep core traits and class table columns, parse backgrounds and the ability score tables; fixtures; `pnpm fetch:content` re-run.
2. Rules layer: typed class, background, species and ability-score readers in `packages/rules/src/character/`, keyed by edition.
3. The flow, steps 1 to 3 and Review, writing a sheet.
4. Equipment and spells.
5. Level up.
6. Legacy options.

## Decisions (Ian, 2026-11-23)

1. Names: **New character** offers External character or Trifold character; a Trifold character starts as **Guided builder**, **Blank sheet** or **Import from PDF**.
2. Multiclassing waits for a later version. (Since built: ADR 0085.)
3. Ability scores: standard array, point buy and rolled.
4. Level up HP: fixed by default, or rolled.
