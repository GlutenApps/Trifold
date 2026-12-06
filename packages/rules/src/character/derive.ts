import { clamp, clampLevel } from '../numbers';
import { trailingGroup } from './brackets';
import {
  ABILITIES,
  CHARACTER_SCHEMA_VERSION,
  SKILLS,
  type Ability,
  type Character,
  type CharacterEdition,
  type DerivedKey,
  type Sheet,
  type SheetAttack,
  type SheetItem,
  type Skill,
  type TableNumbers,
} from '@trifold/schema';

/**
 * A Trifold character's numbers (docs/PLAYER-MODE.md, Way 3; ADR 0068): worked out from the
 * sheet by the rules both editions share, each overridable by the player. Pure functions: the
 * sheet screen, table numbers and sheet updates all read them.
 */

/** Which ability each skill uses. */
export const SKILL_ABILITY: Readonly<Record<Skill, Ability>> = {
  acrobatics: 'dex',
  animalHandling: 'wis',
  arcana: 'int',
  athletics: 'str',
  deception: 'cha',
  history: 'int',
  insight: 'wis',
  intimidation: 'cha',
  investigation: 'int',
  medicine: 'wis',
  nature: 'int',
  perception: 'wis',
  performance: 'cha',
  persuasion: 'cha',
  religion: 'int',
  sleightOfHand: 'dex',
  stealth: 'dex',
  survival: 'wis',
};

/** Skill names as a sheet shows them. */
export const SKILL_NAMES: Readonly<Record<Skill, string>> = {
  acrobatics: 'Acrobatics',
  animalHandling: 'Animal Handling',
  arcana: 'Arcana',
  athletics: 'Athletics',
  deception: 'Deception',
  history: 'History',
  insight: 'Insight',
  intimidation: 'Intimidation',
  investigation: 'Investigation',
  medicine: 'Medicine',
  nature: 'Nature',
  perception: 'Perception',
  performance: 'Performance',
  persuasion: 'Persuasion',
  religion: 'Religion',
  sleightOfHand: 'Sleight of Hand',
  stealth: 'Stealth',
  survival: 'Survival',
};

/** A skill's key from its name as the SRD writes it ("Sleight of Hand" → sleightOfHand). */
export function skillKey(name: string): Skill | null {
  const want = name.trim().toLowerCase();
  const hit = SKILLS.find((k) => SKILL_NAMES[k].toLowerCase() === want);
  return hit ?? null;
}

/** An ability score's modifier. */
export function scoreModifier(score: number): number {
  return Math.floor((score - 10) / 2);
}

/** The character's level: its class levels added up, at least 1, at most 20. */
export function characterLevel(sheet: Pick<Sheet, 'classes'>): number {
  const total = sheet.classes.reduce((n, c) => n + c.level, 0);
  return clampLevel(total);
}

/** The proficiency bonus at a character level: +2 at 1st, +6 at 17th. */
export function proficiencyForLevel(level: number): number {
  return 2 + Math.floor((clampLevel(level) - 1) / 4);
}

/** One worked-out number: what the sheet gives, and what is shown when overridden. */
export interface Derived {
  value: number;
  /** What the sheet works out, before any override. */
  base: number;
  overridden: boolean;
}

export interface SheetNumbers {
  level: number;
  proficiencyBonus: Derived;
  /** Typed, unless the sheet has a hit point log (ADR 0085 §3), which works it out. */
  maxHp: Derived;
  modifiers: Record<Ability, number>;
  saves: Record<Ability, Derived>;
  skills: Record<Skill, Derived>;
  ac: Derived;
  initiative: Derived;
  speed: Derived;
  passivePerception: Derived;
  passiveInsight: Derived;
  passiveInvestigation: Derived;
  /** Null without a spellcasting ability, unless overridden. */
  spellSaveDc: Derived | null;
  spellAttack: Derived | null;
}

/** "Fighter 3 / Rogue 2", with a subclass in brackets: what a PC card's class line says. */
export function classLine(sheet: Pick<Sheet, 'classes'>): string {
  return sheet.classes
    .filter((c) => c.name.trim())
    .map((c) => `${c.name.trim()}${c.subclass.trim() ? ` (${c.subclass.trim()})` : ''} ${c.level}`)
    .join(' / ');
}

/**
 * Classes from a class line as `classLine` writes it ("Fighter (Champion) 3 / Rogue 2"). A line
 * that does not read that way, or whose levels do not add up to `level`, becomes one class with
 * the whole line as its name.
 */
export function parseClassLine(text: string, level: number): Sheet['classes'] {
  const parts = text
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean);
  const classes = parts.map((p) => {
    const m = /^(.*\S)\s+(\d{1,2})$/.exec(p);
    if (!m) return null;
    // The subclass is the last bracket group, which may hold brackets of its own
    // ("Cleric (Hearth Domain (HB)) 3"), as `classLine` writes it.
    const sub = trailingGroup(m[1]!);
    return sub
      ? { name: sub.head, subclass: sub.group, level: Number(m[2]) }
      : { name: m[1]!.trim(), subclass: '', level: Number(m[2]) };
  });
  const read = classes.every((c) => c && c.name && c.level >= 1 && c.level <= 20);
  if (parts.length && read && classes.reduce((n, c) => n + c!.level, 0) === level) {
    return classes as Sheet['classes'];
  }
  return [{ name: text.trim(), subclass: '', level }];
}

/** Every number a sheet works out, overrides applied. */
export function deriveSheet(sheet: Sheet): SheetNumbers {
  const o = sheet.overrides;
  const make = (key: DerivedKey, base: number): Derived => {
    const set = o[key];
    return set === undefined
      ? { value: base, base, overridden: false }
      : { value: set, base, overridden: true };
  };
  const level = characterLevel(sheet);
  const proficiencyBonus = make('proficiencyBonus', proficiencyForLevel(level));
  const pb = proficiencyBonus.value;
  const modifiers = Object.fromEntries(
    ABILITIES.map((a) => [a, scoreModifier(sheet.abilities[a])]),
  ) as Record<Ability, number>;

  const saves = Object.fromEntries(
    ABILITIES.map((a) => [a, make(`save.${a}`, modifiers[a] + (sheet.saves.includes(a) ? pb : 0))]),
  ) as Record<Ability, Derived>;

  const skills = Object.fromEntries(
    SKILLS.map((s) => {
      const trained = sheet.skills[s];
      const extra = trained === 'expertise' ? pb * 2 : trained === 'proficient' ? pb : 0;
      return [s, make(`skill.${s}`, modifiers[SKILL_ABILITY[s]] + extra)];
    }),
  ) as Record<Skill, Derived>;

  const dex = modifiers.dex;
  const worn = armourWorn(sheet);
  const body = worn.body?.armor;
  const armorAc = !body
    ? 10 + dex
    : body.kind === 'light'
      ? body.base + dex
      : body.kind === 'medium'
        ? body.base + Math.min(dex, 2)
        : body.base;
  const ac = make('ac', armorAc + (worn.shield?.armor.base ?? 0) + sheet.armor.bonus);

  const casting = sheet.spellcastingAbility;
  const castMod = casting ? modifiers[casting] : 0;
  const spellSaveDc =
    casting || o.spellSaveDc !== undefined ? make('spellSaveDc', 8 + pb + castMod) : null;
  const spellAttack =
    casting || o.spellAttack !== undefined ? make('spellAttack', pb + castMod) : null;

  const worked = workedOutHitPoints(sheet);
  const maxHp = worked
    ? make('maxHp', worked.total)
    : { value: sheet.maxHp, base: sheet.maxHp, overridden: false };
  maxHp.value = clamp(maxHp.value, 1, 999);

  return {
    level,
    proficiencyBonus,
    maxHp,
    modifiers,
    saves,
    skills,
    ac,
    initiative: make('initiative', dex),
    speed: make('speed', sheet.speed),
    passivePerception: make('passivePerception', 10 + skills.perception.value),
    passiveInsight: make('passiveInsight', 10 + skills.insight.value),
    passiveInvestigation: make('passiveInvestigation', 10 + skills.investigation.value),
    spellSaveDc,
    spellAttack,
  };
}

/** What a feature adds to max HP: Dwarven Toughness and Draconic Resilience by name, another by its text. */
export interface FeatureHitPoints {
  name: string;
  hp: number;
}

/**
 * Hit points features add, worked out exactly where the rule is known: twice the character level
 * for a feature whose text says so, one a level for Dwarven Toughness, one a Sorcerer level
 * for Draconic Resilience. Anything else that raises max HP is set by hand.
 */
export function featureHitPoints(sheet: Pick<Sheet, 'classes' | 'features'>): FeatureHitPoints[] {
  const level = characterLevel(sheet);
  const sorcerer = sheet.classes
    .filter((c) => /^sorcerer$/i.test(c.name.trim()))
    .reduce((n, c) => n + c.level, 0);
  const out: FeatureHitPoints[] = [];
  for (const f of sheet.features) {
    const name = f.name.trim();
    const text = `${f.text ?? ''}`;
    if (/increases by (?:an amount equal to )?twice your (?:character )?level/i.test(text)) {
      out.push({ name, hp: 2 * level });
    } else if (/^dwarven toughness$/i.test(name)) {
      out.push({ name, hp: level });
    } else if (/^draconic resilience$/i.test(name)) {
      out.push({ name, hp: sorcerer || level });
    }
  }
  return out;
}

/** Max HP from a sheet's hit point log, piece by piece, as the editor explains it. */
export interface HitPointsWorkedOut {
  /** The levels counted before the log's dice, and their hit points less Constitution. */
  base: { levels: number; hp: number } | null;
  /** Each level's die after them. */
  rolls: number[];
  constitution: number;
  /** What Constitution adds over every level counted (at least 1 a level with the die). */
  fromDiceAndCon: number;
  features: FeatureHitPoints[];
  /** Levels on the sheet the log does not count (negative: more counted than the sheet has). */
  uncounted: number;
  total: number;
}

/** Null for a sheet without a hit point log: its max HP is typed. */
export function workedOutHitPoints(
  sheet: Pick<Sheet, 'classes' | 'features' | 'abilities' | 'hpLog'>,
): HitPointsWorkedOut | null {
  const log = sheet.hpLog;
  if (!log) return null;
  const con = scoreModifier(sheet.abilities.con);
  const base = log.base ?? null;
  const fromBase = base ? base.hp + con * base.levels : 0;
  const fromRolls = log.rolls.reduce((n, r) => n + Math.max(1, r + con), 0);
  const features = featureHitPoints(sheet);
  const counted = (base?.levels ?? 0) + log.rolls.length;
  return {
    base,
    rolls: [...log.rolls],
    constitution: con,
    fromDiceAndCon: fromBase + fromRolls,
    features,
    uncounted: characterLevel(sheet) - counted,
    total: clamp(fromBase + fromRolls + features.reduce((n, f) => n + f.hp, 0), 1, 999),
  };
}

/**
 * A hit point log for a sheet that has none (Level up's first use, ADR 0085 §4): its max HP so
 * far as the levels whose dice are not known, less Constitution and features, so the worked-out
 * number starts where the typed one was.
 */
export function hpLogFromSheet(
  sheet: Pick<Sheet, 'classes' | 'features' | 'abilities' | 'maxHp' | 'overrides'>,
): NonNullable<Sheet['hpLog']> {
  const level = characterLevel(sheet);
  const con = scoreModifier(sheet.abilities.con);
  const features = featureHitPoints(sheet).reduce((n, f) => n + f.hp, 0);
  const hp = clamp(sheet.maxHp - con * level - features, -300, 999);
  return { base: { levels: level, hp }, rolls: [] };
}

/** The sheet with `maxHp` kept as the worked-out number, for a sheet with a hit point log. */
export function withWorkedOutMaxHp<T extends Sheet>(sheet: T): T {
  if (!sheet.hpLog) return sheet;
  const value = deriveSheet(sheet).maxHp.value;
  return value === sheet.maxHp ? sheet : { ...sheet, maxHp: value };
}

/** A piece of armour that counts toward AC, and where it comes from. */
export interface WornPiece {
  armor: { kind: 'light' | 'medium' | 'heavy' | 'shield'; base: number };
  /** The equipped item's name; null when it is the sheet's armour setting. */
  item: string | null;
}

/**
 * The body armour and shield that count toward AC (docs/CHARACTER-SHEET.md, item 1). Each is
 * worked out on its own: once the sheet knows an item of that kind (one with `armor`), the
 * equipped one counts, or none; until then the sheet's armour setting does, so a character made
 * before items could be equipped keeps its AC.
 */
export function armourWorn(sheet: Pick<Sheet, 'armor' | 'equipment'>): {
  body: WornPiece | null;
  shield: WornPiece | null;
} {
  const items = sheet.equipment;
  const piece = (shield: boolean): WornPiece | null => {
    const isKind = (i: SheetItem) => !!i.armor && (i.armor.kind === 'shield') === shield;
    if (items.some(isKind)) {
      const on = items.find((i) => i.equipped && isKind(i));
      return on ? { armor: on.armor!, item: on.name || on.armor!.kind } : null;
    }
    const a = sheet.armor;
    if (shield) return a.shield ? { armor: { kind: 'shield', base: 2 }, item: null } : null;
    return a.kind === 'none' ? null : { armor: { kind: a.kind, base: a.base }, item: null };
  };
  return { body: piece(false), shield: piece(true) };
}

/** Items attuned to the character, against the limit of three. */
export function attunedCount(sheet: Pick<Sheet, 'equipment'>): number {
  return sheet.equipment.filter((i) => i.attuned).length;
}

/** An attack's bonus to hit on a sheet: ability, proficiency and its own bonus. */
export function attackBonus(attack: SheetAttack, numbers: SheetNumbers): number {
  const ability = attack.ability === 'none' ? 0 : numbers.modifiers[attack.ability];
  return ability + (attack.proficient ? numbers.proficiencyBonus.value : 0) + attack.bonus;
}

/**
 * The numbers a GM's PC card takes from a character (PLAYER-MODE.md, Who owns what): an
 * External character's as entered, a Trifold one's worked out from its sheet, held to the
 * ranges the table accepts.
 */
export function tableNumbers(
  character: Pick<Character, 'kind' | 'numbers' | 'sheet'>,
): TableNumbers {
  const sheet = character.sheet;
  if (character.kind === 'external' || !sheet) return character.numbers;
  const n = deriveSheet(sheet);
  return {
    classText: classLine(sheet).slice(0, 80),
    level: n.level,
    maxHp: clamp(n.maxHp.value, 1, 999),
    ac: clamp(n.ac.value, 0, 40),
    initiativeBonus: clamp(n.initiative.value, -10, 20),
    speed: clamp(n.speed.value, 0, 200),
    passives: {
      perception: clamp(n.passivePerception.value, 1, 40),
      insight: clamp(n.passiveInsight.value, 1, 40),
      investigation: clamp(n.passiveInvestigation.value, 1, 40),
    },
    saves: Object.fromEntries(
      ABILITIES.map((a) => [a, clamp(n.saves[a].value, -10, 30)]),
    ) as TableNumbers['saves'],
    ...(n.spellSaveDc ? { spellSaveDc: clamp(n.spellSaveDc.value, 1, 40) } : {}),
  };
}

/** "Fighter 5 · AC 18 · 44 HP", or what is missing. */
export function characterLine(character: Pick<Character, 'kind' | 'numbers' | 'sheet'>): string {
  const n = tableNumbers(character);
  const cls = n.classText || `Level ${n.level}`;
  return `${cls} · AC ${n.ac} · ${n.maxHp} HP`;
}

/**
 * A Trifold sheet to start an External character's switch from (ADR 0068): its class line and
 * level as one class, its max HP and speed, and every other number it entered kept as an
 * override, so nothing the table sees changes until the player fills the sheet in.
 */
export function sheetFromNumbers(numbers: TableNumbers): Sheet {
  const overrides: Sheet['overrides'] = {
    ac: numbers.ac,
    initiative: numbers.initiativeBonus,
    passivePerception: numbers.passives.perception,
    passiveInsight: numbers.passives.insight,
    passiveInvestigation: numbers.passives.investigation,
  };
  for (const a of ABILITIES) {
    const save = numbers.saves[a];
    if (save !== undefined) overrides[`save.${a}`] = save;
  }
  if (numbers.spellSaveDc !== undefined) overrides.spellSaveDc = numbers.spellSaveDc;
  return {
    species: '',
    background: '',
    classes: parseClassLine(numbers.classText, numbers.level),
    abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    saves: [],
    skills: {},
    otherProficiencies: '',
    maxHp: numbers.maxHp,
    armor: { kind: 'none', base: 11, shield: false, bonus: 0 },
    speed: numbers.speed,
    spellcastingAbility: null,
    slots: [],
    attacks: [],
    features: [],
    spells: [],
    equipment: [],
    gp: 0,
    overrides,
  };
}

/** The table numbers a character has before any are entered or worked out. */
export function defaultTableNumbers(): TableNumbers {
  return {
    classText: '',
    level: 1,
    maxHp: 10,
    ac: 10,
    initiativeBonus: 0,
    speed: 30,
    passives: { perception: 10, insight: 10, investigation: 10 },
    saves: {},
  };
}

/** A blank sheet for a new Trifold character. */
export function blankSheet(): Sheet {
  return {
    ...sheetFromNumbers(defaultTableNumbers()),
    overrides: {},
  };
}

/**
 * A character with nothing filled in: the default numbers, no notes, and only what is handed
 * in. A new character starts from it, and so does the stand-in a sheet preview is shown as.
 * `at` is both of its dates.
 */
export function blankCharacter(init: {
  id: string;
  name: string;
  kind: Character['kind'];
  at: string;
  /** The 2024 rules when left out. */
  edition?: CharacterEdition;
  sheet?: Sheet;
  builtFor?: Character['builtFor'] | null;
  notes?: string;
}): Character {
  return {
    schemaVersion: CHARACTER_SCHEMA_VERSION,
    id: init.id,
    name: init.name,
    kind: init.kind,
    edition: init.edition ?? '2024',
    numbers: defaultTableNumbers(),
    ...(init.sheet ? { sheet: init.sheet } : {}),
    ...(init.builtFor ? { builtFor: init.builtFor } : {}),
    notes: init.notes ?? '',
    createdAt: init.at,
    updatedAt: init.at,
  };
}
