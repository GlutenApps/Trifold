# ADR 0085 — Character rules from any book: class definitions, the build log and the rules check

**Status:** accepted, 2026-12-03 (Ian). Amends `docs/BUILDER.md` ("Not in the first version": imported classes and multiclassing) and ADR 0073 (an imported sheet has no `build`, so no Level up, and Update from PDF drops `build`). Which books a character may use is ADR 0086. In force, amended by ADR 0086 (in a campaign the GM answers the check's findings, and the answers are kept on the PC card). Built, items 1 to 6 of the order of work at the end, as Built so far describes, which differs from the plan in places. Multiclassing's rest (a new class's proficiencies, a casting ability per class, Pact Magic as its own pool) was built on 2026-12-10. An SRD subclass's own choices and limited uses, and the 2014 Rogue's thieves' tools Expertise, were built on 2026-12-11 ("The SRD subclasses' choices and uses" below), and changing a choice later and the Metamagic and Eldritch Invocation options on 2026-12-12 ("Changing a choice later" and "Metamagic and Eldritch Invocations" below). Three bugs found on 2026-12-09 are fixed: the check takes the starting class from the build log, not the first class row; the builders, the PDF import and the editor set `pactSlots` as Level up does; Level up sets the casting ability on a first casting class.

## Since then

Checked against the code on 2026-12-10 (ADR 0096):

- Level up's arithmetic fixes "are on their own branch" → merged: a Constitution increase counts for every level, and a feat's own +1 is asked for and applied (`featAbilityChoice` in `packages/rules/src/character/levelUpPlan.ts`).

## Context

A review of the character system (Ian, 2026-12-03) found:

- **The builder and Level up read only the bundled SRD.** `builder/options.ts` asks the compendium for `srd-2024` or `srd-2014` alone. A book the DM imports never reaches them.
- **Imported classes would not read correctly as they are.** Imported XML classes arrive with a hit die, skill choices, features by level, slots by level and counters (`DATA-FORMATS.md` §2.12). `readClass` reads the SRD snapshot's own fields instead (`casterType`, `table:<column>`, separate subclass records). Widening the source filter alone would give an imported caster no slots, and, if a file folds its subclasses into the class as optional features, Level up would add every subclass's features.
- **Level up reaches few characters.** It needs `character.build`, so a character imported from a PDF or made by hand never levels.
- **Level up adds choices as text only.** Fighting Style, Weapon Mastery, Expertise, Invocations, Metamagic and a wizard's new spellbook spells are pasted as text, and nothing is picked or applied.
- **Limited uses are never set.** No use counts for Rage, Second Wind or Channel Divinity, though the class table columns are in the snapshot.
- **Two arithmetic bugs.**
  - A Constitution increase is not applied to earlier levels' hit points.
  - A 2024 general feat taken at an ASI level loses its +1 to an ability.
- **An imported sheet is checked only against its own arithmetic.** The overrides, shown as set by hand, are the only check. Nothing compares the sheet with its class:
  - hit points above what the class can give;
  - saves the class does not grant;
  - slots wrong for the level;
  - missing features.
- **A class with no record is treated like a known one.** Take a made-up class, the Tinkerer: it gets the generic numbers and nothing else, exactly as a Fighter does.

## Decision

### 1. Level up's arithmetic, fixed first

Its own PR, with no schema change.

- **Constitution.** Raising it, by an ASI or a feat, raises max HP by the modifier's change times the character level.
- **A feat's increase.** A feat taken at an ASI level applies its +1. The player picks the ability among those the feat's text names ("Increase your Strength or Dexterity score by 1"). A feat that names none gives none.

### 2. Class definitions from any source

**The definition.** One `ClassDefinition` type in `packages/rules/src/character/` holds:
- the hit die and saving throws;
- the skill choice, and armour, weapon and tool training;
- starting equipment;
- features by level, each marked plain or a choice (`choose n from …`);
- slots by level;
- cantrips, and prepared or known spells, by level;
- limited uses by level, read from counters or table columns;
- ASI levels;
- the subclass level, and subclasses with their features by level.

Species, backgrounds and feats get one typed option each in the same way.

**One adapter per source reads into it:**

- **The SRD snapshot** (2024 and 2014): today's `readClass`, `readSubclass` and their kin, plus limited uses from the class table columns (`table:Rages` and the like).
- **Imported XML:**
  - slots from each level's `<slots>`, whose first number is cantrips;
  - limited uses from `<counter>`;
  - features from `<feature>`;
  - subclasses grouped from the optional features. **(verify)** Before writing the grouping, confirm with a real file how a file names subclass features. Tolerate both plausible shapes: a name prefix ("Champion: Improved Critical") and a `<subclass>` element.
- **Homebrew** class records: read as XML-shaped records are.

**Rules for every adapter:**
- Slots by level from the record win over the caster-type table.
- A record no adapter can read leaves that step to the sheet with a warning, as now. It never throws.

**Content sets.** The builder, Level up and the rules check take a **content set** (ADR 0086): a list of sources and books. They read every definition in it, not only the SRD.

### 3. The build log

`build` becomes a log with one entry per level. An entry holds:
- the level;
- the class, by ref;
- the hit points gained;
- the picks: the subclass, an ASI or a feat (with the feat's ability), the spells, and each choice feature's picks (Expertise skills, a fighting style, weapon masteries, invocations).

Every ref keeps where it came from (`SheetRef.from`, ADR 0086). The sheet stays the result, with its overrides on top.

**What the log makes possible:**
- **Choice features become picks.** The builder and Level up offer the definition's `choose n from …`. The pick changes the sheet where it can: Expertise marks its skills, and a fighting style adds its feat. A choice the definition cannot describe stays as text for the sheet, as now.
- **Limited uses** come from the definition, at the builder and at every Level up.
- **Hit points are worked out from the log**: the first level's maximum, plus each level's gain, plus Constitution times the level. A Constitution change follows on its own, and a max HP set by hand stays an override.
- **Multiclassing**, built last. Each entry names its class, so Level up can add a level in another one, with:
  - the edition's multiclass prerequisites checked;
  - spell slots from the multiclass table;
  - the proficiencies the multiclass rules give.

**Older files.** An older `build` reads as a log: one entry per level, with the hit points it kept and the improvements at their levels. `build` only gains fields, so there is no schema version bump.

### 4. Level up for every character

Decided with the DM, 2026-12-03, in place of an offer to set up Level up.

**No question at import, and no setup step.** Every Trifold character can be managed in Trifold, whether the builder made it, it came from a PDF, or it was made by hand.
- **Considered and dropped:** asking at import whether the character will be managed in Trifold or elsewhere. Nothing in the data or the rules depends on the answer. The risk it was meant to address, a Trifold copy and an outside copy drifting apart, is handled by Update from PDF (below), which a question at import would not have prevented.

**Level up is there for any character** whose classes have definitions in its content set. The first time it is used on a character with no `build`, it builds the log from the sheet without asking anything, and saves it with the new level:
- the class levels from its classes;
- the hit points so far as one entry marked "as imported";
- the subclass, by name;
- the features matched by name to the definition's, so none are added twice.

Nothing else on the sheet changes. Findings from the rules check do not block Level up: a finding stays until it is fixed or approved.

**A class with no definition.** Level up is shown greyed out, with the reason on hover: "Level up needs the Tinkerer class, which isn't in this character's books. Add the level by hand."

**The starting class.** The multiclass rules give a class's saves and full proficiencies only to the class a character started in, and a sheet with several classes does not say which that was. Level up asks once, the first time it needs to know: "Which class did this character start in?" The answer is kept in the log. A character with one class is never asked.

**Update from PDF keeps the log in step** (amends ADR 0073, where it drops `build`):
- **The log is rebuilt from the new sheet.** Entries the new sheet still agrees with (the same class, at or below its new level) are kept with their picks and the starting class. The rest are rebuilt as above.
- **The preview names what Trifold would lose.** Levels added in Trifold that the PDF does not have are listed above Replace sheet: "Replaces 2 levels added in Trifold: Fighter 4 and 5."
- **No merge.** Trifold does not combine two sheets. After the preview, the PDF's sheet wins, and the player's notes are kept as before.
- **Kept findings** whose ids still apply stay kept.

### 5. The rules check

**The function.** `checkCharacter(character, definitions)` in `packages/rules` is pure: it takes a character and the definitions of its content set, and returns findings. Each finding has a kind, what it is about, what the rules give and what the sheet has. It never changes the sheet or blocks anything.

**What it finds:**
- max HP above the most the classes, levels and Constitution can give (every hit die at its maximum), or below the least;
- saves the first class does not grant;
- slots other than the classes and levels give;
- more ASIs or feats than the levels grant;
- a subclass taken before its level;
- features the level should have that are missing, and class features from a later level;
- options from outside the character's content set (ADR 0086).

**A class, species or background with no definition** gives one finding: "Tinkerer isn't in this character's books: class checks skipped." The generic numbers (proficiency by level, saves, skills, spell save DC) still work.

**Where it runs:**
- on the sheet: a quiet count beside Edit, with the list in a panel;
- on the PDF preview, before Create character;
- after Level up;
- on the GM's side, on a shared sheet (ADR 0078), on the PC card.

**Approving a finding.** A finding can be approved: a DM ruling, a magic item, an option from another book. Either way it stops counting.
- **In a campaign,** the GM approves it, or it is approved automatically (ADR 0086). The approval is kept in the campaign.
- **For a character built for no campaign,** the player keeps it as it is, and that is kept on the character.

**Two labels, kept apart:**
- **Set by hand**, in gold, as today: a number the sheet's own arithmetic does not give.
- **Outside of class rules**, in red, with "GM must approve" on hover in a campaign: something on the sheet the class rules do not give (ADR 0086, What the GM approves).

## Consequences

- **Adding a book adds its options.** Its classes, subclasses, species, backgrounds, feats and spells reach the builder, Level up and the check, for every character whose content set includes it.
- **Imported and hand-made characters can level up** once their class has a definition, with no setup and no question at import.
- **The check follows the character's edition.** A 2014 character is checked against 2014 definitions.
- **Some tables stay in code.** Point buy, the standard array, the proficiency bonus by level and the multiclass slot table are rules tables per edition, and a book cannot change them. A table that plays them differently sets those numbers by hand.
- **The XML subclass grouping waits on a real file** (marked verify).

## Built so far

- **The rules check against the SRD** (item 2). `checkSheet` in `packages/rules/src/character/check.ts` checks against the bundled SRD's classes and subclasses for the character's edition (`classCheck.ts`).
  - **Where it runs:** wherever a sheet is read, in Library › Characters, the Sheets tab, the GM's read-only copy, the builder's review and the PDF preview.
  - **How it shows:** findings are red (`--danger`) on max HP, saves and spell slots. The warning beside Edit counts them and opens the list.
  - **Keeping a finding:** **Keep as is** writes its id to `sheet.kept`, and **Check again** takes it out. Until ADR 0086's approvals, the player keeps findings on a character in a campaign too.
  - **Features not looked for:** those a sheet names by the option chosen (Fighting Style, Weapon Mastery, Expertise, Metamagic, Eldritch Invocations, Mystic Arcanum, Pact Boon, Magical Secrets, Epic Boon), and headings (Spellcasting, Pact Magic, Ability Score Improvement, "<Class> Subclass"). Names match with small misspellings allowed, because the SRD text has some ("Studdied Attacks").
  - **The number of ASIs or feats** is checked against the build log since item 4c (below). Slots for several classes follow the multiclass rules since item 6.
- **Level up for every character, decided** (item 5, 2026-12-03): no question at import and no setup step; Level up builds the log from the sheet on first use; a multiclass character is asked its starting class once; Update from PDF rebuilds the log and names the Trifold levels it would replace.
- **Level up for every character, built** (item 5, for one class), before item 4: the log is today's `build` with three optional additions rather than one entry per level. `background`, `species`, `abilityMethod` and `baseScores` became optional, and `asImported` (the level and max HP a log built from a sheet starts at) and `picks` were added: no schema bump.
  - `logFromSheet`, `rebuildLog`, `levelsReplaced` and `levelUpBlocked` in `packages/rules/src/character/levelUp.ts`. Level up never adds a feature the sheet already lists, by key; since 2026-12-05 the one exception is a name the same class or subclass gives again at a later level with other text (Indomitable, Extra Attack), which gets its own row when the sheet has no more rows of that name than the class gave before (`featureIsNew`).
  - Update from PDF keeps findings kept as they are, and rebuilds the log: kept up to the new sheet's level; begun again at the new sheet's level when the PDF has levels gained elsewhere or is below where the log starts; dropped for another class or another edition, so Level up builds a new one on first use. A log with several classes keeps its starting class and starts again at the new sheet (item 6).
  - A character with several classes was greyed out until multiclassing (item 6).
- **Found while building it.** Open5e's `saving_throws` field gives the 2024 Fighter and Monk the wrong saves; the snapshot now takes them from each class's Core Traits table. A Fighter or Monk the builder made before that has the wrong saves, and the check shows them in red.
- **Level up's arithmetic fixes** (item 1) are on their own branch: a Constitution increase counts for every level, and a feat's own +1 is asked for and applied.
- **Classes from imported books and homebrew** (item 3, its first half). The check reads every class the compendium shows for the character's edition. Where a key has several records, it takes the one the compendium lists (homebrew, then starred, then imported, then the SRD, and the DM's pick among duplicates). A record it cannot read falls back to the SRD's.
  - **The adapter** is `readImportedClass` in `packages/rules/src/character/importedClass.ts`, and `readClassDefinitions` picks it for any record written the XML way (a level in several blocks, a `Level N:` prefix, or an optional feature). Homebrew copied from an imported class reads the same way; homebrew copied from the SRD reads as the SRD does.
  - **The subclass shape, verified** on a real file of 25 classes (it stays git-ignored in `fixtures/local/`): neither shape this ADR guessed. A subclass is declared by an optional feature `<Class> Subclass: <Name>`, and its features end in its name in brackets, which can nest (`Level 3: Improved Critical (Champion (Legacy))`). A feature with no bracket goes with its block's subclass. DATA-FORMATS.md §2.12 has the details.
  - **The definition** is still `ClassOption` and `SubclassOption`, not a new `ClassDefinition` type. Each gains an optional slot table (`slots`), which wins over the caster type's, so a casting subclass from an imported book has its slots checked.
  - **The rest of item 3, built:** the builder and Level up read the same classes and subclasses as the check (`classDefinitions.ts` in the renderer), and name a class's or subclass's book when it is not the bundled SRD. An imported class's counters give its limited uses, set at Level up on the feature of the same name; its `Spells Prepared` or `Spells Known` counter gives its prepared spells; its choice options (`Level N: <Feature>: <Option>`) are picked at Level up and kept in `build.picks`; its core traits text gives its starting equipment and primary ability. A subclass's book is its declaration's `Source:` line.
  - **Content sets, built with ADR 0086** (item 3 done). The builder, Level up and the check read the content set of the campaign a character follows: its species, backgrounds, feats, spells and items as well as its classes, from the SRD, books and homebrew the campaign's Player Character Content gives. A book's background is read from its traits' names ("Ability Scores: …", "Feat: …"), a species' sizes from its Size trait or its size code, and a spell's class list by its plain class entries (`spellOnClassList`).

- **The SRD classes' limited uses** (item 4, its first part). `srdUses` in `packages/rules/src/character/srdUses.ts` gives each SRD class's counted features by key and edition. It is set by the builder at 1st level and by Level up at every level, on the feature of the same name, keeping the uses already spent. An imported book's class of the same key counts only its own counters; homebrew copied from the SRD counts as the SRD does.
  - **Where the counts come from:** the class table column where the 2024 snapshot has one (Rages, Second Wind, Channel Divinity, Focus Points, Sorcery Points, Favored Enemy). Otherwise they come from the rules text: Wild Shape, Action Surge, Indomitable, Divine Intervention, Stroke of Luck and the 2014 classes' counts by level; Bardic Inspiration and Divine Sense from Charisma.
  - **One rest each:** a feature that brings back one use on a short rest and all on a long rest is counted as a long rest one, and the player taps the one back by hand. Bardic Inspiration turns to a short rest at 5th level.
  - **Not counted:** pools that are not uses (Lay on Hands' hit points), and features whose uses come with a choice made later (Eldritch Invocations). An SRD subclass's own uses are counted since 2026-12-11 (below).

- **The SRD classes' choice features** (item 4, its second part). `srdChoices` in `packages/rules/src/character/srdChoices.ts` names each SRD class's choices by key and edition, with the picks each level adds; `applyPicks` writes them. The builders' **Features** step asks for the 1st-level ones, and Level up for the rest, through one picker (`ClassChoices.tsx`).
  - **Where the options come from:** the feature's own text, where it lists them under headings or in bold (Divine Order, Primal Order, the 2014 Fighting Style, the 2014 Metamagic and Pact Boon); a class's option list (the 2024 Metamagic options and both editions' Eldritch Invocations, "Metamagic and Eldritch Invocations" below); the content set's Fighting Style feats (2024, with a Paladin's or Ranger's own option); the skills the character is proficient in without Expertise; the content set's weapons, as the class may master them (a Barbarian's melee weapons, a Rogue's Simple and Finesse or Light ones), counted from the Weapon Mastery column where the table has one.
  - **What a pick does:** Expertise marks the skill; Weapon Mastery names the weapons at the top of the feature's text; any other adds a feature "<Feature>: <Option>" with the option's text, and a Fighting Style feat's ref. Each pick is kept in `build.picks`, and an option picked once is not offered again.
  - **Not asked for** at first, and built since: the 2024 Metamagic and Eldritch Invocations, whose options the snapshot did not hold ("Metamagic and Eldritch Invocations" below), and changing a choice later ("Changing a choice later" below). An imported book's class offers only its own choices.

- **The SRD subclasses' choices and uses** (built 2026-12-11). `srdSubclassChoices` and `srdSubclassUses`, beside the classes' own, give each SRD subclass's by key and edition; `readSubclass` attaches them, and Level up asks for the class's choices and then the subclass's through the same picker. The 2014 builder asks for those of a subclass taken at 1st level.
  - **Choices:** the Champion's Additional Fighting Style (2024 at 7th level from the Fighting Style feats; 2014 at 10th from the class's Fighting Style text), never the style already taken; the College of Lore's Bonus Proficiencies, three skills the character lacks, which a pick makes proficient (`of: 'skill'`); the Hunter's options, from the feature's text (SRD 5.1 writes them in bold italic, which `textOptions` now reads); the 2024 Draconic Sorcery's Elemental Affinity damage type; the 2014 Draconic Bloodline's dragon; the 2014 Circle of the Land's land.
  - **Uses:** a feature used once before a rest (Dragon Wings, Dragon Companion, Hurl Through Hell, Holy Nimbus, Intimidating Presence, the 2014 Natural Recovery and Wholeness of Body), or by an ability (the 2024 Dark One's Own Luck by Charisma and Wholeness of Body by Wisdom). As with a class's, pips go only on a feature the sheet has.
  - **The 2014 Rogue's Expertise** offers thieves' tools beside the skills while the sheet's other proficiencies name them without Expertise; a pick adds "(expertise)" after them in the Tools line, adding the line if it is missing.
  - **Not asked for, or not counted:** choices made again at every rest (Fiendish Resilience, the 2024 Circle of the Land's land); spells picked from a list (Magical Discoveries, Evocation Savant, the 2014 Bonus Cantrip); uses spent from a class's pool (Preserve Life spends Channel Divinity); Overchannel, whose cost is damage; and the 2024 Natural Recovery, two once-a-day benefits in one feature. A book's subclass gives only its own counters.

- **Changing a choice later** (built 2026-12-12). The 2024 rules let some picks change: a Fighter's Fighting Style feat whenever the Fighter gains a level, Weapon Mastery after a Long Rest (a Barbarian or Fighter changes one weapon, a Paladin, Ranger or Rogue may change all), and the Hunter's Hunter's Prey and Defensive Tactics after a Short or Long Rest. A Sorcerer's Metamagic option and a Warlock's invocation change on a new level in the class too, the 2014 invocations as well (below). The rules mark them (`swap` on a choice rule; `srdSwaps` and `srdSubclassSwaps` list them, with every option, on `ClassOption.swaps` and `SubclassOption.swaps`). A Paladin's or Ranger's Fighting Style, and every other 2014 pick, do not change.
  - **What is held** is read from the sheet, not the log (`heldOptions`): the weapons Weapon Mastery names, or the options of the "<Feature>: <Option>" rows. So a character with no log can change a pick too.
  - **One change swaps one pick for another** (`applySwap`): a weapon renamed in Weapon Mastery's list, or a row given the new option's name, text and feat ref. The log's pick of the old option names the new one, keeping its level, so Level up's "taken" stays right. A class that may change all its weapons changes them one at a time.
  - **Where:** at Level up, **Replace Fighting Style** under the level's choices, starting on "Keep <style>" (not on a first level in the class, which picks one), and offering no style the character holds as another feature (an Additional Fighting Style). On the sheet, **Change** (a row action on the feature's row in Features, on a sheet that can be changed) opens a picker under the row: the weapon to replace and the one to take, or the new option; its hover says when the rules allow it. The sheet does not track rests, so it does not hold the player to them.

- **Metamagic and Eldritch Invocations** (built 2026-12-12). Open5e keeps a class's option list as a feature with no level (`CLASS_FEATURE_OPTION_LIST`): the 2024 "Metamagic Options" and "Eldritch Invocation Options", and the 2014 "Eldritch Invocation List". The snapshot dropped them; the normaliser now keeps each whole in the class record's `extra["options:<Name>"]`, its options under `### Name` headings, and puts back the 2014 list's Armor of Shadows heading, which the source runs into Agonizing Blast (`DATA-FORMATS.md` §4). The compendium shows each list after the class's levels.
  - **The choices:** the 2024 Metamagic, two options at Sorcerer level 2, 10 and 17 (the source marks only 2 and 10; the text says 17 too); the 2024 Eldritch Invocations, as many as the Eldritch Invocations column rises; the 2014 Eldritch Invocations, two at 2nd level and one more at 5th, 7th, 9th, 12th, 15th and 18th, from the SRD 5.1's Invocations Known column, which the snapshot does not keep. A choice rule names the list its options come from (`optionsIn`), and `readClass` finds it among the record's option lists.
  - **Prerequisites:** an option's "Prerequisite" line gives a class level ("Level 5+ Warlock", "5th level") and the options it needs ("Pact of the Blade Invocation", "Pact of the Tome feature"), and only options the character qualifies for are offered (`qualifies`). What else a line names (a cantrip that deals damage) is left to the player, who reads it in the option's text.
  - **Repeatable:** an option marked Repeatable (Agonizing Blast, Eldritch Spear, Lessons of the First Ones, Repelling Blast) is offered again once taken, and each pick adds its own row.
  - **Replacing one:** on a new level in the class, Level up offers **Replace Metamagic** or **Replace Eldritch Invocations** for each option held, with the options the new level qualifies for, judged without the one replaced. An invocation another held one needs (Pact of the Blade, while the character has Thirsting Blade) is not offered for replacing.
  - **Not done:** a Metamagic option's Sorcery Point cost and an invocation's spells are text on its row, not counters or spells on the Spells tab.

- **Multiclassing** (item 6). Level up has **Level up in**: each of the sheet's classes its books define, and **A new class (multiclassing)** for those the character qualifies for. A class it lacks the scores for is listed greyed out with what it needs ("Wizard: Intelligence 13").
  - **The starting class.** A sheet with several classes and no log is asked "Which class did this character start in?" once, before anything else; the answer is the log's `class`. A character with one class is never asked.
  - **The log.** `build.class` is always the starting class. Two optional fields, no schema bump: `classes`, the classes taken after it with their subclasses, and `levelClasses`, the class key of each level in `hitPoints`, once there are several. Picks and improvements keep the character level they were taken at. Features are named by class level ("Wizard 1"), and the hit points' Constitution counts every character level.
  - **The rules** (`packages/rules/src/character/multiclass.ts`): the prerequisites are 13 in the primary ability of the new class and every current one, from a 2024 class's primary ability or the SRD 5.1's prerequisites table read from its rule text. Spell slots follow one casting class's own table, or for several the multiclass table at the full casters' levels plus half the half casters' (2024 rounds up, 2014 down), with Pact Magic's added at their own level. The rules check uses the same slots for a sheet with several classes.
  - **Pact Magic beside another caster.** The sheet keeps one list of slots, so Level up says which of them are Pact Magic's: an optional `sheet.pactSlots: { level, count }`, no schema bump, set when a Pact Magic class and another class both give slots. A short rest then gives back up to that many spent slots of that level and no others, and the editor says so in place of its short rest switch. When every slot is Pact Magic's, Level up sets `slotsOnShortRest` and no `pactSlots`; with no Pact Magic class it sets neither and leaves the switch as the player set it; where it leaves the sheet's slots alone it leaves both alone. The same rule is worked out from the classes when a sheet gets them another way (`withShortRestSlots` in `shortRestSlots.ts`, 2026-12-10): Import from PDF, Update from PDF, and classes or slots changed by hand in the editor; the builders make one class, whose own table already says. Pact Magic slots are never more than the sheet has at their level. Classes that cast outside the SRD's full and half casters, through a subclass's own table or a book's own table that is not the SRD's, are not counted by Trifold when another class casts too: Level up leaves the slots as they are (with `slotsOnShortRest` and `pactSlots`) and says so, and the rules check notes that the slots are not checked; the player sets them from their book (`castsOutsideMulticlassRules` in `multiclass.ts`). Pact Magic is shown as its own pool on the Spells tab (2026-12-10): `pactSlots.used`, optional (character version 4), counts its spent slots apart from the other class's at that level, so the pool has its own pips; a cast at that level spends a Pact Magic slot first, a short rest gives back those and no others, and a long rest clears both. A sheet from before reads its first spent slots at that level as Pact Magic's, as the short rest always has (`pactPool` and `slotPools` in `resources.ts`).
  - **Update from PDF** names the replaced levels class by class ("Fighter 4, Wizard 2"), from `levelClasses`.
  - **A new class's proficiencies** (2026-12-10): those the multiclassing rules give, added by Level up (`withMulticlassGain` in `packages/rules/src/character/multiclassProficiencies.ts`). The 2024 lists are each class's "As a Multiclass Character" lines in the SRD 5.2.1, which the snapshot does not hold, kept by class key; the 2014 ones are read from the SRD 5.1's Multiclassing Proficiencies table, as the prerequisites are. A skill (any, or one from the class's list) and an instrument are picked where the class leaves one to choose; armour, weapons and tools the sheet already names are not added twice. A book's own class gives none, and Level up says to add its book's on the sheet. Saving throws and starting equipment are rightly not added.
  - **A spellcasting ability per casting class** (2026-12-10, character version 4): a class row's own `spellcastingAbility` and a spell's `class` (`packages/rules/src/character/classCasting.ts`). Once two classes cast with their own ability, the Spells tab gives each its spell attack and save DC, the one casting with the sheet's ability keeping the sheet's numbers and any set by hand, and a spell is cast with its class's ability and names it. Level up sets every casting class's ability when a second one comes, and names the class of the spells it adds; the editor sets both by hand. A casting subclass of a class that casts nothing (its class has no casting ability) is set by hand.
  - **Not done:** a casting subclass or a book's own slot table that is not the SRD's gives the slots when its class is the only caster, and beside another caster is not counted (see Pact Magic beside another caster above).

- **Max HP worked out, and the ASI count** (item 4c, 2026-12-04). Max HP is worked out like AC for a sheet with a hit point log, and set by hand on top as an override.
  - **Where the log lives:** on the sheet, not in `build`, as optional `sheet.hpLog`: `rolls`, each level's die (the fixed value or the roll, without Constitution), and `base`, the levels whose dice are not known with their hit points less Constitution and features. `overrides.maxHp` sets it by hand. No schema bump. It sits on the sheet because the number is the sheet's: AC's pieces are there too, and a log built from a sheet starts where the typed number was.
  - **Who writes it:** the builders (the 1st level's die) and Level up (each level's; on a sheet with none, it first keeps the sheet's typed max HP as `base`, so nothing jumps). A sheet with no log keeps max HP as typed, and Update from PDF's sheet has none.
  - **The number** (`workedOutHitPoints`, `deriveSheet(...).maxHp` in `derive.ts`): `base` plus Constitution for its levels, plus each die with Constitution (at least 1 a level), plus a feature whose text says "twice your level", Dwarven Toughness and Draconic Resilience. `maxHp` keeps the result (`withWorkedOutMaxHp`), so the tracker, the table and older readers see it. A Constitution change, a level and those features follow on their own. Levels on the sheet the log does not count (added by hand) are named in the editor and add nothing.
  - **Names** (2026-12-04, code audit): a feature is matched by name only when the SRD has it (Dwarven Toughness, Draconic Resilience). Any other is read from its text, so no class, feat or subclass from outside the SRD is named in the code, the tests or the docs (ground rule 3). The check's hit point and saving throw allowances follow the same rule. A sheet that lists such a feature with no text has its max HP set by hand.
  - **The ASI count:** with the log, the check counts the improvements taken at the levels the log added against the class levels that give one (`asiLevels`), and an extra one is a finding outside the class rules ("2 ability score improvements or feats taken", "The levels in the build log give 1 (Fighter 4)"). Levels before the log starts are not counted either way.

## Order of work (one PR each)

1. Level up's two arithmetic fixes.
2. The rules check against the SRD definitions, on the sheet and the PDF preview.
3. Definitions and adapters for imported and homebrew records, and content sets. ADR 0086's first PR follows this one.
4. The build log, choice features and limited uses.
5. Level up for every character, and Update from PDF keeping the log.
6. Multiclassing.
