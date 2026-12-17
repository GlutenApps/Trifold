# Data formats and parsing rules

Every file Trifold reads or writes, and the rules its importers follow. Companion to [`DESIGN.md`](DESIGN.md). Everything here describes the code as it is.

The rules in §2 and §3 come from real files: the SRD compendium XML bundled with Fight Club 5e (v1.65) and Game Master 5e (v1.30), the apps' in-app import tutorials, a Game Master 5e campaign export, and large compendium files tested locally. A rule marked **(observed)** is read from files rather than from documentation. A detail marked **(verify)** has not been confirmed against a real file, and the parser tolerates the plausible shapes.

Test fixtures: [`fixtures/compendium-sample.xml`](../fixtures/compendium-sample.xml), `campaign-sample.xml` and `open5e-sample.json` are small, hand-written and SRD-only, and exercise every convention below. Fixtures contain only SRD content and this project's own text. Larger compendium files of your own are tested locally and stay out of the repo: name them `*.local.xml` or put them under `fixtures/local/`, both git-ignored.

---

## 1. Overview of formats

| Format                    | Root                                       | Producer                                                 | Trifold use                                          |
| ------------------------- | ------------------------------------------ | -------------------------------------------------------- | ---------------------------------------------------- |
| Compendium XML            | `<compendium version="5" auto_indent="NO">` | Lion's Den apps, other compendium builders               | Import (all kinds); export of homebrew (§2.15)       |
| Campaign XML              | `<data version="5">` wrapping `<campaign>` | Game Master 5e export; Fight Club "GM export"            | Import PCs, NPCs, notes, items, encounters           |
| Open5e v2 JSON            | REST API                                   | Open5e                                                   | Build-time SRD snapshot                              |
| Trifold JSON / JSONL      | see §5                                     | Trifold                                                  | The Library on disk                                  |
| `.trifold-campaign` (zip) | `manifest.json` + `campaign/`              | Trifold                                                  | Campaign export and import (§5.4)                    |
| `.trifold-players` (zip)  | `manifest.json` + `records.jsonl`          | Trifold                                                  | Player pack: what a campaign shares (§5.9)           |
| game-icons SVG            | `github.com/game-icons/icons`              | game-icons.net                                           | Build-time token glyphs (§6)                         |

Parsing is lenient everywhere. A record's unknown child elements are kept in `data.extra`, serialized back to XML and grouped by element name. A missing field produces a warning, not a failure, and a record that cannot be read is skipped with a warning. Whitespace is trimmed. Names are matched by key: `normalizeKey(name)` lowercases, strips `[…]` and `(…)` tags, folds accents, strips punctuation and collapses spaces (`packages/rules/src/normalizeKey.ts`).

---

## 2. Lion's Den compendium XML

The importer is `packages/importers/src/compendium/`; the field parsers and regexes are in `packages/rules/src/statblock/`.

### 2.1 Root and record types

`<compendium version="5" auto_indent="NO">` holds any number of `<class>`, `<spell>`, `<item>`, `<race>` (2014 races and 2024 species alike), `<feat>`, `<background>` and `<monster>`. The SRD file bundled with Fight Club also has top-level `<container>` records (equipment packs). Game Master's bundled files have no classes, races or feats.

The file is streamed record by record, so a large file never sits in memory whole. A root other than `<compendium>`, or a `version` other than `5`, is a warning and parsing goes on. A top-level element of an unknown kind is skipped with a warning. A file whose root is a campaign is refused with a pointer to the campaign importer (§3).

Several `<text>` children on one element are paragraphs, joined with a blank line (`\n\n`); empty ones are dropped. Text may contain literal newlines. A `<text>` line starting with `Source:` is a citation (§2.9).

Warnings for a missing field are grouped: one line per kind and field, naming up to five records, such as `14 monsters missing cr (…)`. A source keeps at most 1,000 warnings and summarizes the rest.

### 2.2 `<monster>`

Documented fields: `name`, `size`, `type` (free text such as `humanoid (goblinoid)`, subtype in parentheses), `alignment`, `ac`, `hp`, `speed`, `str dex con int wis cha` (integers), `save`, `skill`, `resist`, `vulnerable`, `immune`, `conditionImmune`, `senses`, `passive` (integer), `languages`, `cr`, then repeated `trait`, `action`, `reaction` and `legendary`, each with `name`, one or more `text`, optional repeatable `attack`, and optional `recharge`.

Undocumented fields **(observed)**: `init` (integer initiative bonus, almost always on 2024 entries), `description` (lore paragraphs ending in a `Source:` line), `environment` (comma list, may be empty, such as `underdark, urban`), `spells` (comma list of spell names), `slots` (comma list, §2.6), `sortname` (such as `Dragon, Ghost`), `ancestry` (a grouping label such as `Dragon`, `Golem`, `Dinosaur`), `npc` (`YES` on named NPCs from adventures) and `legendary category="lair"` (lair actions).

Field formats:

- `size`: a letter `T|S|M|L|H|G` or the word (`Tiny` … `Gargantuan`). Missing or unknown warns and leaves the size empty.
- `ac`: `17`, `15 (natural armor)` or `16 (chain mail, shield)` → `{ value, note? }`.
- `hp`: `150 (20d10+40)` → `{ average, formula? }`. Some records have only the number.
- `speed`: comma list; each entry is `walk 30 ft.`, `fly 60 ft. (hover)` or a bare `30 ft.` (walk). Modes are walk, fly, swim, climb and burrow; `(hover)` sets `hover`. Other notes in parentheses, such as `(requires level 4+ spell)`, are kept in `notes`, and the original string is kept as `raw`.
- `save`: `Wis +6, Con +6, Dex +3` (ability abbreviation and signed integer). May be empty.
- `skill`: `Perception +10, Stealth +6`. May be empty.
- `str` … `cha`: a missing score warns and defaults to 10.
- `senses`: free text (`darkvision 60 ft., blindsight 30 ft.`); capitalization varies.
- `cr`: `0`, `1/8`, `1/4`, `1/2`, `1`–`30`, as strings. An unknown or missing CR warns; XP comes from the CR.
- `resist`, `vulnerable`, `immune`, `conditionImmune`: split on `;` and then `,`. A segment containing `from`, `that`, `while`, `except`, `during` or `unless` stays whole, so `bludgeoning, piercing, and slashing from nonmagical attacks` is one entry.
- `type`: split at the first `(`; before it is the type (lowercased), inside it the subtype.
- `environment`: comma list, lowercased.

**Proficiency bonus (observed, 2024 entries):** a `<trait>` named `Proficiency Bonus` whose whole text is a signed number (`+4`). It is removed from the trait list and stored as `proficiencyBonus`. A trait of that name with other text, such as a companion's "equals your proficiency bonus", stays an ordinary trait. Without one, the bonus comes from the CR (`DESIGN.md` §7.5).

**Treasure (observed, 2024 entries):** a `<trait>` named `Treasure` holds the treasure-theme text. It stays a trait and the stat block shows it under a "DM info" heading.

### 2.3 Features: uses, recharge, bonus actions, legendary and lair

`<recharge>` codes **(observed)**:

| Value                          | Meaning                                    | Tracker behaviour                                        |
| ------------------------------ | ------------------------------------------ | -------------------------------------------------------- |
| `D4`, `D5`, `D6`               | Recharge on a d6 roll of N–6               | Roll d6 at the start of the creature's turn; ready if ≥ N |
| `1/DAY`, `2/DAY`, `3/DAY`      | Uses per day                               | Counter, resets on a long rest                           |
| `SHORT` (or `1/SHORT`)         | Recharges after a short or long rest       | Counter of 1, resets on any rest                         |
| `LONG`, `REST` (or `N/LONG`, `N/REST`) | Recharges after a long rest, or any rest | Counter, resets accordingly                       |
| `3/TURN` (on the legendary header) | Legendary actions per round            | Pool size, resets at the start of the creature's turn    |

Any other code warns and is ignored.

Uses also appear in names: `Dominate Mind (2/Day)`, `Frightful Presence (Recharge 5–6)`, `Legendary Resistance (3/Day)`. They are parsed and stripped for display (`displayName`), and create counters whether or not `<recharge>` is present; a `<recharge>` code wins over the name. The patterns (`packages/rules/src/statblock/featureName.ts`):

```
uses:      /\((\d+)\/(Day|Turn|Short Rest|Long Rest|Rest)\)/i
recharge:  /\(Recharge\s*(\d)(?:\s*[–-]\s*(\d))?\)/i        → min = $1
bonus:     /\(Bonus Action\)\s*$/i                           → tag "bonus-action", move to bonusActions
variant:   /^Variant:\s*/i                                    → tag "variant"
cost:      /\(Costs (\d) Actions?\)/i                         → cost
```

**Bonus actions (observed):** there is no `<bonus>` element. A bonus action is an `<action>` whose name ends with `(Bonus Action)`. Names may carry several parentheticals, such as `Fey Step (Fey Only; Recharges after a Long Rest) (Bonus Action)`.

**Legendary actions (observed):** the first `<legendary>` element is usually a header named like `Legendary Actions (3/Turn)`, with `<recharge>3/TURN</recharge>` and explanatory text. It is taken as the header when its name starts with "Legendary Action" or it has a per-turn use; its count becomes the pool and its text the header. The following `<legendary>` elements are the options; some cost 2 actions, stated in the text or as `(Costs 2 Actions)` in the name. A block with options but no header gets a pool of 3. Every `<legendary category="lair">` element, often starting with a header-like entry named `<Creature> Lairs`, goes to `lair` instead (lair actions and regional effects).

**Multiattack:** an `<action>` named `Multiattack`. The tracker's Multiattack button finds the creature's other action names in its text (whole words, plural allowed) and rolls them in the order they appear.

### 2.4 `<attack>` triples

`label|toHit|damage`, such as `Bludgeoning Damage|+9|2d6+5`. **(observed)** `toHit` may be blank for save-based or automatic effects (`Psychic Damage||3d6`), and `damage` may be blank for a to-hit alone (`Spellcasting|+9|`). `damage` may be a compound expression `(1d8+2)+(1d6)` or a plain die. Triples also carry non-attacks: `Heal||1d10`, `Days||5d10`.

A triple is an attack when it has a to-hit or the feature's text matches an attack pattern (§2.5); otherwise it becomes a roll button named by its label. A triple with neither a to-hit nor readable dice, or with damage that is not a dice expression, warns and is dropped. An attack takes its damage type from a label of the form `<Type> Damage`, otherwise from the matching text attack, along with reach or range and any extra damage. In 2014 entries the label is usually the action name; in 2024 entries it is usually the damage type. A feature with no triples gets its attacks from the text alone.

Dice expressions accepted everywhere: `NdM`, integers, `+`, `-`, parentheses and whitespace, plus `kh`/`kl` keep-highest or keep-lowest (`4d6kh3`) and an integer multiplier (`2d4x10`) (`packages/rules/src/dice.ts`).

### 2.5 Text patterns for attacks and saves

2024 stat blocks are formulaic; 2014 blocks use the older phrasing. Both parse (`packages/rules/src/statblock/attacks.ts`):

```
2024 attack, read in three steps:
header  /(Melee or Ranged|Melee|Ranged) Attack Roll:\s*([+-]\d+)(?:\s*to hit)?(?:\s*\([^)]*\))?,\s*/gi
reach   /^(reach|range)\s+(.{1,60}?)\.(?=\s+(?!or\b)|$)/i
damage  /^\s*(?:Hit:\s*)?(\d+)\s*(?:\(([^)]+)\))?\s*([A-Za-z]+) damage/i
  → { kind, toHit, reach | range, average?, damage? (formula, or the average when there is none), damageType? }

2014 attack:
/(Melee|Ranged|Melee or Ranged) (Weapon|Spell) Attack:\s*([+-]\d+) to hit,\s*(reach|range)\s*([^,]+),\s*([^.]+)\.\s*Hit:\s*(\d+)\s*(?:\(([^)]+)\))?\s*([A-Za-z]+) damage/gi

2024 save:
/(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) Saving Throw:\s*DC\s*(\d+)/gi

2014 save:
/DC\s*(\d+)\s*(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) saving throw/gi
```

SRD 5.2 writes the 2024 attack several ways, and all of them parse: without `Hit:` (`reach 5 ft. 1 Piercing damage`), with a note after the bonus (`+5 (with Advantage if the target is Grappled)`), as `+4 to hit`, with `feet` for `ft.`, and as `reach 10 ft. or range 20/60 ft.` (kept whole as the reach). An attack whose damage can't be read, such as one that only grapples, is still an attack: it keeps its to-hit and gets a button that rolls the d20 alone.

A save is `halfOnSuccess` when the 400 characters after it contain `Success: Half damage`, `half as much damage on a success` or `half as much damage if it succeeds`.

Secondary damage in the same sentence as an attack (`plus 7 (2d6) Fire damage`) matches `/plus\s*(\d+)\s*\(([^)]+)\)\s*([A-Za-z]+) damage/gi` and is added as extra damage parts.

### 2.6 Spellcasting on monsters

`<spells>` is a comma list of spell names (case varies; matched by key). `<slots>` is a comma list starting with cantrips, then slots per spell level: `0,4,3` means cantrips unlisted or at will, four 1st-level and three 2nd-level slots **(observed; matches the class `slots` convention)**. A `slots` value that is not a list of non-negative integers warns. 2024 blocks describe at-will and per-day spells inside a `Spellcasting` trait or action; the text is kept, and `<spells>` drives the lookup links. Innate spellcasting in 2014 blocks is a trait named `Innate Spellcasting`.

### 2.7 `<spell>`

Fields: `name`, `level` (0–9; missing or out of range warns and becomes 0), `school` code (`A` abjuration, `C` conjuration, `D` divination, `EN` enchantment, `EV` evocation, `I` illusion, `N` necromancy, `T` transmutation; may be blank), `ritual` (`YES`), `time`, `range`, `components` (such as `V, S, M (a pinch of salt)`), `duration`, `classes` (comma list; 2024 entries use names like `Wizard [5.5e]`, and some files use the field for lists that are not classes, such as `Maneuver Options [5.5e]`; **(observed)** it also holds subclass entries such as `Cleric [5.5e] (Life Domain)` and `School: Enchantment`, so the builder counts a spell on a class's list only by a plain class entry, `spellOnClassList`), `text` (repeatable), `roll` (repeatable, with `description` and `level` attributes for scaling), and the rare `modifier` and `special`.

### 2.8 `<item>`

Fields: `name`, `type` code, `magic` (`YES`/`NO`), `detail` (rarity and attunement, such as `rare (requires attunement)`), `weight`, `value` (gold), `ac`, `strength` (minimum Strength for heavy armor), `stealth` (`YES` = disadvantage), `dmg1`, `dmg2` (versatile), `dmgType` code, `property` codes (comma list), `range` (`80/320`), `text`, `roll` and `modifier`.

Type codes: `LA` light armor, `MA` medium armor, `HA` heavy armor, `S` shield, `M` melee weapon, `R` ranged weapon, `A` ammunition, `P` potion, `SC` scroll, `W` wondrous item, `ST` staff, `RD` rod, `WD` wand, `RG` ring, `G` adventuring gear, `$` money or treasure. A missing type code warns.

Damage type codes: `B` bludgeoning, `P` piercing, `S` slashing, `A` acid, `C` cold, `F` fire, `FC` force, `L` lightning, `N` necrotic, `PS` poison, `PY` psychic, `R` radiant, `T` thunder.

Property codes: `A` ammunition, `F` finesse, `H` heavy, `L` light, `LD` loading, `M` martial, `R` reach, `S` special, `T` thrown, `2H` two-handed, `V` versatile.

Rarity and attunement come from `detail` with `/(very rare|uncommon|common|rare|legendary|artifact)/i` and `/requires attunement/i`; the item page shows them beside the type. `detail` itself is kept as written. Some files repeat the rarity in `text` as well, and the text is shown as it is.

Equipment packs: a top-level `<container>` with nested `<item>` entries, each with a `<quantity>` (SRD file only), becomes an adventuring-gear item with a `contents` list. Without its own text, its text lists the contents.

### 2.9 Source citations and `description`

A monster's `description`, and the `text` of other kinds, usually ends with `Source: <Book Name> p. <N>` or `Source: <Book Name>, p. <N>` **(observed)**. Also observed: a tag in brackets after the page that belongs to the book (`Source: <Book Name> p. <N> (Third Party)`), and a line naming several books, each but the last ending in a comma. The line is found with

```
/^\s*Source:\s*(.+?)\s*$/im
```

and, after a trailing comma or semicolon is dropped, its first citation is read with

```
/^(.+?)(?:,\s*|\s+)p(?:g|age)?\.?\s*(\d+)[\w-]*\s*(\([^)]*\))?/i
```

The book is the first group with the bracketed tag after it, so every page of a book is one book; the page is the second group. A line with no page is all book. Only the first book of several is kept. The line is removed from the displayed text. (Importer version 5; files read by earlier versions kept the page in the book's name when anything followed it.) Monsters take the citation from `description`; spells, items and feats from their `text`; species and backgrounds from their traits' text. Classes carry no citation. Book names are data from the imported file and are never bundled.

### 2.10 Edition tagging

- A trailing `[5.5e]` on `name` marks a 2024 record. It is stripped from `displayName`, and `edition` is `2024`.
- `(Legacy)`, `(UA)` and `(TP)` in a name are stripped into `tags`: `legacy`, `unearthed-arcana`, `third-party`.
- A record whose source book is in the source's 2024 list (`edition2024Books` in `source.json`) is `2024` even without the suffix. An entry with brackets names one book exactly, as the Books tab writes it, so marking one printing (`… (2025)`) leaves another (`… (2014)`) alone; an entry without brackets, as a DM may type it in Settings, matches any printing of that title except one whose bracketed year is before 2024 (`isMarked2024`, ADR 0065). The list is chosen per imported file on Library › Compendium › Sources; a newly imported file starts from the Library-wide list in `library.json`. Typical entries are a book's title with its printing year, such as `Example Bestiary (2025)`. `init` is not an edition signal: some 2024 monsters lack it and some older ones have it.
- Otherwise the record takes the source's `defaultEdition` (`2014` for imported files). The edition values are `2024`, `2014` and `unknown`.
- The same creature often exists twice (`Aboleth` and `Aboleth [5.5e]`). Both have `key = "aboleth"`, and the compendium shows them as one entry with an edition switch.

### 2.11 `<race>` (species)

Fields: `name`, `size` (a code, `S` or `M`; a 2024 species that can be either says so in its `Size` trait, such as "Medium (…) or Small (…)", where the code says `M`) **(observed)**, `speed` (integer or text), `ability` (such as `Cha +2, Int +1`; empty for 2024 species), `proficiency`, `spellAbility`, `spells`, `languages`, `weapons`, `tools`, `armor`, `resist`, `vulnerable`, `conditionResist`, `conditionImmune`, `speedOther`, `ancestry` (groups subraces under a parent) and repeated `trait` (`name`, `text`, `roll`, `modifier`) with `category="species"|"subspecies"|"description"` **(observed)**. A `displayname` element, when present, is kept in `data.extra`. Species are stored as name, text and these fields as strings.

### 2.12 `<class>`

Fields: `name`, `hd`, `proficiency` (comma list of saves and skill options), `numSkills`, `armor`, `weapons`, `tools`, `wealth`, `spellAbility`, `slotsReset` (`L` long, `S` short), and repeated `autolevel level="N"` (1–20, optional `scoreImprovement="YES"`) containing:

- `feature` (optional `optional="YES"`) with `name`, `text`, `special`, `modifier`, `roll`;
- `slots` (optional `optional="YES"`), the same list as §2.6;
- `counter` with `name`, `value`, `reset` (`L`/`S`) and **(observed)** `subclass`, naming the subclass the counter belongs to.

An `autolevel` with a level outside 1–20 warns and is skipped. The class page lists each level's features in file order, with optional ones badged.

**Classes as rules (ADR 0085, observed on a real file of 25 classes).** The rules check reads a class written this way into its definitions (`readImportedClass` in `packages/rules/src/character/importedClass.ts`):
- A level is written in many `autolevel` blocks: the class's own, then one or more for each subclass. They are merged by level.
- The class's own features are not optional and are named `Level N: <Feature>` (sometimes `Level N : …`); the prefix is dropped. Optional features named `Becoming a <Class> as a …` hold the core traits as text and are skipped.
- A subclass is declared by an optional feature `<Class> Subclass: <Name>`, with no level prefix. A not-optional `Level N: <Class> Subclass` gives the level it is chosen at.
- A subclass's features are optional and end in the subclass's name in brackets, which can nest: `Level 3: Improved Critical (Champion (Legacy))` is the `Champion (Legacy)` subclass's `Improved Critical`. The bracket group is read balanced, from the end, and must name a declared subclass. A few have no bracket; they go with the subclass their block's other features name, and are left out when it names none.
- A choice is an optional `Level N: <Feature>: <Option>` beside the not-optional `Level N: <Feature>`. Options, and the parts of a class feature (`Channel Divinity: Turn Undead` beside `Channel Divinity`), are not features of their own.
- A choice's options become a pick when the feature has two or more: Level up asks for one and adds `<Feature>: <Option>` to the sheet.
- The core traits text gives the primary ability (`Primary Ability: …`) and the starting equipment: the lines lettered `(A)`, `(B)`, `(C)` after the word "equipment".
- `counter` (`name`, `value`, `reset` `S` or `L`, optional `subclass`) is written at the levels where it changes; a level with none keeps the last level's. A counter with a rest is a feature's limited uses, set on the feature of the same name at Level up (at most 99). One whose name ends in "Known" or "Prepared" counts something else: `Spells Prepared` (or `Spells Known`) is the class table's prepared spells. A counter naming a declared subclass is that subclass's.
- A subclass's book is the `Source:` line of its declaration's text, or else the class's.
- `slots` not optional are the class's table, cantrips first. `slots optional="YES"`, in blocks with no features, belong to a casting subclass: they go to each subclass with a `Spellcasting` or `Pact Magic` feature. A level with no `slots` keeps the last level's.
- One slot level at a time is read as Pact Magic; a table that reaches spell level ceil(level ÷ 2) by 3rd level or later as a full caster; any other as a half caster.

`fixtures/class-sample.xml` has each of these.

### 2.13 `<feat>` and `<background>`

Feat: `name`, `prerequisite`, `text`, `modifier`, `proficiency`, `special`, `roll`. Background: `name`, `proficiency`, `trait` (repeatable `name`, `text`, `roll`, `modifier`, optional `category`), `modifier`, and **(observed)** `ancestry` (grouping). **(observed)** A 2024 background puts its values in its traits' names, with the rules text in the trait's `text`: `Ability Scores: Intelligence, Wisdom, Charisma`, `Feat: Magic Initiate (Cleric)`, `Tool Proficiency: …` (or `Tool Proficiencies: …`), and a `Starting Equipment` trait whose text is "Choose A or B: (A) …; or (B) …". Its skills are the `proficiency` field. The builder reads it with `readBackground` (ADR 0086); one with no `Ability Scores` or `Feat` trait is left out.

### 2.14 `<modifier>` and `<roll>`

`<modifier category="bonus|ability score|ability modifier|saving throw|skill">value</modifier>`, such as `ac +2`, `speed +10`, `melee attacks +1`, `ranged damage +3`, `saving throws +1`, `strength +2`. Stored as `{ category, target, value, raw }` by splitting off the trailing signed integer; category and target are lowercased. A modifier without a number warns and is dropped.

`<roll description="Fire Damage" level="8">8d8</roll>`: `level` scales the roll by character or spell level. Stored as `{ dice, description?, level? }` with whitespace removed from the dice; an empty roll is dropped. **(observed)** A spell's roll can hold `SPELL` for the caster's spellcasting ability modifier (`2d8+SPELL`), and one file writes `%0` in its place in one roll of a spell whose other rolls say `SPELL`; both are stored as written, and `spellRollDice` reads both as the modifier when the roll is made (ADR 0089). **(verify)** that `%0` means the same in every file: elsewhere the same file uses it in `<modifier>` values (`arcana +%0`).

**(observed)** Some files list a spell's rolls one per slot (`3d8`, `4d8` … `11d8`) or a cantrip's one per step (`1d8` … `4d8`) with no `level`, so each would belong to every level. The importer fills in the levels only where the spell's own text says how it scales and the rolls match it exactly (`levelSpellRolls`): a levelled spell whose text adds dice "for each slot level above" its own level, with one roll of that die per slot from its level to 9th, each adding that many dice ("for every two slot levels" never matches); a cantrip whose text names its steps ("when you reach 5th level (2d8), 11th level (3d8), and 17th level (4d8)", or "levels 5 (2d10), 11 (3d10)…"), each step's dice one of its rolls in that order after a smaller roll of the same die, which becomes level 0. Any other roll keeps no level, and a roll with a level is never changed. Importer version 6.

### 2.15 Export

Only the DM's own records export (ADR 0098): the Library's homebrew, from its row on Library › Compendium › Sources › Files, and a campaign's own creatures, from the campaign card's Export panel. Each is one file. Imported files and the SRD never export: the DM has the original, and a file written from what the import read would carry its gaps (records and fields skipped with a warning, defaults filled in) as if the original said so. The writer is `writeCompendiumXml` in `packages/importers/src/compendium/exportXml.ts`. The file is written so the importer reads it back as the same records, apart from what **Not carried back** below lists:

- `<?xml version="1.0" encoding="UTF-8"?>`, then `<compendium version="5" auto_indent="NO">` holding one element per record: classes, species (`<race>`), backgrounds, feats, spells, items, then monsters, each kind by name. An equipment pack is a `<container>` of `<item>` entries with their `<quantity>`.
- Each kind's fields in the order §2.2 to §2.13 list them; an empty field is left out, and `YES` flags only when true. What an import kept as unknown elements (`data.extra`) is written back as it came. A plain value in `data.extra` (the SRD build keeps a weapon's `mastery`, a class's `casterType`, `table:<column>` and `options:<list>` there) is written as `<trifold-extra key="<key>">value</trifold-extra>`, escaped, one element per value; the importer reads that element back into `data.extra[<key>]` as the plain value, and other apps pass over it.
- A `text` becomes one `<text>` per paragraph. A blank line with whitespace beside it stays inside one element, since the importer trims each element. The citation is a closing `Source: <book> p. <N>` paragraph (§2.9): homebrew's book is `Trifold Homebrew`, and a campaign creature's the campaign's name. A monster's goes at the end of its `<description>`; a species' or a background's at the end of its last trait.
- A 2024 record whose name lacks `[5.5e]` gets it (§2.10).
- A monster's proficiency bonus is a `Proficiency Bonus` trait (§2.2); a legendary header names the pool (`Legendary Actions (3/Turn)`, `<recharge>3/TURN</recharge>`) with its text; lair actions are `<legendary category="lair">`. A feature's name gains `(Bonus Action)` or `(Costs N Actions)` when the record says so and the name does not, and uses or a recharge the name does not give are a `<recharge>` code. Attacks are `label|toHit|damage` triples, and roll buttons `label||dice`.
- A `<modifier>` is written as it was read (`raw`), or as `target ±N`.
- Names are unique per kind: a second record of a name is written as `<Name> 2`, counted.
- Conditions and rules have no element and are left out, counted.
- A file with copies of SRD records starts with that SRD's attribution statement as an XML comment.
- **Not carried back.** The format has no place for some of what Trifold keeps, so reading the file back loses it: a class's citation (a class has no closing `Source:` line); a species' or background's citation when it has no traits to close; an equipment pack's type, weight, value, detail and rolls (a `<container>` holds a name, text and its entries); a scaled creature's mark (ADR 0038), its `basedOn` and its tags, and a feature's own `saves` (read again from its text) and a monster's `xp` (worked out again from CR); a 2014 record's edition, which is whatever the importing DM picks for the file. A feature with both an attack and a roll button whose text reads as an attack comes back with two attacks, and an attack label holding `|` splits its triple.
- Before the save dialog, an export with copies (`basedOn`) of records from a `nonSrd` source, or copies whose original's source is gone, asks to confirm (a copy of a homebrew or campaign record is followed back to the record its text came from, and one whose link is gone counts as user content), naming the sources (`DESIGN.md` §8).

---

## 3. Lion's Den campaign XML

The importer is `packages/importers/src/campaign/`. A campaign file imports into a new campaign or merges into an open one, from Library › Campaigns.

### 3.1 Structure

A Game Master 5e (v1.30) export is `<data version="5">` wrapping one `<campaign>`, whose children are `<imageData>`, `<name>`, `<pc>`, `<npc>`, `<encounter>`, `<item>` and `<note>`, in that order. A bare `<campaign>` root is accepted too, as is an `<adventure>` element holding its own `<note>`, `<encounter>`, `<pc>`, `<npc>` and `<item>` children. Any other element warns and is ignored.

- `<note>`: `<name>`, `<text>`, `<expanded>0|1</expanded>`. An empty note (only `<expanded>`) is skipped.
- `<item>`: `<name>`, `<text>` (rarity and attunement as text lines), numeric `<type>`, `<weight>`, `<magic>1</magic>`, `<roll>`. All items from one file become a single note, "Items from import", listing them.
- `<encounter>`: `<name>`, `<state>`, `<current>`, `<round>`, then `<combatant>` entries and optional `<note>` children, which are added to the encounter's notes. Each `<combatant>` wraps one `<monster>` that is either a reference to a PC or NPC (`<monster><uid>818</uid></monster>`), or a full inline stat block (§3.2) with `<enemy>1</enemy>` and a table `<label>` such as `Wolf 1`. Identical inline blocks repeat per combatant; Trifold keeps one record per kind and key.

### 3.2 `<pc>` / `<npc>` / inline `<monster>` (Game Master native shape)

This is not the compendium shape. A node is read as Game Master native when it has `<abilities>`, `<hpMax>` or `<savingThrow>`; otherwise it is read as a compendium `<monster>`.

Fields **(observed)**:

- `<uid>`; `<label>`, the character's or NPC's display name; `<name>`, for PCs the race, class and level (`Dwarf, Hill Cleric 5`), for NPCs the monster name; `<enemy>1</enemy>` on hostile NPCs.
- `<type>`, `<alignment>`; `<size>` numeric 0–5 = T S M L H G (absent = M).
- `<ac>` with `<armor>` as its note; absent at the default of 10.
- `<abilities>14,8,15,12,18,10</abilities>` (Str Dex Con Int Wis Cha); `<hpMax>`, `<hpCurrent>`, `<hd>`; `<speed>`; `<init>`.
- `<savingThrow><ability>N</ability><modifier>M</modifier></savingThrow>` (ability 0–5 = Str … Cha, absent = 0).
- `<skill><id>N</id><modifier>M</modifier></skill>`, numbered 0–17 alphabetically: 0 Acrobatics, 1 Animal Handling, 2 Arcana, 3 Athletics, 4 Deception, 5 History, 6 Insight, 7 Intimidation, 8 Investigation, 9 Medicine, 10 Nature, 11 Perception, 12 Performance, 13 Persuasion, 14 Religion, 15 Sleight of Hand, 16 Stealth, 17 Survival.
- `<passive>`, `<languages>`, `<resist>`, `<vulnerable>`, `<immune>`, `<conditionImmune>`, `<senses>`, `<description>`.
- `<cr>` numeric: `-1` = 1/4, `0` = 1/2, `n` = n, absent = 1. `-2` (seen on a sheep) is read as 1/8 and anything lower as 0 **(verify)**.
- `<environment>` bitmask, ignored.
- `<trait>` and `<action>` as in §2.2, except that a trait named `Source` holds the citation (`Example Bestiary, p. 341`; its first line is used), and `<attack>` is structured: `<attack><name>Bite</name><atk>6</atk><dmg>2d10+4</dmg></attack>`, with `<atk>` absent for save effects. A plain-text triple is accepted too.
- Spellcasters embed `<spell>` records (numeric `<school>` 1–8 in alphabetical order, `<v>1</v><s>1</s><m>1</m><materials>`, repeated `<sclass>`, `<roll>`), plus `<slots>4,3,3,1,0,0,0,0,0,0,</slots>` (trailing comma dropped) and `<slotsCurrent>`.

Trifold rewrites these nodes into the compendium shape (`gmNative.ts`) and runs the ordinary monster and spell normalizers. PCs become PC cards: the name from `<label>`, class and level split from `<name>`, merged by name in merge mode. NPCs keep a link to their stat block. Stat blocks and spells from the file go into a source named `<campaign> (campaign file)`, shown only in that campaign (`campaignIds`, §5.1).

Values Trifold cannot hold are dropped or capped with a warning, not refused: a max HP below 1 on a PC or combatant is ignored (the card or row falls back to its default), and an encounter row of more than 50 of one creature keeps 50. One record that cannot be saved (a PC, NPC, note, folder, encounter, adventure or the items note) becomes a warning naming it, and the rest of the file still imports. An import as a new campaign that fails anyway (the disk refuses the campaign or its stat blocks) leaves nothing behind: the half-made campaign and its stat-block source are removed and the campaign open before is opened again.

### 3.3 Fight Club "GM export"

Fight Club writes a file named `<Character Name> GM.xml`: a campaign XML containing one `<pc>` stat block **(verify; read from the app, not yet from a player's real export)**. It is lossy by design, with no equipment and no prepared-spell state. Import it with the same campaign importer in merge mode, and the PC merges into the campaign by name. A synthetic fixture covers this path.

### 3.4 Backups

Fight Club and Game Master write `FightClub5.backup` and `GameMaster5.backup` files that appear to contain `saveData.xml` and `saveCompendium.xml` **(verify)**. Trifold does not import them.

---

## 4. Open5e (build-time SRD snapshot)

- **Fetch:** `scripts/fetch-open5e.ts` reads the Open5e v2 API (`--api <base url>` points it at another copy). It pages each kind (creatures, spells, items, species, classes, feats, backgrounds) with `?document__key=<key>&limit=200` for the documents `srd-2024` and `srd-2014`. Conditions are the exception: each is one shared record with a description per document, so the script reads `conditions/` once and writes a `condition` record for every document that has text for it. It writes `resources/srd-2024.jsonl` and `srd-2014.jsonl` (git-ignored) and records document keys, counts, licence texts, the fetch date and file hashes in `resources/srd-manifest.json` (committed). `scripts/check-content.mjs` refuses to build when the files are missing or do not match the manifest.
- **Rules:** `rulesets/` lists each document's rules chapters as sections with their rules nested (`key`, `name`, `desc` in markdown, `index`). Each rule becomes a `rule` record `{ text, section, order }`; a section with text but no rules becomes one record itself. A name repeated within a section is taken from the rule's key (with a manifest warning). A name shared across sections gets its section in front, such as `D20 Tests: Ability Checks` (see ADR 0041).
- **Licences:** SRD 5.1 and 5.2.1 are CC-BY 4.0. Third-party documents carry their own licence and attribution fields, which the script copies into the manifest for the About page.
- **Normalization:** `packages/importers/src/open5e/` maps Open5e fields onto the same `Record.data` shapes the XML importer produces (`DESIGN.md` §5.1). Open5e records are structured and need no text-pattern parsing for their fields, but the attack and save patterns of §2.5 still run over action text to fill attacks and save calls for the tracker. A class's **Core Traits** table (Open5e's `CORE_TRAITS_TABLE` feature) fills the fields a Lion's Den class has (§2.12): `proficiency` is the saving throws then the skill options, `numSkills` how many to choose ("Choose any 3 skills" leaves the options empty and sets `extra.anySkills`), `armor`, `weapons` and `tools`; its starting equipment goes to `extra.equipment` as one entry per option (`A: …`, `B: …`) and its primary ability to `extra.primaryAbility`. The class table's own columns (`CLASS_TABLE_DATA`: Cantrips, Prepared Spells, Rages and the like) go to `extra["table:<column>"]`, twenty values, one per level, a level the source leaves out taking the value before it. A 2024 weapon's mastery (a weapon property whose type is `Mastery`: Sap, Vex, Topple…) goes to `extra.mastery`, its name, and `extra.masteryText`, what it does, rather than into `properties`. A class's option lists (`CLASS_FEATURE_OPTION_LIST`, features with no level: the 2024 Metamagic and Eldritch Invocation options, the 2014 Eldritch Invocation List) go to `extra["options:<name>"]`, one entry holding the list's markdown, each option under a `### Name` heading; the 2014 list's Armor of Shadows, which the source runs into the option before it, gets its heading back. Skill names are matched with spaces ignored, since the source has stray ones ("In sight"). The character builder reads these (docs/BUILDER.md).
- **SRD 5.1 classes and races** (the 2014 builder, docs/BUILDER.md) have no core traits table, so other features fill the same fields:
  - **`PROFICIENCIES`**, "**Armor:** …" lines, gives armour, weapons and tools, and the skill choice in words ("Choose two skills from …", "Choose any three").
  - **`STARTING_EQUIPMENT`**'s bullet lines become `extra.equipmentChoices`, one line each as written without markdown ("(a) chain mail or (b) leather armor, longbow, and 20 arrows", "A spellbook").
  - **Caster type:** Open5e leaves it blank for these classes, so `casterType` comes from the slot columns: nine `SPELL_SLOTS` columns for a full caster, fewer for a half caster, and a "Spell Slots" table column for Pact Magic.
  - **Subraces:** a subspecies names its parent by key (`subspecies_of: "srd_elf"`), kept as `extra.subspeciesOf: ["elf"]`, the parent record's key.
- **Spell rolls** (`spellRolls.ts`): `damage_roll` at the spell's level and each `slot_level_N` option's roll at N; a cantrip's `player_level_N` options are its steps by character level, keeping only the levels where the dice change (the 2014 document lists every level from 5 to 20), with its own roll at level 0 as in compendium XML. Where the text gives the roll's dice "plus your spellcasting ability modifier" (or "+ your …"), every roll of the spell ends in `+SPELL` (ADR 0089). A roll with no damage type on a spell whose text has a creature regain hit points is called Healing. Where the data has no roll, as for the 2014 document's healing spells and four of its cantrips, the text is read in two fixed wordings only, and only when it names a single set of dice: "equal to 1d8 + your spellcasting ability modifier" with "increases by 1d8 for each slot level above 1st" (or "for every two slot levels above the 2nd"), and a cantrip's "take 1d6 acid damage" with "when you reach 5th level (2d6), 11th level (3d6), and 17th level (4d6)".
- The fetch runs only at build time. The app itself never contacts Open5e.

---

## 5. Trifold internal formats

The Library is a folder of plain files; SQLite is only a derived index. Every JSON file is UTF-8 with 2-space indent and carries a `schemaVersion` integer; ids are ULIDs and timestamps are ISO 8601 UTC strings. Every write goes through `LibraryStore` in the main process and is atomic: temp file, fsync, rename. The Zod schemas in `packages/schema/src` are the single definition of every file; this section is a summary. Files written by an older version are brought forward on read by the migrations in `packages/schema/migrations`. Four files are started fresh when they are missing: a campaign's `players.json` and `sheet-notices.json`, `music/library.json` and a joined campaign's `joined.json`. When one of them is there but damaged, it is first renamed to `<name>.unreadable-<time>` beside where the new one goes and the log says so, so starting fresh never writes over it (`LibraryStore.readJsonOrSetAside`). One written by a newer Trifold is left as it is and refused: the tool that needed it (the table server, Music, Join a campaign) says so in its banner. A character file written by a newer Trifold is never saved over: the save is refused with the same message.

```
Library/
  library.json                 Library settings
  index.sqlite                 derived search index (§5.6)
  sources/<id>/                imported compendium files (§5.1, §5.2)
  homebrew/<id>.json           the DM's own records (§5.3)
  art/<kind>/<key>.png         creature art (§5.4)
  templates/notes/<id>.json    note templates (§5.4)
  campaigns/<slug>/            one folder per campaign (§5.4)
  characters/<id>.json         the player's characters (§5.7)
  characters/portraits/        characters' pictures, one PNG each (§5.7)
  joined/<campaignId>/         campaigns this Library plays in (§5.9)
  music/library.json           music library (§5.5)
  music/playlists/<id>.json    playlists (§5.5)
  backups/                     daily backup zips
  logs/                        main-process logs and icon-misses.txt
```

Schema versions: `library.json` is at 7 (7 for the Messages dock tool, ADR 0103), PC cards (`campaigns/<slug>/pcs/<id>.json`) at 3, since `character` (ADR 0093; 2 when `dndBeyondUrl` became `sheetUrl`, ADR 0070), characters (`characters/<id>.json`) at 5 (3 for ADR 0091; 4 and 5 for sheet fields, below) and `joined.json` at 3 (ADR 0091, ADR 0093); every other file in a campaign folder (`campaign.json`, encounters, adventures, notes, NPCs, scenes, counters, timers, pinned rolls, sessions and `players.json`) is at 2, and every other Library file at 1. A new saved field whose loss would matter raises its file's version, with a migration (an identity one when nothing else changes): Trifold reads a file through its schema, which drops keys it does not know, and writes back what it read, so an older Trifold would lose the new field on its next save. Raising the version makes an older Trifold refuse the file instead ("newer than this app supports"). `library.json` went to 6, characters to 2 and the campaign files to 2 for that reason alone, after fields had been added to each without a bump. Settings that belong to the computer rather than to a Library (which Library is open, window positions, the audio source, the update check, the table server's port) are in `config.json` in the app's user-data folder. A damaged `config.json` is renamed to `config.json.unreadable-<time>` and Trifold starts from its defaults; one from a newer Trifold is used as far as this one understands it and never written to, changes lasting until Trifold closes. Either way Settings says so at the top.

Backups are zips named by date (`2026-11-16.zip`, with `-quit` or `-pre-restore` variants) holding the whole Library except `backups/`, `logs/` and `index.sqlite`. A restore unpacks the zip into `.restore-<id>/` in the Library root and swaps it in entry by entry, moving what it replaces into `.restore-old-<id>/`; both are removed when it ends, are never backed up, and are kept only when the app stopped part-way through the swap, when the log names them.

### 5.1 `sources/<id>/source.json`

```json
{
  "schemaVersion": 1,
  "id": "01J…",
  "name": "My compendium",
  "kind": "xml",
  "filePath": "original.xml",
  "fileHash": "sha256:…",
  "enabled": true,
  "campaignIds": null,
  "defaultEdition": "2014",
  "edition2024Books": ["Example Bestiary (2025)", "Example Handbook (2024)"],
  "deletedBooks": ["example book third party"],
  "license": { "nonSrd": true, "attribution": null },
  "importedAt": "2026-09-27T18:42:00Z",
  "importerVersion": 3,
  "recordCounts": { "monster": 412, "spell": 120, "item": 300 },
  "warnings": ["14 monsters missing cr (…)", "…"]
}
```

Sources in the Library have `kind: "xml"`: an imported compendium file, whose original is copied in as `original.xml`, or the stat blocks from a campaign file (§3.2), which have no original. The bundled SRD sources (`srd-2024`, `srd-2014`) ship with the app rather than living in the Library, and homebrew and campaign creatures are virtual sources (§5.3). `campaignIds` is null or absent when the source shows in every campaign, or the ids of the only campaigns that show it; a campaign file's stat blocks start with just their own campaign. `license` may also carry an `spdx` id; `nonSrd` marks a source that may hold content outside the SRD. `importerVersion` is the importer that wrote `records.jsonl`; a compendium file parsed by an older importer is re-parsed from `original.xml`. `deletedBooks` (optional) lists the books the DM deleted from the file (ADR 0065), by book key, or `file:<id>` for its records that name no book: they are gone from `records.jsonl`, and Re-parse leaves them out; importing the file again clears the list.

### 5.2 `sources/<id>/records.jsonl`

One record per line, in file order (`DESIGN.md` §5.1): `schemaVersion`, `id`, `kind` (`monster`, `spell`, `item`, `feat`, `species`, `background`, `class`, `condition`, `rule`), `key`, `name`, `displayName`, `sourceId`, optional `sourceBook` and `sourcePage`, `edition`, `tags`, optional `basedOn`, and the kind's `data`. Rewritten in full on re-import; re-importing a changed file keeps record ids stable by key.

### 5.3 `homebrew/<id>.json`

One record per file, with `sourceId = "homebrew"` and `sourceBook = "Trifold Homebrew"`. Ids are `homebrew:<kind>:<ulid>`; the file name is the id with each `:` replaced by `_`. A record copied from another carries `basedOn: { recordId, sourceId }`: the record its text came from, so a copy of the DM's own copy (homebrew or a campaign's creature) takes that copy's `basedOn`. A monster changed with the CR scaler carries `data.scaled: { "fromCr": "1/4", "toCr": "3" }`: the CR it was first written at and the CR it is now.

A campaign's own creatures use the same shape in `campaigns/<slug>/creatures/<id>.json`: `sourceId = "campaign:<slug>"` (a file copied in from another campaign takes its folder's source id when read), ids `creature:<kind>:<ulid>`, and `basedOn` when made from another record. The folder is one virtual source of kind `campaign` to the index, shown as "This campaign" only while that campaign is open and never grouped by key with Library records.

Both folders are virtual sources: the index treats each as one source whose hash follows its files' names and modification times.

### 5.4 Campaign folder

`campaigns/<slug>/` holds:

| Path                                  | Contents                                                                                       |
| ------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `campaign.json`                       | The campaign: name, slug (the folder's name wins: a folder renamed in the file manager is read with its new name, written into the file at the next save), preferred edition, active adventure, and `settings` (player-window overlays, token style, HP display, the summon list, what is shared with players, and Player Character Content: `characterContent` with `mode`, an Only these books list of `{ kind, key, name }`, `letPlayersAsk` and `approveAutomatically`, absent until set, ADR 0086); optional `cover`, its card picture, and `archived`, set by Archive on its card (`DESIGN.md` §6.3) |
| `pcs/<id>.json`                       | PC cards; `character` is the id of the player's character the card is for, in the player's Library (ADR 0093), which pairs the card and the character; `left` (`{ at, by: player | gm }`, ADR 0093) marks a card that left the campaign, out of the party, the table, the tracker, encounters and maps, kept under Left the campaign until Bring back or Delete; `currentHp` and `tempHp` carry over between fights, absent means full; `playerSheet` (`{ character, from, sharedAt }`) is the sheet a player's Trifold last shared, read-only (ADR 0078); `approvals` (`[{ id, answer: approved \| declined, auto?, at }]`, by rules check finding id) are the GM's answers to that sheet's findings (ADR 0086) |
| `npcs/<id>.json`                      | NPCs: optional stat block (`recordRef`), portrait, role, location, notes, alive or dead, HP from their last fight, and `companionOf` (the PC id an NPC companion belongs to) |
| `encounters/<id>.json`                | Encounters: combatant templates, the live fight in `state` (autosaved, null between fights) and `results` with each finished fight's log |
| `adventures/<id>.json`                | Adventures                                                                                     |
| `notes/<id>.json`                     | Notes and note folders (`kind: "note" \| "folder"`, `parentId`, `order`); body in markdown     |
| `scenes/<id>.json`                    | Scenes: folder, title, image, map or blank grid, with tokens, grid, entry markers, fog and the player camera |
| `counters/<id>.json`                  | The Counters tool's counters                                                                    |
| `timers/<id>.json`                    | The Timers tool's timers; definitions only, every timer is idle after a restart                |
| `pinnedRolls/<id>.json`               | Rolls pinned from the roll log                                                                  |
| `sessions/<id>.json`                  | The session log (below)                                                                         |
| `creatures/<id>.json`                 | The campaign's own creatures (§5.3)                                                             |
| `images/<id>.<ext>`                   | Scene art as imported (PNG or JPG), with `images/<id>.display.jpg` beside it: a JPEG copy for the player window, long edge at most 4096 px. Also a note's pictures, each one file, long edge at most 2048 px (PNG when it has transparency, else JPEG), which the note's markdown names by this path (`![alt](images/<id>.jpg)`) |
| `tokens/<id>.png`                     | Art for one token, and PC and NPC portraits, fitted inside 512 × 512; a PC portrait from a player's character picture (ADR 0101) may be `.webp` or `.jpg`, as the player's Trifold sent it |
|                                       | Files in `images/`, `tokens/` and `messages/pictures/` that nothing in the campaign names are removed when it opens, once they are a day old and only when Trifold gave the name (ADR 0100) |
| `players.json`                        | The table server's devices and claims (below)                                                   |
| `sheet-notices.json`                  | What players changed on their PCs, for the GM to read (below)                                   |
| `messages/<id>.json`                  | One conversation between the GM and one or more PCs (ADR 0103, below); left out of campaign export |
| `messages/pictures/<ulid>.<ext>`      | A picture sent in a message (ADR 0103): PNG, JPEG or WebP, named by Trifold; left out of campaign export; swept with the others when no message names it (ADR 0100) |

A folder appears when its first file is written, so a campaign may lack any of them. Each entity file is one object; the Zod schemas in `packages/schema/src/campaign.ts` give every field.

**Messages (`messages/<id>.json`, ADR 0103):** written only by the main process, at version 6 (`Conversation` in `packages/schema/src/messages.ts`; 2 added pictures, 3 rolls, 4 records and handouts and 5 items, each with an identity migration; 6 keeps attachments apart, ADR 0105): `id`, `kind` (`direct`, a PC's own conversation with the GM, one member and at most one per PC; or `group`), `title` (a group's, optional, up to 80 characters), `members` (PC card ids, 1 to 20; the GM is always in it), `startedBy` (`gm` or a PC id), `createdAt`, `messages[]` oldest first, each `{ id (a ULID), at, from (gm or a PC id), deviceLabel?, text? (up to 2000 characters), attachment? }`, with text, an attachment or both; a picture's attachment is `{ kind: 'picture', path (under `messages/pictures/`), width?, height? }`, and a roll's `{ kind: 'roll', by (who rolled, by name), label (up to 120 characters), expression, total, faces, outcome? (`crit` or `fumble`), made (`table`, made on the GM's machine, or `private`, a player's own roll shared) }`; a record's `{ kind: 'record', record }`, the whole compendium record as it was sent (a record's own schema, its `basedOn` left out); and a handout's `{ kind: 'handout', title (up to 200 characters), body (the note's Markdown as it was sent, up to 60,000 characters, its pictures named `picture:0`, `picture:1`…), pictures[] (up to 20, each `{ path? (under `messages/pictures/`), width?, height? }`) }`; and an item's `{ kind: 'item', name (up to 120 characters), quantity (1 to 9999), record? (the GM's compendium item as it was given), ref? (the compendium link a sheet keeps), attunement?, uses?, armor? (what the giver's sheet knew), from? ({ characterId, itemId }: the giver's sheet and row, for a player's), state (`offered`, `taken` or `returned`), taken? ({ by, at, characterId? }: who took it, and the character whose sheet it went to), returnedAt? }`, the one message that changes after it is written; and `read`, the last message id each side has read (`gm` and each member PC). From version 6 (ADR 0105) a record, a handout's text and an item's record copy are written once, when the message is, to `messages/attachments/<conversation id>/<message id>.json` (`{ schemaVersion: 1, record? , body? }`, `MessageAttachmentFile`), before the conversation that names them; the conversation keeps `{ kind: 'record', apart: true, name, recordKind, key }` for a record, a handout's title and pictures with `apart: true`, and an item's every field but `record` with `apart: true`. A version 5 file is moved to this shape when its campaign's conversations are opened, files first. A campaign's attachment files and message pictures are kept within 256 MB: over it, the oldest go until they come to 80% of it, never one under 30 days old, in a conversation's latest 200 messages, or an offered item's record copy. A message that lost its attachment keeps its text with a line saying what it held and when it was removed; an item loses only its `record` (ADR 0105). What is described above is the message as the app and the table see it, put back together from both files. A damaged file is set aside as any other is. A message in it that no longer reads (written by a newer Trifold, or holding a record under an older schema) does not take the conversation with it: it is kept as it was in `<id>.json.unread-<time>` beside the file, and the conversation is written again with a message saying so in its place, from the same speaker at the same time (one without a readable id, time and speaker is only kept aside). A conversation is checked against its schema before it is written, so a message that would not read back is refused when it is sent. A player's Trifold reads what a table sends one message at a time the same way: a message it cannot read shows as "This message needs a newer Trifold to show.", a conversation it cannot read is left out of the list, and the log says so once.

**Session log:** a session is `{ title, recap (markdown), events[], startedAt, lastActivityAt }`. Each event has its time `at` and is a `fight` (`encounterId`, `name`, `xp`, `rounds`, `casualties[]`, `pcs`), a `scene` (`sceneId`, `title`) or a `death` (`npcId`, `name`).

**Table server (`players.json`):** written only by the main process, so the console's saves of PC cards and NPCs never erase a claim. It holds `devices[]` (`deviceId`, `tokenHash` as SHA-256 hex, `label`, `lastSeen`; the device token itself never touches disk), `claims[]` (`creatureKind` `pc` or `npc`, `creatureId`, `deviceId`, `claimedAt`, and `pinHash` as scrypt `salt:hash` in PIN mode), `reclaimMode` (`open`, `pin` or `approval`), `movement` locks (`all`, and `creatures` as `kind:id`) `summoning` (`mode` `on`, `approval` or `off`, and a `cap` per character) and `rollsShared` (players see each other's table rolls, true when absent; ADR 0099). PC cards and NPCs carry `playerControllable` (absent means offered to players). A creature a player summons is a token with a `summon` block: its owner, HP, AC, initiative, expiry round, concentration, and whether it persists after the fight. See [`PLAYER-CONNECTOR.md`](PLAYER-CONNECTOR.md). A `players.json` from before ADR 0093 may carry `sheets.autoAccept`; it is dropped on the next save.

**Players' changes (`sheet-notices.json`, ADR 0093):** written only by the main process, at version 1 (`SheetNoticesFile` in `packages/schema/src/sync.ts`). `notices[]`, at most 100, each `{ id, at, pcId, name, from, event?, changes[], conflicts[], offer? }`: `event` is `added` for a card made for (or given back to) a character a player brought, whose one change line is its class, AC and HP, and `left` when the player took the character out of the campaign; `changes` are lines already written to the PC card ("Level 4 → 5"), `conflicts` are values the player's sheet and the card both changed while apart, `{ field, label, sheet, card, picked? }`, with `picked` `sheet` or `card` once the GM has chosen, and `offer` is the sheet's values the sheet side of a pick comes from. Got it takes a notice away once every conflict in it is picked.

**Scene coordinates:** token positions are in grid units (floats) relative to the grid origin (`grid.offsetX`/`offsetY`, in image pixels). Pixel position = `offset + coord × cellPx`. `footprint` is in cells (1–4).

**Fog of war:** a map or blank-grid scene may carry `fog: { enabled, shapes[] }`; absent means no fog. Shapes are in map pixels (not grid units) and apply in order over a fog that starts whole. Each is `{ id, mode: "reveal" | "hide", kind }` with `kind: "rect"` and `x, y, w, h`; `kind: "poly"` and `points` as a flat `[x0, y0, x1, y1, …]` (at least three corners); or `kind: "all"` for the whole map. A point is visible when the last shape covering it reveals it. Reveal all and Hide all drop the shapes before them. `enabled: false` keeps the shapes and shows the whole map. A token is under fog when its centre is.

**Note templates** are Library-level: `templates/notes/<id>.json` holds `{ schemaVersion: 1, id, name, body (markdown), createdAt, updatedAt }`. When the folder is missing it is created with one "Session prep" template; once it exists, deleting every template leaves it empty.

**Creature art** is Library-level too: `art/<kind>/<key>.png`, one PNG per compendium creature by its key, so every source and edition of a creature shares it, fitted inside 512 × 512. A token shows its own `art` first, then a PC's or NPC's `portrait` (for an NPC without one, its stat block's art), then its creature's art, then a generated glyph (§6).

**Campaign exports** (`.trifold-campaign`) are zips: `manifest.json` (`kind: "campaign"`, app version, Library and campaign schema versions, counts and the export options, and from ADR 0086 the campaign's `characterContent` and its shared books as `sharedBooks` with keys and names), the campaign folder under `campaign/` (entity files, `images/`, `tokens/`, `creatures/`), the homebrew records it uses under `homebrew/`, and optionally `layout.json` (the campaign's console layout). Records from imported sources are never included; the campaign refers to them by key. A file made by a newer Trifold is refused. An entry inside an accepted export that does not read (damaged, or from a newer schema than this build) is left out, and the import's message counts it. A homebrew file this Library has but cannot read is kept as it is, never replaced by the export's copy.

### 5.5 Music

`music/library.json` is `{ folders: [path], tracks: Track[], lastScanAt }`; `music/playlists/<id>.json` is a playlist (`name`, `trackIds`, `shuffle`, `loop`, optional `crossfadeSec`). Paths are absolute, and audio files are referenced in place, never copied. A track stores its title, artist, album, `durationSec`, `sizeBytes`, `gainDb` (to the −16 LUFS target, null until measured), `tags`, an optional `loop` and its `kind`.

A rescan relinks a renamed or moved file to its track (same `sizeBytes` and length; tracks without a stored size match on length within the same folder; ambiguous matches are left alone), so tags, gain and playlist membership follow the file. A track whose file is gone from a readable folder is removed, along with its playlist entries. When a folder cannot be read at all (an unplugged drive), its tracks stay listed as unavailable.

Kind (`music`, `ambience`, `sfx`) is edited as a tag: the first kind word among the tags (`ambience`/`ambiance`/`ambient`, `effect`/`effects`/`sfx`, `music`) sets `kind`, and a track with none is music.

### 5.6 Index (`index.sqlite`)

Derived, and rebuildable from the files at any time. Tables: `sources(id, name, kind, enabled, file_hash, record_count, campaigns, priority)`, `records(id, kind, key, name, display_name, source_id, edition, cr, cr_num, type, subtype, size, environment, is_npc, level, type_code, rarity, book_key, book, starred, book_off, chosen, json)`, `records_fts(id UNINDEXED, name, text)` (FTS5) and `meta` (see `apps/desktop/src/main/index/IndexDb.ts` for the exact DDL). `campaigns` is `Source.campaignIds` as a JSON array, NULL for every campaign; `priority` follows the default source order (ADR 0027). `subtype` is a monster's type tag (`goblinoid`), which compendium rows carry for the token glyph (§6). `book_key` and `book` are the record's book (ADR 0061): `bookKey` of its `sourceBook`, and the name, both empty when it names none. `starred` and `book_off` copy `library.json`'s `books`, and `chosen` its `duplicateChoices` (ADR 0063); all three are set after every sync, import and re-parse. A book that is off is left out of every query. Which copy of a record answers: the chosen copy, homebrew, a starred book, imported files, the 2024 SRD, the legacy SRD.

On each sync, a source is re-read when its `fileHash`, enabled flag or name differs from its index row, and rows for sources that no longer exist are dropped. Homebrew and campaign creatures are virtual sources whose hash follows their files. When the index layout version stored in `meta` differs from the app's, the tables are dropped and rebuilt; `library.json` records the same version in `indexVersion`. Campaign entities other than creatures are not indexed; they load from their JSON files.

### 5.7 `characters/<id>.json`

A player's character (docs/PLAYER-MODE.md, Part 3; ADR 0068), schema `Character` in `packages/schema/src/character.ts`, file kind `character` at version 5 (version 4 adds a class's and a spell's casting fields and `pactSlots.used` below, and version 5 the sheet's `story`; nothing else changes). Characters belong to the Library; a joined campaign pairs them with the PCs it holds by id (`joined.json`'s `sheets`, ADR 0091). An optional `campaign` (`{ campaignId, name }`, ADR 0091; `builtFor` before version 3, ADR 0086) names the one campaign the character is in, the GM's own or a joined one, and many characters can name the same one. It is set by New character's For which campaign?, by pairing the character with a PC at a joined campaign's table, or by hand, and the name is kept for a campaign left or deleted. A pairing wins: listing the characters moves one paired in a joined campaign to that campaign. Its Player Character Content is what the builder, Level up and the rules check read. Absent, the character reads the whole Library. Optional `dead` and `archived` are the player's own marks (ADR 0091). `campaign`, `dead`, `archived`, `notes`, `build` and `portrait` are never shared with a GM.

```json
{
  "schemaVersion": 4,
  "id": "01J…",
  "name": "Aria",
  "kind": "trifold",
  "edition": "2024",
  "sheetUrl": "https://…",
  "numbers": { "classText": "", "level": 1, "maxHp": 10, "ac": 10, "initiativeBonus": 0, "speed": 30,
               "passives": { "perception": 10, "insight": 10, "investigation": 10 }, "saves": {} },
  "sheet": {
    "species": "", "background": "", "classes": [{ "name": "Rogue", "subclass": "", "level": 3 }],
    "abilities": { "str": 10, "dex": 16, "con": 12, "int": 13, "wis": 10, "cha": 14 },
    "saves": ["dex", "int"], "skills": { "stealth": "expertise" }, "otherProficiencies": "",
    "maxHp": 21, "armor": { "kind": "light", "base": 11, "shield": false, "bonus": 0 }, "speed": 30,
    "spellcastingAbility": null, "slots": [], "attacks": [], "features": [], "spells": [], "equipment": [], "gp": 0,
    "overrides": { "ac": 15 }
  },
  "notes": "",
  "createdAt": "…",
  "updatedAt": "…"
}
```

`kind` is `external` (the sheet is kept elsewhere: `numbers` holds the table numbers as entered, and `sheet` is absent) or `trifold` (`sheet` holds the sheet, and the table numbers are worked out from it by `tableNumbers` in `packages/rules/src/character/`; `numbers` is left as it was). `overrides` holds numbers set by hand over what the sheet works out, by key (`ac`, `initiative`, `save.dex`, `skill.stealth`, …). `kept`, optional, lists the rules check's findings the player keeps as they are (ADR 0085), by finding id (`save.wis`, `hp.30.24`, `missing.fighter.action-surge`); an id carries the numbers it is about, so a finding that changes shows again. A sheet's attacks, features, spells and items may carry `ref: { kind, key, name }`, a compendium record by kind and key with its name kept for when the record is gone; a ref may also carry `from: { origin, book? }` (ADR 0086), where the record was found: `srd`, `shared` (a joined campaign's shared content), `own` (the player's imported book) or `homebrew`, with the book's name. A class row may carry `subclassRef`, the subclass's record, set where it is picked, and `spellcastingAbility`, the ability that class casts with on a character with several casting classes (ADR 0085 item 6; absent, the sheet's `spellcastingAbility`). A spell may carry `class`, the class row's name it is cast as, with that class's ability; absent, the sheet's. `gp` is the character's gold pieces and `coins: { cp, sp, ep, pp }` its other coins (a sheet made before `coins` kept every coin in `gp`, as gold), and `slots` its spell slots by slot level, 1st first. An item may also carry, all optional (docs/CHARACTER-SHEET.md, ADR 0081): `equipped`; `attuned`; `attunement` (it needs attunement, as its record says); `place` (where it is kept, a name the player gives; absent means on the character); `uses: { max, used, reset }` for charges, `reset` `short`, `long` or `dawn`; and `armor: { kind, base }`, what it adds to AC when worn (`kind` `light`, `medium`, `heavy` or `shield`), copied from its record when it is first equipped or unequipped. AC follows the equipped body armour and shield once the sheet knows an item of that kind, and the sheet's `armor` setting until then (`armourWorn`). A sheet may have `concentrating: { name, spellId, ref }`, the spell being concentrated on (ADR 0083). A sheet may have `status` (ADR 0090), what has happened to the character in play: `currentHp` (absent means full), `tempHp`, `conditions` (`{ id, name, level? }`, a level for exhaustion), `deathSaves: { successes, failures }` (at 0 HP only) and `changedAway`, set when it was changed on the Library sheet since a Trifold table last set it; such a status is offered to the next table with the sheet's numbers, and while the character is at a table the status follows it. A sheet may have `story` (version 5, docs/CHARACTER-SHEET.md item 25): `personality`, `ideals`, `bonds`, `flaws`, `appearance`, `backstory` and `allies`, each an optional text the player writes; it is on the sheet, so a shared sheet carries it to the GM, where the character's `notes` never go. A sheet may also have `defenses: { resist, immune, vulnerable, conditionImmune }` (lists of names), `senses: { darkvision, blindsight, tremorsense, truesight }` and `speeds: { fly, swim, climb, burrow }` (feet). `sheetUrl` is an `http` or `https` address only. A character made by the guided builder (docs/BUILDER.md) also has `build`: the edition, the class, background and species by `ref`, the size, the ability method, the scores before the background's increase, the increase (`{plus2, plus1}` or `{all}`; absent from a 2014 build, which has `race2014: { subrace, chosen }`, the subrace and the +1s placed), the class skills picked, the hit points gained at each later level, the subclass once picked, and each ability score improvement or feat taken (`improvements`, by level); Level up follows it. A build may also have `classes` (the classes taken after the starting one, each `{ class, subclass? }`), `levelClasses` (the class key of each later level, in the same order as the hit points gained, once a character has several classes), `picks` (the options picked for a class's choice features, each `{ level, feature, option }`) and `asImported` (`{ level, maxHp }`, ADR 0085: where the log starts that Level up builds from a sheet imported or made by hand; such a build has no background, species or scores of its own). A sheet may have `hpLog: { base: { levels, hp }, rolls[] }` (ADR 0085), what the hit dice gave without Constitution or features, written by the builder and Level up (`base`, optional, is for levels whose dice are not known): with it, max HP is worked out and `maxHp` keeps the result; without it, max HP is `maxHp` as typed. A sheet's resources (ADR 0074), all optional: `slotsUsed` (spent, by slot level like `slots`), `slotsOnShortRest` (Pact Magic: every slot comes back on a short rest), `pactSlots: { level, count }` (the Pact Magic slots inside `slots` on a sheet whose slots also hold another class's, set by Level up: a short rest gives back up to `count` spent slots of that slot level and no others; absent when every slot is Pact Magic's and on a sheet with none; optional `used`, version 4, how many of the spent slots at that level are Pact Magic's, the Spells tab's own pool for them, read as the first spent when absent), `hitDiceUsed` (spent, by die size: `{ "8": 2 }`), `inspiration`, and on a feature `uses: { max, used, reset }` with `reset` `short` or `long`. A character may have `forms`: creature stat blocks pinned for a wild shape or another transformation, each `{ kind: 'monster', key, name }`, reference only. A character may have `portrait`, its picture: the Library path of a PNG under `characters/portraits/`, named by an id of its own, fitted to 512 px and never shared between two characters. A character exported from the Library is this same JSON, with the picture inline as a `data:image/png;base64,` URL that is written back to a file on import; importing one whose id is taken gives it a new id.

### 5.8 Character sheet PDFs (Import from PDF)

Read, never written (ADR 0073). Main takes every page's widget annotations with pdf.js, whether or not the PDF has a form dictionary, as `{ page, name, kind, value, checked, rect }`, and `readPdfSheet` (`packages/importers/src/pdfSheet/`) turns them into a sheet, warnings and a layout, or a problem (`noFields`, `unknownLayout`, `empty`). Field names match with case and runs of spaces ignored; the first filled field of a name wins, as headers repeat on every page.

| Sheet field | Field names |
| --- | --- |
| Name, class line, species, background | `CharacterName`; `CLASS  LEVEL` or `ClassLevel`; `RACE`/`Race `/`Species`; `BACKGROUND` |
| Ability scores | `STR` and `STRmod` (… `CHA` and `CHamod`), or `StrDropdown` ("14: +2") |
| Proficiency bonus, AC, initiative, speed, max HP | `ProfBonus`; `AC`; `Init`/`Initiative`/`InitiativeBonus`; `Speed`/`Speeds` (first number); `MaxHP`/`HPMax` |
| Saves and skills | `ST Strength` …; `Acrobatics`, `Animal`, … `SleightofHand`, `Stealth`, `Survival` |
| Proficiency marks | `ConProf`, `AcrobaticsProf` … (`•`/`P` proficient, `E` expertise, `H` half), or the check box (`Check Box 11` …) left of the value on its line |
| Passives | `Passive1`/`2`/`3` (perception, insight, investigation) in the export; `Passive` (perception) otherwise |
| Spellcasting | `spellCastingAbility0` or `SpellcastingAbility 2` (first ability of "INT / CHA"); `spellSaveDC0`/`SpellSaveDC  2`; `spellAtkBonus0`/`SpellAtkBonus 2` |
| Spells and slots | `spellName0` … under `spellHeader0` … ("=== 1st LEVEL ===", with `spellSlotHeader0` "4 Slots OOOO"), prepared when `spellPrepared0` is `P`; or `Spells 1014` … under `SlotsTotal 19` … (19 is 1st level), prepared by the check box beside it |
| Attacks | `Wpn Name`, `Wpn Name 2` … with `Wpn1 AtkBonus` and `Wpn1 Damage` |
| Features | `FeaturesTraits1` … as "=== CLASS FEATURES ===" sections of "* Name • source" entries; or `Features and Traits` free text, a feature per line (or per paragraph, named by its first line, when lines are long) |
| Equipment, coins | `Eq Name0`/`Eq Qty0` …, or `Equipment` free text split on commas and lines (not inside brackets, "2 daggers" is 2); `GP` into `gp`, and `PP`, `EP`, `SP`, `CP` into `coins`, each as itself |
| Other proficiencies, story, notes | `ProficienciesLang`; personality traits, ideals, bonds, flaws, appearance, backstory and allies into the sheet's `story`; alignment, faith, age, size, height, weight, eyes, skin and hair into the character's notes |

**The official 2024 sheet** is told by `Text1`, `Text106.0` and `Check Box252.0` together, and its generic names are translated first (`packages/importers/src/pdfSheet/sheet2024.ts`): `Text1` name, `Text6` background, `Text7` class, `Text8` species, `Text9` subclass and `Text11` level (joined as "Cleric 5 (Life Domain)"), `Text13` AC, `Text16` max HP, `Text19` proficiency bonus, `Text26` initiative, `Text27` speed, `Text29` passive Perception; scores `Text63`–`Text68` (INT, STR, WIS, DEX, CON, CHA) and modifiers `Text20`–`Text25`; saves and skills `Text69`–`Text92` with their check boxes; six weapon rows from `Text30`; `Text54`/`Text55` class features, `Text57` species traits and `Text58` feats, a feature per line ("Name: text" when the text is long; an all-capitals line heads the lines after it); spell rows `Text105.n` (level) and `Text106.n` (name), all prepared; slot totals `Text112`–`Text120`; `Text111` spellcasting ability, `Text94` save DC, `Text95` attack; armour training boxes, `Text59` weapons, `Text60` tools and `Text98` languages into other proficiencies; `Text99` equipment with the attuned items `Text101`–`Text103`; `Text226` and `Text267`–`Text270` coins; `Text96` appearance, `Text97` backstory and `Text100` alignment into notes.

Conventions:

- **Score or modifier by value.** A plain number from 1 to 30 is the score and a signed one the modifier, whichever field holds it (the 2014 sheet prints its big box for the modifier and apps fill it both ways); two plain numbers are told apart by mod = ⌊(score − 10) / 2⌋. Minus signs may be `-`, `−` or `–`.
- **Class lines** read "Wizard 3 / Cleric 2", "Cleric 2 (Life)", "Fighter (Champion) 3" and "Rogue LVL 4"; a line that does not read is a warning.
- **Marks by position.** A check box or a mark letter counts for a save or skill when it is on the same line (centres within 4 pt) and ends at most 20 pt left of the value. A check box cannot say expertise: a skill whose number is the modifier plus twice the proficiency bonus is expertise. `H` (half proficiency) is not proficiency; its number is kept as an override.
- **Spell levels by position.** A spell takes the level of the nearest header or slot box above it that overlaps its column. In the export a level runs onto the next page; on the 2014 sheet a spell with no box above it is a cantrip. A trailing `[R]` is dropped, and a spell listed twice at one level is kept once.
- **Overrides.** Proficiency bonus, AC, initiative, passives, saves, skills, spell save DC and spell attack are kept as overrides where the page's number differs from what the sheet works out.
- **Other proficiencies under headings.** Some exports write `ProficienciesLang` as a heading line (`=== ARMOR ===`) over each list, with a blank line between groups, and turn a weapon's name round (`Crossbow, Hand`). Import rewrites it as Trifold writes the field, one line per group (`Weapons: Hand Crossbow, …`): a lone `Hand`, `Heavy`, `Light` or `War` after a one-word weapon goes in front of it (`normalizeProficiencyText`). A sheet imported before this is read the same way when shown.
- **Attacks** with a save DC instead of a bonus ("DC 15 DEX") keep it after the damage: "2d8 Radiant (DC 15 DEX)".
- **Edition** is 2024 on the 2024 sheet or when any field mentions 2024; otherwise 2014. The player can change it in the preview.
- **A blank template** (no name, class or hit points, whatever its defaults) is `empty`; `--` and similar placeholders count as blank.
- **Links.** Main then sets `ref` on what the compendium has, by `normalizeKey` of the name: spells, feats (any feature), species, background and classes, where a bracket is a note ("Mage Hand (Tome)"). An item keeps its bracketed words in the key ("Potion of Healing (Greater)" is not the plain potion) unless they only count or measure ("Rations (1 day)"). The highest-priority version wins; a name with no match stays unlinked.

### 5.9 Joined campaigns and player packs

`joined/<campaignId>/` is a campaign this Library plays in ([`PLAYER-MODE.md`](PLAYER-MODE.md)), in a folder named by the GM's campaign id. It points at the GM's table and is never a copy of the GM's campaign. It holds:

| Path | Contents |
| --- | --- |
| `joined.json` | Schema `JoinedCampaign` in `packages/schema/src/joined.ts`, at version 3: `campaignId`, `campaignName`, `displayName` (the name the GM's device list shows), `addresses` (table addresses that worked, most recent first), `deviceToken` (the claim the GM's table gave this Library; optional), `sheets` (pairings, ADR 0091: `{ pcId, characterId, synced }`, which character of §5.7 is the sheet for which PC held, and `synced` (ADR 0093), what the sheet and the PC card last showed in step, `{ sheet, card }`, each `{ name, numbers, sheetUrl?, status }`, or null until the first time; at most one per PC and per character; one with `pcId` null is a character of this campaign waiting for its card (ADR 0093), and there may be several, each paired with the card whose `character` names it (a table from before ADR 0093 pairs the first with the next PC held); `leaving: true` marks one with a PC the player took out of the campaign, until the table answers `removed`; `pictureSent` (ADR 0101), optional, the path of the character's picture last sent for that PC, kept while the same character stays with the same PC, and `pictureFor`, optional, on a pairing waiting again (Switch character, then brought back), the PC it was sent for, so the same card given back keeps `pictureSent` (no version bump for either: an older build that drops them only sends the picture again); version 1's `characterId` and `sheetAnswered` became that one, and version 2's `answered` became `synced: null`), `notices` (ADR 0093: what the GM changed on the player's characters, shaped as in `sheet-notices.json` with `from` empty, at most 100; `event: removed` when the GM took one out of the campaign), `joinedAt`, `lastLiveAt`, `openedAt`, and the campaign's `preferredEdition`, `allowLegacy` and `characterContent` as its table or player pack last said (ADR 0086; absent until one says), and `archived`, optional, set by Archive on its card in this Library (`DESIGN.md` §6.3; no version bump: an older build that drops it only shows the campaign again) |
| `notes/<id>.json` | The player's own notes: the campaign folder's note schema (§5.4), flat, with no folders |
| `pinnedRolls/<id>.json` | The player's pinned rolls, as in a campaign folder |
| `messages.json` | Schema `JoinedMessages` in `packages/schema/src/messages.ts`, at version 5 (ADR 0103; 2 added pictures, 3 rolls, 4 records and handouts, 5 items): the player's conversations as the GM's table last sent them, `party` (the campaign's PCs, `{ id, name }`) and `list` (each conversation as the table sends it: its latest 200 messages, `more` when older ones are kept, and only this player's PCs' read marks), so they can be read with the table down. Replaced from the table at each connection; the GM's files are the record |
| `handoffs.json` | Schema `JoinedHandoffs` in `packages/schema/src/messages.ts`, at version 1 (ADR 0103): `done`, what this Library did to its own characters' sheets for items given in messages, `<message id>:in` for an item taken onto a sheet and `<message id>:out` for one given away, so neither is done twice; the latest 2,000 are kept. Written only here; never sent |
| `shared/source.json`, `shared/records.jsonl` | What the GM shared with the players (ADR 0060): one read-only source of kind `shared`, in the same two files as an imported source (§5.1, §5.2) |

**Player packs** (`.trifold-players`, ADR 0064) are zips a GM hands out before the first session: `manifest.json` (`kind: "trifold-players"`, `version: 1`, `campaignId`, `campaignName`, `preferredEdition`, `allowLegacy`, `characterContent`, `createdAt`, the shared content's `hash`, the `records` count, `sourcesNotIncluded` by name, and `appVersion`) and `records.jsonl`, the shared records one per line. Opening one joins its campaign if this Library has not, and writes the records, each checked first, to `shared/`.

---

## 6. Token art mapping tables (`resources/icons/mapping.json`)

Five tables map words to game-icons names for creature tokens (schema `IconTables` in `packages/schema/src/icons.ts`; matching in `glyphForCreature`, `packages/rules/src/art/glyph.ts`). An excerpt:

```json
{
  "creatureType": { "undead": "skull", "fiend": "devil-mask", "humanoid": "cowled", "…": "…" },
  "typeTags": { "goblinoid": "goblin-head", "demon": "daemon-skull", "shapechanger": "double-face-mask", "…": "…" },
  "nameKeywords": { "goblin": "goblin-head", "shark": "shark-jaws", "animated armor": "armor-vest", "…": "…" },
  "roleKeywords": { "warrior": "swordman", "captain": "captain-hat-profile", "swarm": "insect-jaws", "…": "…" },
  "synonyms": { "ghoul": "zombie", "wraith": "ghost", "pit fiend": "devil", "young": "", "ancient": "", "…": "…" }
}
```

- `creatureType` is keyed by the lowercase creature type. Its icon is the **generic icon**: a creature that reaches it matched nothing more particular, and Library › Images marks it.
- `typeTags` is keyed by the words of the tag in a type's brackets, any case: `goblinoid` in `humanoid (goblinoid)`. The importers keep the tag as the monster's `subtype` (§2.2); callers put it back in brackets with `creatureTypeText(type, subtype)` and pass the whole string. A tag can list several words (`human, shapechanger`); any one in the table counts. The SRD 5.2.1 snapshot has no tags; the SRD 5.1 snapshot has Open5e's group name there (`Demons`, `Dragons, Chromatic`, `Lycanthropes`), which reads the same way, plurals included.
- `nameKeywords` holds creature words (species, monsters, animals) and `roleKeywords` role and occupation words (`warrior`, `hunter`, `priest`, `swarm`). Keys of both are lowercase words or phrases matched as whole words in the name, plural `s`/`es` allowed, longest first; of two keys the same length, the one further right in the name wins (`Warhorse Skeleton` is a skeleton).
- `synonyms` rewrites words before a second keyword pass: `"ghoul": "zombie"` replaces the word, and an empty value removes it (`"young": ""`), so `Young Red Dragon` can still match.

Matching order: name keywords, then name keywords after synonyms, then the type's tag in `typeTags`, then role keywords (in the name, then after synonyms), then `creatureType`. A creature word always beats a role word, whatever their lengths: `Goblin Warrior` is a goblin, `Hunter Shark` a shark and `Swarm of Bats` a bat, while `Swarm of Insects` keeps the insect and a swarm of something unknown falls to `swarm`. The tag comes before roles because it names the creature, and a role only its job. The monster's `<ancestry>` label (§2.2) is not read. Only creature tokens get a glyph this way: one placed from a compendium monster, a campaign NPC, an encounter's fight on the map or a summon (through the renderer's `iconStore`), and the bundled sample's fights (`buildSample.ts`, at build time). Library › Images previews the same glyph on rows without art, and logs no misses. A marker token uses `position-marker` without the tables; PC tokens get no glyph, and items and spells have no icon. Custom art and portraits always come first (§5.4, ADR 0033); with no glyph, or with the plain token style, a token shows initials. A match must also be in the fetched icon set; creatures that match nothing, or match a name the set lacks, are logged to `Library/logs/icon-misses.txt` so the tables can grow.

Every icon name must exist in the fetched set: `pnpm verify:mapping` (run by `pnpm fetch:content`) fails on a missing name.
