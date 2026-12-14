import { z } from 'zod';
import { Ability, IsoDateTime, RecordKind, SafeId } from './common';
import { isWebUrl } from './library';

/**
 * A player's character (docs/PLAYER-MODE.md, Part 3; ADR 0068): `Library/characters/<id>.json`.
 * Characters belong to the Library. Each may name the one campaign it is in (`campaign`, ADR
 * 0091), and many can name the same one; a joined campaign links one by id.
 *
 * Two kinds:
 * - **External**: the sheet is kept in another app. The file holds the table numbers the player
 *   enters, the numbers a GM's PC card takes, and a link to the sheet.
 * - **Trifold**: the sheet is here. Its table numbers are worked out from it
 *   (`@trifold/rules` character), each with an optional override.
 *
 * An External character can become a Trifold one, starting from its numbers; not the reverse.
 */
export const CHARACTER_SCHEMA_VERSION = 5;

const int = z.number().int();

/** The 18 skills, by key. Their abilities are in `@trifold/rules` (`SKILL_ABILITY`). */
export const Skill = z.enum([
  'acrobatics',
  'animalHandling',
  'arcana',
  'athletics',
  'deception',
  'history',
  'insight',
  'intimidation',
  'investigation',
  'medicine',
  'nature',
  'perception',
  'performance',
  'persuasion',
  'religion',
  'sleightOfHand',
  'stealth',
  'survival',
]);
export type Skill = z.infer<typeof Skill>;
/** The 18 skills in their usual (alphabetical) order. */
export const SKILLS: readonly Skill[] = Skill.options;

/** The rules a character is played under. */
export const CharacterEdition = z.enum(['2024', '2014']);
export type CharacterEdition = z.infer<typeof CharacterEdition>;

/**
 * Where an option on a sheet came from (ADR 0086): the bundled SRD, what the GM shared, the
 * player's own imported book, or homebrew; with the book's name where there is one. The rules
 * check reads it for options outside a campaign's Player Character Content.
 */
export const SheetRefFrom = z.object({
  origin: z.enum(['srd', 'shared', 'own', 'homebrew']),
  book: z.string().max(200).optional(),
});
export type SheetRefFrom = z.infer<typeof SheetRefFrom>;

/**
 * A compendium record a sheet names, by kind, key and name: it still reads by name when the
 * record is gone (shared content after leaving a campaign, a removed file), and resolves again
 * when a record with the same kind and key comes back.
 */
/**
 * Far longer than any record's key or name (the SRD's longest is 44 characters). A longer one is
 * cut, not refused: a sheet that names it still opens.
 */
const REF_TEXT_MAX = 500;
const refText = z
  .string()
  .min(1)
  .transform((s) => s.slice(0, REF_TEXT_MAX));

export const SheetRef = z.object({
  kind: RecordKind,
  key: refText,
  name: refText,
  from: SheetRefFrom.optional(),
});
export type SheetRef = z.infer<typeof SheetRef>;

/**
 * The numbers a GM's PC card takes from a character (PLAYER-MODE.md, Who owns what), field for
 * field, in the ranges the table accepts.
 */
export const TableNumbers = z.object({
  classText: z.string().max(80).default(''),
  level: int.min(1).max(20).default(1),
  maxHp: int.min(1).max(999).default(10),
  ac: int.min(0).max(40).default(10),
  initiativeBonus: int.min(-10).max(20).default(0),
  speed: int.min(0).max(200).default(30),
  passives: z
    .object({
      perception: int.min(1).max(40).default(10),
      insight: int.min(1).max(40).default(10),
      investigation: int.min(1).max(40).default(10),
    })
    .prefault({}),
  saves: z.partialRecord(Ability, int.min(-10).max(30)).default({}),
  spellSaveDc: int.min(1).max(40).optional(),
});
export type TableNumbers = z.infer<typeof TableNumbers>;

/** The range a number set by hand over the sheet's own (`Sheet.overrides`) may take. */
export const OVERRIDE_MIN = -20;
export const OVERRIDE_MAX = 999;

/** Numbers a Trifold sheet works out, each of which the player can override. */
export const DerivedKey = z.enum([
  'proficiencyBonus',
  'maxHp',
  'ac',
  'initiative',
  'speed',
  'passivePerception',
  'passiveInsight',
  'passiveInvestigation',
  'spellSaveDc',
  'spellAttack',
  'save.str',
  'save.dex',
  'save.con',
  'save.int',
  'save.wis',
  'save.cha',
  'skill.acrobatics',
  'skill.animalHandling',
  'skill.arcana',
  'skill.athletics',
  'skill.deception',
  'skill.history',
  'skill.insight',
  'skill.intimidation',
  'skill.investigation',
  'skill.medicine',
  'skill.nature',
  'skill.perception',
  'skill.performance',
  'skill.persuasion',
  'skill.religion',
  'skill.sleightOfHand',
  'skill.stealth',
  'skill.survival',
]);
export type DerivedKey = z.infer<typeof DerivedKey>;

const Id = z.string().min(1).max(64);

export const SheetClass = z.object({
  name: z.string().max(80).default(''),
  ref: SheetRef.optional(),
  subclass: z.string().max(80).default(''),
  /** The subclass's record, set where Level up picks it (ADR 0086), so a shared sheet names it. */
  subclassRef: SheetRef.optional(),
  level: int.min(1).max(20).default(1),
  /**
   * The ability this class casts its spells with (ADR 0085 item 6), on a character with several
   * casting classes; absent, the class casts with the sheet's `spellcastingAbility` if at all.
   */
  spellcastingAbility: Ability.optional(),
});
export type SheetClass = z.infer<typeof SheetClass>;

export const SheetAttack = z.object({
  id: Id,
  name: z.string().max(80).default(''),
  /** The ability the attack uses; `none` for a fixed bonus. */
  ability: z.union([Ability, z.literal('none')]).default('str'),
  proficient: z.boolean().default(true),
  /** A flat bonus on top, such as a magic weapon's. */
  bonus: int.min(-10).max(20).default(0),
  /** As written: `1d8 slashing`, `2d6+3 fire`. */
  damage: z.string().max(80).default(''),
  ref: SheetRef.optional(),
});
export type SheetAttack = z.infer<typeof SheetAttack>;

/** How many rows a sheet's lists hold; the editor's Add stops at these. */
export const SHEET_LIST_MAX = { attacks: 100, features: 300, spells: 500, equipment: 500 } as const;
/** The longest a feature's text and a character's notes may be; their boxes stop there. */
export const FEATURE_TEXT_MAX = 20_000;
export const CHARACTER_NOTES_MAX = 50_000;

export const SheetFeature = z.object({
  id: Id,
  name: z.string().max(120).default(''),
  /** Where it comes from, as the player writes it: Fighter 2, Elf, Alert. */
  from: z.string().max(80).default(''),
  text: z.string().max(FEATURE_TEXT_MAX).default(''),
  ref: SheetRef.optional(),
  /** Limited uses (ADR 0074): how many, how many are spent, and the rest that brings them back. */
  uses: z
    .object({
      max: int.min(1).max(99),
      used: int.min(0).max(99).default(0),
      reset: z.enum(['short', 'long']).default('long'),
    })
    .optional(),
});
export type SheetFeature = z.infer<typeof SheetFeature>;

export const SheetSpell = z.object({
  id: Id,
  name: z.string().max(120).default(''),
  level: int.min(0).max(9).default(0),
  prepared: z.boolean().default(false),
  ref: SheetRef.optional(),
  /**
   * The class it is prepared as, by the class row's name, on a character with several casting
   * classes (ADR 0085 item 6): it is cast with that class's ability. Absent, the sheet's.
   */
  class: z.string().max(80).optional(),
});
export type SheetSpell = z.infer<typeof SheetSpell>;

/**
 * What an item adds to AC when worn (docs/CHARACTER-SHEET.md, items 1 and 2): body armour by its
 * kind and base AC, or a shield and what it adds. Copied from the compendium record when the
 * item is first equipped or unequipped, so the sheet works AC out without reading the record.
 */
export const ItemArmor = z.object({
  kind: z.enum(['light', 'medium', 'heavy', 'shield']),
  base: int.min(0).max(30),
});
export type ItemArmor = z.infer<typeof ItemArmor>;

/** An item's charges: how many, how many are spent, and when they come back. */
export const ItemUses = z.object({
  max: int.min(1).max(99),
  used: int.min(0).max(99).default(0),
  /** A magic item's charges usually come back at dawn; a long rest brings them back too. */
  reset: z.enum(['short', 'long', 'dawn']).default('dawn'),
});
export type ItemUses = z.infer<typeof ItemUses>;

/**
 * A condition the character has away from a Trifold table (ADR 0090): the table's own shape for a
 * player's creature (`CreatureCondition`), its name and, for exhaustion, its level. Durations
 * only run in a fight, so none is kept.
 */
export const SheetCondition = z.object({
  id: z.string().min(1).max(40),
  name: z.string().min(1).max(60),
  level: int.min(1).max(6).optional(),
});
export type SheetCondition = z.infer<typeof SheetCondition>;

/**
 * What has happened to the character in play (ADR 0090): HP, temporary HP, conditions and death
 * saves. Played from the Library it is the sheet's own; while the character is at a Trifold
 * table it follows the table. Absent means full HP and nothing else, as for a character made
 * before it.
 */
export const SheetStatus = z.object({
  /** Absent means full: the sheet's max HP. */
  currentHp: int.min(0).max(999).optional(),
  tempHp: int.min(0).max(999).optional(),
  conditions: z.array(SheetCondition).max(30).optional(),
  /** Kept at 0 HP only. */
  deathSaves: z.object({ successes: int.min(0).max(3), failures: int.min(0).max(3) }).optional(),
  /**
   * Changed on the sheet since a Trifold table last set it: offered to the next table the
   * character joins (ADR 0071's offer), never written to one without the GM.
   */
  changedAway: z.boolean().optional(),
});
export type SheetStatus = z.infer<typeof SheetStatus>;

export const SheetItem = z.object({
  id: Id,
  name: z.string().max(120).default(''),
  quantity: int.min(0).max(9999).default(1),
  ref: SheetRef.optional(),
  /** Worn or held. Equipped armour and shields set AC once the sheet knows them (`armor`). */
  equipped: z.boolean().optional(),
  /** Attuned to the character; a character attunes to at most three items. */
  attuned: z.boolean().optional(),
  /** The item needs attunement, as its compendium record says. */
  attunement: z.boolean().optional(),
  /** Where it is kept: a name the player gives (Backpack, Mount, Home). Absent: on the character. */
  place: z.string().max(60).optional(),
  /** Charges, for a wand or a staff; pips on the sheet, refilled by rests. */
  uses: ItemUses.optional(),
  armor: ItemArmor.optional(),
});
export type SheetItem = z.infer<typeof SheetItem>;

/** What a Trifold character's sheet holds (PLAYER-MODE.md, Way 3). */
/**
 * Who the character is (docs/CHARACTER-SHEET.md, item 25), each written by the player and each
 * optional. It is on the sheet, so a shared sheet shows it to the GM (the private notes are the
 * character's `notes`).
 */
export const SheetStory = z.object({
  personality: z.string().max(10_000).optional(),
  ideals: z.string().max(10_000).optional(),
  bonds: z.string().max(10_000).optional(),
  flaws: z.string().max(10_000).optional(),
  appearance: z.string().max(10_000).optional(),
  backstory: z.string().max(50_000).optional(),
  allies: z.string().max(10_000).optional(),
});
export type SheetStory = z.infer<typeof SheetStory>;
/** The story's fields in the order the sheet shows them. */
export const SHEET_STORY_KEYS = [
  'personality',
  'ideals',
  'bonds',
  'flaws',
  'appearance',
  'backstory',
  'allies',
] as const satisfies readonly (keyof SheetStory)[];

export const Sheet = z.object({
  species: z.string().max(80).default(''),
  speciesRef: SheetRef.optional(),
  background: z.string().max(80).default(''),
  backgroundRef: SheetRef.optional(),
  classes: z.array(SheetClass).max(13).default([]),
  abilities: z
    .object({
      str: int.min(1).max(30).default(10),
      dex: int.min(1).max(30).default(10),
      con: int.min(1).max(30).default(10),
      int: int.min(1).max(30).default(10),
      wis: int.min(1).max(30).default(10),
      cha: int.min(1).max(30).default(10),
    })
    .prefault({}),
  /** The saving throws the character is proficient in. */
  // Each ability once: a sheet from a player's device cannot carry a long list of them.
  saves: z
    .array(Ability)
    .default([])
    .transform((saves) => [...new Set(saves)]),
  skills: z.partialRecord(Skill, z.enum(['proficient', 'expertise'])).default({}),
  /** Armour, weapon and tool proficiencies and languages, as the player writes them. */
  otherProficiencies: z.string().max(2000).default(''),
  /** Max HP as the sheet keeps it: typed, or the worked-out number when `hpLog` is set. */
  maxHp: int.min(1).max(999).default(10),
  /**
   * Max HP worked out (ADR 0085 §3): what the hit dice gave, without Constitution or features,
   * written by the builder and Level up. With it, max HP is these, plus the Constitution modifier
   * for each level, plus what features add, and `maxHp` keeps the result;
   * `overrides.maxHp` sets it by hand. Absent, max HP is `maxHp` as typed.
   */
  hpLog: z
    .object({
      /**
       * Levels whose dice are not known (the sheet's when Level up first ran on it): how many,
       * and their hit points less Constitution and features.
       */
      base: z.object({ levels: int.min(0).max(20), hp: int.min(-300).max(999) }).optional(),
      /** Each later level's die: the first level's maximum, then a roll or the fixed value. */
      rolls: z.array(int.min(1).max(20)).max(20).default([]),
    })
    .optional(),
  armor: z
    .object({
      /** Light adds Dex, medium adds up to +2, heavy none; none is 10 + Dex. */
      kind: z.enum(['none', 'light', 'medium', 'heavy']).default('none'),
      /** The armour's base AC; unused with none. */
      base: int.min(0).max(30).default(11),
      shield: z.boolean().default(false),
      /** Magic armour, a ring, a fighting style. */
      bonus: int.min(-10).max(10).default(0),
    })
    .prefault({}),
  speed: int.min(0).max(200).default(30),
  spellcastingAbility: Ability.nullable().default(null),
  /** Spell slots by slot level, 1st first (docs/BUILDER.md); empty for none. */
  slots: z.array(int.min(0).max(9)).max(9).default([]),
  /** Resources (ADR 0074): slots spent, by slot level like `slots`. */
  slotsUsed: z.array(int.min(0).max(9)).max(9).optional(),
  /** The slots come back on a short rest too (Pact Magic). */
  slotsOnShortRest: z.boolean().optional(),
  /**
   * The Pact Magic slots inside `slots`, on a sheet whose slots also hold another class's: a
   * short rest gives back only these. Absent when every slot is Pact Magic's (`slotsOnShortRest`
   * says so) and on a sheet with no Pact Magic. Set by Level up. `used` (version 4): how many of
   * the slots spent at that level are Pact Magic's, so the Spells tab shows them as their own
   * pool; absent, the first spent are taken to be (`pactPool`).
   */
  pactSlots: z
    .object({
      level: int.min(1).max(9),
      count: int.min(0).max(9),
      used: int.min(0).max(9).optional(),
    })
    .optional(),
  /** Hit dice spent, by die size ("8" for d8). */
  hitDiceUsed: z.partialRecord(z.enum(['6', '8', '10', '12']), int.min(0).max(20)).optional(),
  /** Heroic Inspiration. */
  inspiration: z.boolean().optional(),
  /**
   * The spell the character is concentrating on (docs/CHARACTER-SHEET.md, item 14): set by
   * casting a concentration spell, ended by hand, by another concentration spell or a long rest.
   */
  concentrating: z
    .object({
      name: z.string().max(120),
      spellId: Id.optional(),
      ref: SheetRef.optional(),
    })
    .optional(),
  /** HP, conditions and death saves in play (ADR 0090). */
  status: SheetStatus.optional(),
  attacks: z.array(SheetAttack).max(SHEET_LIST_MAX.attacks).default([]),
  features: z.array(SheetFeature).max(SHEET_LIST_MAX.features).default([]),
  spells: z.array(SheetSpell).max(SHEET_LIST_MAX.spells).default([]),
  equipment: z.array(SheetItem).max(SHEET_LIST_MAX.equipment).default([]),
  /**
   * Gold pieces (docs/BUILDER.md: an equipment option's gold goes here). A sheet made before
   * `coins` kept every coin here, as gold.
   */
  gp: z.number().min(0).max(10_000_000).default(0),
  /** The other coins, each a count. */
  coins: z
    .object({
      cp: z.number().min(0).max(10_000_000).default(0),
      sp: z.number().min(0).max(10_000_000).default(0),
      ep: z.number().min(0).max(10_000_000).default(0),
      pp: z.number().min(0).max(10_000_000).default(0),
    })
    .optional(),
  /** Damage types (and conditions) the character resists, ignores or takes extra from. */
  defenses: z
    .object({
      resist: z.array(z.string().max(40)).max(30).default([]),
      immune: z.array(z.string().max(40)).max(30).default([]),
      vulnerable: z.array(z.string().max(40)).max(30).default([]),
      conditionImmune: z.array(z.string().max(40)).max(30).default([]),
    })
    .optional(),
  /** Special senses, in feet. */
  senses: z
    .object({
      darkvision: int.min(0).max(1000).optional(),
      blindsight: int.min(0).max(1000).optional(),
      tremorsense: int.min(0).max(1000).optional(),
      truesight: int.min(0).max(1000).optional(),
    })
    .optional(),
  /** Speeds other than walking (`speed`), in feet. */
  speeds: z
    .object({
      fly: int.min(0).max(1000).optional(),
      swim: int.min(0).max(1000).optional(),
      climb: int.min(0).max(1000).optional(),
      burrow: int.min(0).max(1000).optional(),
    })
    .optional(),
  /** Personality, ideals, bonds, flaws, appearance, backstory and allies (character version 5). */
  story: SheetStory.optional(),
  /** Numbers the player set by hand over what the sheet works out. */
  overrides: z.partialRecord(DerivedKey, int.min(OVERRIDE_MIN).max(OVERRIDE_MAX)).default({}),
  /**
   * Rules check findings (ADR 0085) kept as they are, by finding id: no longer shown as Outside
   * of class rules. A finding whose number changes gets a new id and shows again.
   */
  kept: z.array(z.string().max(300)).max(200).optional(),
});
export type Sheet = z.infer<typeof Sheet>;

/**
 * A link the player opens their sheet from: a web address, never anything else. It accepts
 * exactly what a web tab will open (`isWebUrl`), so a link that saves always opens.
 */
export const SheetUrl = z
  .string()
  .max(2000)
  .refine((url) => url === url.trim() && isWebUrl(url), 'Not a web address');

/**
 * A sheet link as files keep it. A link saved under the older, looser rule (any `http(s)://`
 * with no spaces, such as `https://user:pw@host/`) reads as no link rather than refusing the
 * whole file; anything else that is not a web address is still refused.
 */
export const StoredSheetUrl = z
  .union([
    SheetUrl,
    z
      .string()
      .max(2000)
      .regex(/^https?:\/\/\S+$/i)
      .transform(() => undefined),
  ])
  .optional();

/**
 * The choices the guided builder made (docs/BUILDER.md), kept so Level up can follow them; or,
 * for a character imported or made by hand, the log Level up built from its sheet on first use
 * (ADR 0085 §4), which starts at `asImported` and has no background, species or scores of its
 * own. Records are named by kind, key and name. Editing the sheet by hand never needs it.
 */
export const CharacterBuild = z.object({
  edition: CharacterEdition,
  class: SheetRef,
  background: SheetRef.optional(),
  species: SheetRef.optional(),
  size: z.enum(['Small', 'Medium']).default('Medium'),
  abilityMethod: z.enum(['standard', 'pointBuy', 'rolled']).optional(),
  /**
   * Where a log built from a sheet starts (ADR 0085 §4): the class level and max HP the sheet
   * had. `hitPoints` then holds only the levels gained after it.
   */
  asImported: z.object({ level: int.min(1).max(20), maxHp: int.min(1).max(999) }).optional(),
  /** The scores before the background's increase. */
  baseScores: z
    .object({
      str: int.min(1).max(30),
      dex: int.min(1).max(30),
      con: int.min(1).max(30),
      int: int.min(1).max(30),
      wis: int.min(1).max(30),
      cha: int.min(1).max(30),
    })
    .optional(),
  /** The background's increase (2024); absent from a 2014 build, whose race raises scores. */
  increase: z
    .union([
      z.object({ plus2: Ability, plus1: Ability }),
      z.object({ all: z.array(Ability).length(3) }),
    ])
    .optional(),
  /** A 2014 build's race (docs/BUILDER.md, phase 8): its subrace and the +1s the player picked. */
  race2014: z
    .object({ subrace: SheetRef.optional(), chosen: z.array(Ability).max(6).default([]) })
    .optional(),
  /** The class skills picked (the background's come with it). */
  classSkills: z.array(Skill).default([]),
  /** Hit points gained at each level after the first, in order. */
  hitPoints: z.array(int.min(1).max(30)).default([]),
  /** The subclass, once picked at its level. */
  subclass: SheetRef.optional(),
  /**
   * Multiclassing (ADR 0085 item 6): the classes taken after the one the character started in,
   * each with its subclass once picked. `class` is always the starting class.
   */
  classes: z
    .array(z.object({ class: SheetRef, subclass: SheetRef.optional() }))
    .max(12)
    .optional(),
  /**
   * The class of each level in `hitPoints`, by key and in the same order, once a character has
   * several; absent while every level is `class`'s.
   */
  levelClasses: z.array(z.string().max(120)).max(20).optional(),
  /** Each ability score improvement or feat taken, by level ("+2 str", a feat's name). */
  improvements: z
    .array(z.object({ level: int.min(1).max(20), detail: z.string().max(120) }))
    .default([]),
  /** Options picked for a class's choice features, by level (ADR 0085): Divine Order: Protector. */
  picks: z
    .array(
      z.object({
        level: int.min(1).max(20),
        feature: z.string().max(120),
        option: z.string().max(120),
      }),
    )
    .max(100)
    .optional(),
});
export type CharacterBuild = z.infer<typeof CharacterBuild>;

export const Character = z.object({
  schemaVersion: z.literal(CHARACTER_SCHEMA_VERSION),
  id: SafeId,
  name: z.string().min(1).max(80),
  kind: z.enum(['external', 'trifold']),
  edition: CharacterEdition.default('2024'),
  /** The character sheet link (Way 1); a Trifold character may carry one too. */
  sheetUrl: StoredSheetUrl,
  /** An External character's table numbers, as entered. */
  numbers: TableNumbers.prefault({}),
  /** A Trifold character's sheet; absent on an External one. */
  sheet: Sheet.optional(),
  notes: z.string().max(CHARACTER_NOTES_MAX).default(''),
  /** What the guided builder chose (docs/BUILDER.md); absent on a character made by hand. */
  build: CharacterBuild.optional(),
  /**
   * Forms (docs/PLAYER-MODE.md, "My characters and Sheets"): creature stat blocks the player
   * pinned for a wild shape or another transformation, by kind, key and name. Reference only:
   * the character's HP and token are untouched.
   */
  forms: z.array(SheetRef).max(100).optional(),
  /**
   * The character's picture on its Library card and in its editor: a Library-relative PNG under
   * `characters/portraits/`, fitted to 512 px. An exported character file carries it inline as a
   * `data:image/png;base64,` URL, written back to a file when it is imported.
   */
  portrait: z.string().max(4_000_000).optional(),
  /**
   * The campaign the character is in (ADR 0091), the GM's own or a joined one: set by New
   * character's For which campaign?, at a table, or by hand. Its Player Character Content (ADR
   * 0086) is what the builder, Level up and the rules check read. The name is kept so a campaign
   * left or deleted can still be named. Absent for no campaign, which reads the whole Library.
   * It was `builtFor` before version 3.
   */
  campaign: z
    .object({
      campaignId: SafeId,
      name: z.string().max(200),
    })
    .optional(),
  /**
   * Marked dead by the player (ADR 0091): offered beside the death saves at 0 HP, kept until Mark
   * alive. Nothing locks; the row says so and sorts after the living. The player's own.
   */
  dead: z.boolean().optional(),
  /**
   * Put away by the player (ADR 0091): out of Library › Characters and every pick list until
   * Show archived. Nothing is deleted. The player's own.
   */
  archived: z.boolean().optional(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type Character = z.infer<typeof Character>;

/**
 * A player's character as their Trifold shares it with the GM's (ADR 0078), to read on the PC
 * card: everything the sheet shows. The private notes, the builder's choices, the picture (a
 * file in the player's own Library), the campaign it is in and the Dead and Archived marks (ADR
 * 0091) stay with the player. A sheet kept from before version 3 loses its `builtFor` on read.
 */
export const PlayerSheet = Character.omit({
  notes: true,
  build: true,
  portrait: true,
  campaign: true,
  dead: true,
  archived: true,
});
export type PlayerSheet = z.infer<typeof PlayerSheet>;
