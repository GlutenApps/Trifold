import type { CharacterBuild, Sheet, SheetRef } from '@trifold/schema';
import { normalizeKey } from '../normalizeKey';
import type { ChoiceFeature, ChoiceOptionItem } from './definitions';
import { skillKey } from './derive';
import { formatProficiencies, parseProficiencies } from './proficiencies';
import { own } from '../own';

/**
 * The SRD classes' choice features (ADR 0085 §3, "Choice features become picks"): which features
 * ask for a pick, how many at each level, and where the options come from.
 * - **The feature's own text**, where it lists its options: Divine Order, Primal Order, the 2014
 *   Fighting Style, the 2014 Metamagic and Pact Boon.
 * - **The Fighting Style feats** (2024), with the option a Paladin's or Ranger's text adds.
 * - **The character's skills**, for Expertise: a pick marks the skill. The 2014 Rogue's may take
 *   thieves' tools instead, when the character is proficient with them.
 * - **The skills the character lacks**, for a subclass's bonus proficiencies.
 * - **The weapons**, for Weapon Mastery: a pick names a weapon on the feature.
 * - **A fixed list**, where the text names its options in a sentence or a table (a damage type,
 *   a dragon, a land).
 *
 * The SRD's subclasses have their own (`srdSubclassChoices`): the Champion's Additional Fighting
 * Style, the College of Lore's Bonus Proficiencies, the Hunter's options, and a sorcerer's
 * dragon. Choices made again at every rest (Fiendish Resilience, the 2024 Circle of the Land's
 * land) and spells picked from a list are not asked for.
 *
 * - **A class's option list**, kept apart from its levels (`options:<Name>` in the record's
 *   extra): the 2024 Metamagic options, and both editions' Eldritch Invocations. An option's
 *   prerequisite (a class level, a Pact) is checked, and a Repeatable one is offered again.
 */

type Edition = '2024' | '2014';

/** What a choice can be picked from, beyond its own text (`ClassOption.choices`). */
export interface ChoiceContext {
  /** The content set's feats, with their refs: Fighting Style feats are offered from them. */
  feats?: ReadonlyArray<{ name: string; text: string; ref: SheetRef; fightingStyle: boolean }>;
  /** The content set's weapons. */
  weapons?: ReadonlyArray<ChoiceWeapon>;
  /** The skills the character is proficient in and has no Expertise in yet, by name. */
  skills?: readonly string[];
  /** The skills the character is not proficient in yet, by name. */
  newSkills?: readonly string[];
  /** The tools the character is proficient with and has no Expertise in yet, as the sheet names them. */
  tools?: readonly string[];
  /** A feature of the character's class by name, for a subclass choice that picks from it. */
  classFeature?(name: string): string;
  /** The picks already made (`build.picks`): an option taken once is not offered again. */
  taken?: ReadonlyArray<{ feature: string; option: string }>;
}

export interface ChoiceWeapon {
  name: string;
  martial: boolean;
  melee: boolean;
  /** Has the Finesse or the Light property. */
  finesseOrLight: boolean;
}

/** A weapon as a choice reads it, from an item record's fields; null for anything else. */
export function choiceWeapon(item: {
  name: string;
  typeCode?: string;
  magic?: boolean;
  dmg1?: string;
  properties?: readonly string[];
}): ChoiceWeapon | null {
  if ((item.typeCode !== 'M' && item.typeCode !== 'R') || item.magic || !item.dmg1) return null;
  const p = item.properties ?? [];
  return {
    name: item.name,
    martial: p.includes('M'),
    melee: item.typeCode === 'M',
    finesseOrLight: p.includes('F') || p.includes('L'),
  };
}

/** One choice feature's rule: its name, the picks each level adds, and what it picks from. */
interface ChoiceRule {
  feature: string;
  /** Picks gained at a level (0: none). `column` reads the class table. */
  count(level: number, column: (name: string, level: number) => string): number;
  from: 'text' | 'fightingStyle' | 'skills' | 'newSkills' | 'weapons' | 'list' | 'classText';
  /** For weapons: which ones the class may master. */
  weapons?(w: ChoiceWeapon): boolean;
  /** For a list: its options, with what each means. */
  list?: ReadonlyArray<{ name: string; text: string }>;
  /** For classText: the class feature whose text lists the options. */
  classFeature?: string;
  /** For text: the class's option list that holds the options, when not the feature's own text. */
  optionsIn?: string;
  /** Other features whose picks are not offered again (an additional Fighting Style). */
  alsoTaken?: readonly string[];
  /** For skills: tools that may take Expertise too (the 2014 Rogue's thieves' tools). */
  tools?: RegExp;
  /**
   * When a pick can be changed for another (2024): on a new level in the class (a Fighter's
   * Fighting Style), after a Long Rest (Weapon Mastery), or after a Short or Long Rest (the
   * Hunter's options).
   */
  swap?: ChoiceSwap['when'];
}

/** A choice whose pick can be changed later, with every option it can change to. */
export interface ChoiceSwap {
  feature: string;
  when: 'level' | 'long' | 'short';
  of?: ChoiceFeature['of'];
  options: ChoiceOptionItem[];
}

/** Thieves' tools, however the sheet spells the apostrophe. */
const THIEVES_TOOLS = /^thieves\W?\s*tools$/i;

/** Picks at given levels: [[level, picks], …]. */
const at =
  (table: ReadonlyArray<readonly [number, number]>) =>
  (level: number): number =>
    table.find(([l]) => l === level)?.[1] ?? 0;

/** Picks gained from a class table column: the rise from the level before. */
const columnRise =
  (name: string) =>
  (level: number, column: (name: string, level: number) => string): number => {
    const n = (l: number) => (l < 1 ? 0 : Number.parseInt(column(name, l), 10) || 0);
    return Math.max(0, n(level) - n(level - 1));
  };

const RULES_2024: Readonly<Record<string, readonly ChoiceRule[]>> = {
  barbarian: [
    {
      feature: 'Weapon Mastery',
      count: columnRise('Weapon Mastery'),
      from: 'weapons',
      weapons: (w) => w.melee,
      swap: 'long',
    },
  ],
  bard: [
    {
      feature: 'Expertise',
      count: at([
        [2, 2],
        [9, 2],
      ]),
      from: 'skills',
    },
  ],
  cleric: [{ feature: 'Divine Order', count: at([[1, 1]]), from: 'text' }],
  druid: [{ feature: 'Primal Order', count: at([[1, 1]]), from: 'text' }],
  fighter: [
    // Whenever the Fighter gains a level, the Fighting Style feat can be replaced.
    { feature: 'Fighting Style', count: at([[1, 1]]), from: 'fightingStyle', swap: 'level' },
    {
      feature: 'Weapon Mastery',
      count: columnRise('Weapon Mastery'),
      from: 'weapons',
      swap: 'long',
    },
  ],
  paladin: [
    { feature: 'Weapon Mastery', count: at([[1, 2]]), from: 'weapons', swap: 'long' },
    { feature: 'Fighting Style', count: at([[2, 1]]), from: 'fightingStyle' },
  ],
  ranger: [
    { feature: 'Weapon Mastery', count: at([[1, 2]]), from: 'weapons', swap: 'long' },
    { feature: 'Fighting Style', count: at([[2, 1]]), from: 'fightingStyle' },
    { feature: 'Expertise', count: at([[9, 2]]), from: 'skills' },
  ],
  rogue: [
    {
      feature: 'Expertise',
      count: at([
        [1, 2],
        [6, 2],
      ]),
      from: 'skills',
    },
    {
      feature: 'Weapon Mastery',
      count: at([[1, 2]]),
      from: 'weapons',
      // A Rogue's weapons: Simple, and Martial ones with Finesse or Light.
      weapons: (w) => !w.martial || w.finesseOrLight,
      swap: 'long',
    },
  ],
  sorcerer: [
    // Two at 2nd level and two more at 10th and 17th; one can be replaced on each new level.
    {
      feature: 'Metamagic',
      count: at([
        [2, 2],
        [10, 2],
        [17, 2],
      ]),
      from: 'text',
      optionsIn: 'Metamagic Options',
      swap: 'level',
    },
  ],
  warlock: [
    // As many as the class table's column gives; one can be replaced on each new level.
    {
      feature: 'Eldritch Invocations',
      count: columnRise('Eldritch Invocations'),
      from: 'text',
      optionsIn: 'Eldritch Invocation Options',
      swap: 'level',
    },
  ],
};

const RULES_2014: Readonly<Record<string, readonly ChoiceRule[]>> = {
  bard: [
    {
      feature: 'Expertise',
      count: at([
        [3, 2],
        [10, 2],
      ]),
      from: 'skills',
    },
  ],
  fighter: [{ feature: 'Fighting Style', count: at([[1, 1]]), from: 'text' }],
  paladin: [{ feature: 'Fighting Style', count: at([[2, 1]]), from: 'text' }],
  ranger: [{ feature: 'Fighting Style', count: at([[2, 1]]), from: 'text' }],
  rogue: [
    {
      feature: 'Expertise',
      count: at([
        [1, 2],
        [6, 2],
      ]),
      from: 'skills',
      tools: THIEVES_TOOLS,
    },
  ],
  sorcerer: [
    {
      feature: 'Metamagic',
      count: at([
        [3, 2],
        [10, 1],
        [17, 1],
      ]),
      from: 'text',
    },
  ],
  warlock: [
    // Invocations Known, which the snapshot's class table lacks: two at 2nd level, one more at
    // 5th, 7th, 9th, 12th, 15th and 18th. One can be replaced on each new level.
    {
      feature: 'Eldritch Invocations',
      count: at([
        [2, 2],
        [5, 1],
        [7, 1],
        [9, 1],
        [12, 1],
        [15, 1],
        [18, 1],
      ]),
      from: 'text',
      optionsIn: 'Eldritch Invocation List',
      swap: 'level',
    },
    { feature: 'Pact Boon', count: at([[3, 1]]), from: 'text' },
  ],
};

/** The dragons a 2014 Draconic Bloodline sorcerer descends from, with their damage types. */
const DRAGONS_2014: ReadonlyArray<readonly [string, string]> = [
  ['Black', 'Acid'],
  ['Blue', 'Lightning'],
  ['Brass', 'Fire'],
  ['Bronze', 'Lightning'],
  ['Copper', 'Acid'],
  ['Gold', 'Fire'],
  ['Green', 'Poison'],
  ['Red', 'Fire'],
  ['Silver', 'Cold'],
  ['White', 'Cold'],
];

const named = (names: readonly string[]) => names.map((name) => ({ name, text: '' }));

/** The SRD subclasses' choices, by subclass key, at class levels. */
const SUBCLASS_RULES_2024: Readonly<Record<string, readonly ChoiceRule[]>> = {
  champion: [
    {
      feature: 'Additional Fighting Style',
      count: at([[7, 1]]),
      from: 'fightingStyle',
      alsoTaken: ['Fighting Style'],
    },
  ],
  'college of lore': [{ feature: 'Bonus Proficiencies', count: at([[3, 3]]), from: 'newSkills' }],
  'draconic sorcery': [
    {
      feature: 'Elemental Affinity',
      count: at([[6, 1]]),
      from: 'list',
      list: named(['Acid', 'Cold', 'Fire', 'Lightning', 'Poison']),
    },
  ],
  hunter: [
    // Each can be replaced with the other option on a Short or Long Rest.
    { feature: "Hunter's Prey", count: at([[3, 1]]), from: 'text', swap: 'short' },
    { feature: 'Defensive Tactics', count: at([[7, 1]]), from: 'text', swap: 'short' },
  ],
};

const SUBCLASS_RULES_2014: Readonly<Record<string, readonly ChoiceRule[]>> = {
  champion: [
    {
      feature: 'Additional Fighting Style',
      count: at([[10, 1]]),
      from: 'classText',
      classFeature: 'Fighting Style',
      alsoTaken: ['Fighting Style'],
    },
  ],
  'circle of the land': [
    {
      feature: 'Circle Spells',
      count: at([[3, 1]]),
      from: 'list',
      list: named(['Arctic', 'Coast', 'Desert', 'Forest', 'Grassland', 'Mountain', 'Swamp']),
    },
  ],
  'college of lore': [{ feature: 'Bonus Proficiencies', count: at([[3, 3]]), from: 'newSkills' }],
  'draconic bloodline': [
    {
      feature: 'Dragon Ancestor',
      count: at([[1, 1]]),
      from: 'list',
      list: DRAGONS_2014.map(([name, type]) => ({ name, text: `Damage type: ${type}.` })),
    },
  ],
  hunter: [
    { feature: "Hunter's Prey", count: at([[3, 1]]), from: 'text' },
    { feature: 'Defensive Tactics', count: at([[7, 1]]), from: 'text' },
    { feature: 'Multiattack', count: at([[11, 1]]), from: 'text' },
    { feature: "Superior Hunter's Defense", count: at([[15, 1]]), from: 'text' },
  ],
};

/**
 * The options a feature's text lists: `### Name` headings, or paragraphs that open with a bold
 * name (`**Protector.** …`, or bold italic as SRD 5.1 writes some), each with the text up to the
 * next.
 */
export function textOptions(text: string): ChoiceOptionItem[] {
  const lines = text.split(/\r?\n/);
  const out: Array<{ name: string; text: string[] }> = [];
  let current: { name: string; text: string[] } | null = null;
  // A heading may be bold too ("### **Lessons of the First Ones**").
  const HEADING = /^#{2,4}\s*(?:\*\*)?(.+?)(?:\*\*)?\s*$/;
  // Under headings, a bold paragraph is part of its option ("**Repeatable.** …").
  const headings = lines.some((l) => HEADING.test(l));
  for (const line of lines) {
    const heading = HEADING.exec(line);
    const bold = headings ? null : /^\*\*\*?([^*]+?)\.\*\*\*?\s*(.*)$/.exec(line);
    if (heading || bold) {
      current = { name: (heading?.[1] ?? bold![1]!).trim(), text: bold?.[2] ? [bold[2]] : [] };
      out.push(current);
    } else if (current) {
      current.text.push(line);
    }
  }
  return out.map((o) => {
    const body = o.text.join('\n').trim();
    const prerequisite = readPrerequisite(body);
    return {
      name: o.name,
      text: body,
      ...(/^\*\*Repeatable\.\*\*/m.test(body) ? { repeatable: true as const } : {}),
      ...(prerequisite ? { prerequisite } : {}),
    };
  });
}

/**
 * An option's "Prerequisite" line, as far as a sheet can check it: a class level ("Level 5+
 * Warlock", "5th level") and other options held ("Pact of the Blade Invocation", "Pact of the
 * Tome feature"). Anything else it names (a cantrip that deals damage) is left to the reader.
 */
function readPrerequisite(text: string): ChoiceOptionItem['prerequisite'] | undefined {
  const line = /^\*?Prerequisites?:\s*(.+?)\*?\s*$/im.exec(text)?.[1];
  if (!line) return undefined;
  let level: number | undefined;
  const options: string[] = [];
  for (const part of line.split(/\s*,\s*/)) {
    const lv = /^Level (\d+)\+/i.exec(part) ?? /^(\d+)(?:st|nd|rd|th) level$/i.exec(part);
    const option = /^(.+?) (?:Invocation|feature)$/i.exec(part)?.[1];
    if (lv) level = Number(lv[1]);
    else if (option) options.push(option);
  }
  return level || options.length
    ? { ...(level ? { level } : {}), ...(options.length ? { options } : {}) }
    : undefined;
}

/**
 * Whether a character meets an option's prerequisite: at least its class level, holding every
 * option it names (`held`: option names as `normalizeKey` gives them).
 */
export function qualifies(
  option: Pick<ChoiceOptionItem, 'prerequisite'>,
  level: number,
  held: ReadonlySet<string>,
): boolean {
  const p = option.prerequisite;
  if (!p) return true;
  return (p.level ?? 0) <= level && (p.options ?? []).every((o) => held.has(normalizeKey(o)));
}

/**
 * An SRD class's choice features at a level, by its key and edition; undefined for a class this
 * table does not know. `featureText` gives a feature's text by name, from any level.
 */
export function srdChoices(
  key: string,
  edition: Edition,
  column: (name: string, level: number) => string,
  featureText: (name: string) => string,
): ((level: number, context?: ChoiceContext) => ChoiceFeature[]) | undefined {
  const rules = own(edition === '2014' ? RULES_2014 : RULES_2024, key);
  return rules ? choicesFrom(rules, column, featureText) : undefined;
}

/**
 * An SRD subclass's choice features at a class level, by its key and edition; undefined for a
 * subclass this table does not know. `featureText` gives one of its features' text by name.
 */
export function srdSubclassChoices(
  key: string,
  edition: Edition,
  featureText: (name: string) => string,
): ((level: number, context?: ChoiceContext) => ChoiceFeature[]) | undefined {
  const rules = own(edition === '2014' ? SUBCLASS_RULES_2014 : SUBCLASS_RULES_2024, key);
  return rules ? choicesFrom(rules, () => '', featureText) : undefined;
}

function choicesFrom(
  rules: readonly ChoiceRule[],
  column: (name: string, level: number) => string,
  featureText: (name: string) => string,
): (level: number, context?: ChoiceContext) => ChoiceFeature[] {
  return (level, ctx = {}) =>
    rules.flatMap((r): ChoiceFeature[] => {
      const count = r.count(level, column);
      if (count < 1) return [];
      const from = new Set([r.feature, ...(r.alsoTaken ?? [])].map(normalizeKey));
      const taken = new Set(
        (ctx.taken ?? [])
          .filter((t) => from.has(normalizeKey(t.feature)))
          .map((t) => normalizeKey(t.option)),
      );
      // Every option held, from any feature, for a prerequisite (a Pact Boon, an invocation).
      const held = new Set((ctx.taken ?? []).map((t) => normalizeKey(t.option)));
      let options = optionsFor(r, ctx, featureText);
      const seen = new Set<string>();
      options = options
        .filter((o) => {
          const k = normalizeKey(o.name);
          if (!k || (taken.has(k) && !o.repeatable) || seen.has(k)) return false;
          if (!qualifies(o, level, held)) return false;
          seen.add(k);
          return true;
        })
        .sort((a, b) => a.name.localeCompare(b.name));
      if (!options.length) return [];
      return [
        {
          feature: r.feature,
          options,
          ...(Math.min(count, options.length) > 1
            ? { choose: Math.min(count, options.length) }
            : {}),
          ...ofRule(r),
        },
      ];
    });
}

/** What a pick of a rule does (`ChoiceFeature.of`). */
function ofRule(r: ChoiceRule): Pick<ChoiceFeature, 'of'> {
  return r.from === 'skills'
    ? { of: 'expertise' }
    : r.from === 'newSkills'
      ? { of: 'skill' }
      : r.from === 'weapons'
        ? { of: 'weapon' }
        : {};
}

/** Every option a rule offers, before the picks already made are taken out. */
function optionsFor(
  r: ChoiceRule,
  ctx: ChoiceContext,
  featureText: (name: string) => string,
): ChoiceOptionItem[] {
  let options: ChoiceOptionItem[];
  if (r.from === 'skills') {
    options = [
      ...(ctx.skills ?? []).map((name) => ({ name, text: '' })),
      ...(r.tools ? (ctx.tools ?? []).filter((t) => r.tools!.test(t.trim())) : []).map((name) => ({
        name,
        text: '',
      })),
    ];
  } else if (r.from === 'newSkills') {
    options = (ctx.newSkills ?? []).map((name) => ({ name, text: '' }));
  } else if (r.from === 'weapons') {
    options = (ctx.weapons ?? [])
      .filter((w) => !r.weapons || r.weapons(w))
      .map((w) => ({ name: w.name, text: '' }));
  } else if (r.from === 'list') {
    options = (r.list ?? []).map((o) => ({ ...o }));
  } else if (r.from === 'classText') {
    options = textOptions(ctx.classFeature?.(r.classFeature ?? '') ?? '');
  } else {
    options = [
      ...(r.from === 'fightingStyle'
        ? (ctx.feats ?? [])
            .filter((f) => f.fightingStyle)
            .map((f) => ({ name: f.name, text: f.text, ref: f.ref }))
        : []),
      ...textOptions(featureText(r.optionsIn ?? r.feature)),
    ];
  }
  return options;
}

/** The choices of a set of rules whose picks can be changed later, with all their options. */
function swapsFrom(
  rules: readonly ChoiceRule[],
  featureText: (name: string) => string,
): (context?: ChoiceContext) => ChoiceSwap[] {
  return (ctx = {}) =>
    rules.flatMap((r): ChoiceSwap[] => {
      if (!r.swap) return [];
      const seen = new Set<string>();
      const options = optionsFor(r, ctx, featureText)
        .filter((o) => {
          const k = normalizeKey(o.name);
          if (!k || seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        .sort((a, b) => a.name.localeCompare(b.name));
      return [{ feature: r.feature, when: r.swap, ...ofRule(r), options }];
    });
}

/**
 * An SRD class's choices whose picks can be changed later (2024: a Fighter's Fighting Style on a
 * new Fighter level, Weapon Mastery after a Long Rest); undefined for a class with none.
 */
export function srdSwaps(
  key: string,
  edition: Edition,
  featureText: (name: string) => string,
): ((context?: ChoiceContext) => ChoiceSwap[]) | undefined {
  const rules = own(edition === '2014' ? RULES_2014 : RULES_2024, key);
  return rules?.some((r) => r.swap) ? swapsFrom(rules, featureText) : undefined;
}

/** An SRD subclass's choices whose picks can be changed later (the 2024 Hunter's options). */
export function srdSubclassSwaps(
  key: string,
  edition: Edition,
  featureText: (name: string) => string,
): ((context?: ChoiceContext) => ChoiceSwap[]) | undefined {
  const rules = own(edition === '2014' ? SUBCLASS_RULES_2014 : SUBCLASS_RULES_2024, key);
  return rules?.some((r) => r.swap) ? swapsFrom(rules, featureText) : undefined;
}

const EXPERTISE_MARK = /\s*\(expertise\)\s*$/i;

/** The tools a sheet's other proficiencies name, without Expertise in them yet. */
export function toolsWithoutExpertise(otherProficiencies: string): string[] {
  return parseProficiencies(otherProficiencies).Tools.filter((t) => !EXPERTISE_MARK.test(t));
}

/** The other proficiencies with Expertise marked on a tool, added to the Tools line if missing. */
function withToolExpertise(otherProficiencies: string, tool: string): string {
  const groups = parseProficiencies(otherProficiencies);
  const key = normalizeKey(tool);
  const i = groups.Tools.findIndex((t) => normalizeKey(t.replace(EXPERTISE_MARK, '')) === key);
  if (i >= 0 && EXPERTISE_MARK.test(groups.Tools[i]!)) return otherProficiencies;
  if (i >= 0) groups.Tools[i] = `${groups.Tools[i]} (expertise)`;
  else groups.Tools.push(`${tool} (expertise)`);
  return formatProficiencies(groups);
}

/** A pick for a choice feature: the option, and what picking it does (`ChoiceFeature.of`). */
export interface ChoicePick {
  feature: string;
  option: ChoiceOptionItem;
  of?: ChoiceFeature['of'];
}

/**
 * The Weapon Mastery line, before the feature's text or all of it (a row made for a sheet that
 * lacked the feature).
 */
const WEAPONS_HELD = /^Weapons mastered: ([^\n]*)(\n\n|$)/;

/**
 * Writes picks onto a sheet's features and skills (ADR 0085), in place:
 * - **Expertise** marks the skill, or for a tool adds "(expertise)" after it in the Tools line of
 *   the sheet's other proficiencies.
 * - **A skill** (bonus proficiencies) makes the character proficient in it, unless already.
 * - **Weapon Mastery** names the weapons at the top of the Weapon Mastery feature's text, adding
 *   the feature to a sheet that lacks it.
 * - **Anything else** adds a feature "<Feature>: <Option>" with the option's text (and its feat's
 *   ref), unless the sheet already has one of that name.
 */
export function applyPicks(
  sheet: { features: Sheet['features']; skills: Sheet['skills']; otherProficiencies?: string },
  picks: readonly ChoicePick[],
  from: string,
  newId: () => string,
): void {
  const has = new Set(sheet.features.map((f) => normalizeKey(f.name)));
  const weapons = new Map<string, string[]>();
  for (const p of picks) {
    if (p.of === 'expertise') {
      const skill = skillKey(p.option.name);
      if (skill) sheet.skills[skill] = 'expertise';
      else if (sheet.otherProficiencies !== undefined)
        sheet.otherProficiencies = withToolExpertise(sheet.otherProficiencies, p.option.name);
      continue;
    }
    if (p.of === 'skill') {
      const skill = skillKey(p.option.name);
      if (skill && !sheet.skills[skill]) sheet.skills[skill] = 'proficient';
      continue;
    }
    if (p.of === 'weapon') {
      weapons.set(p.feature, [...(weapons.get(p.feature) ?? []), p.option.name]);
      continue;
    }
    const name = `${p.feature}: ${p.option.name}`;
    const key = normalizeKey(name);
    // A Repeatable option taken again gets a row of its own.
    if (has.has(key) && !p.option.repeatable) continue;
    has.add(key);
    sheet.features.push({
      id: newId(),
      name,
      from,
      text: p.option.text,
      ...(p.option.ref ? { ref: p.option.ref } : {}),
    });
  }
  for (const [feature, names] of weapons) {
    const i = sheet.features.findIndex((f) => normalizeKey(f.name) === normalizeKey(feature));
    if (i < 0) {
      // A sheet that does not list the feature (one from a PDF) gets it, naming the weapons.
      sheet.features.push({
        id: newId(),
        name: feature,
        from,
        text: `Weapons mastered: ${names.join(', ')}`,
      });
      continue;
    }
    const f = sheet.features[i]!;
    // The line as the sheet has it, alone (a row made above) or before the feature's text.
    const held = WEAPONS_HELD.exec(f.text);
    const before = held?.[1]?.split(', ') ?? [];
    const rest = held ? f.text.slice(held[0].length) : f.text;
    const all = [...new Set([...before, ...names])];
    const line = `Weapons mastered: ${all.join(', ')}`;
    sheet.features[i] = { ...f, text: rest ? `${line}\n\n${rest}` : line };
  }
}

/**
 * What a choice holds on the sheet now: for Weapon Mastery the weapons its feature names, for
 * any other choice the options of its "<Feature>: <Option>" rows. The sheet, not the log, says
 * what is held, so a character with no log can change a pick too.
 */
export function heldOptions(
  features: Sheet['features'],
  swap: Pick<ChoiceSwap, 'feature' | 'of'>,
): string[] {
  const key = normalizeKey(swap.feature);
  if (swap.of === 'weapon') {
    const row = features.find((f) => normalizeKey(f.name) === key);
    return WEAPONS_HELD.exec(row?.text ?? '')?.[1]?.split(', ') ?? [];
  }
  const prefix = `${swap.feature}: `;
  return features
    .filter((f) => f.name.startsWith(prefix))
    .map((f) => f.name.slice(prefix.length).trim())
    .filter(Boolean);
}

/** One pick changed for another (`ChoiceSwap`): `from` is held now, `to` takes its place. */
export interface SwapPick {
  feature: string;
  of?: ChoiceFeature['of'];
  from: string;
  to: ChoiceOptionItem;
}

/**
 * The features and log after a pick is changed for another (ADR 0085): a weapon renamed in
 * Weapon Mastery's list, or a "<Feature>: <Option>" row given the new option's name, text and
 * ref. The log's pick of the old option names the new one, keeping the level it was taken at.
 */
export function applySwap(
  features: Sheet['features'],
  picks: CharacterBuild['picks'],
  s: SwapPick,
): { features: Sheet['features']; picks: CharacterBuild['picks'] } {
  const same = (a: string, b: string) => normalizeKey(a) === normalizeKey(b);
  let next = features;
  if (s.of === 'weapon') {
    next = features.map((f) => {
      if (!same(f.name, s.feature)) return f;
      const held = WEAPONS_HELD.exec(f.text)?.[1]?.split(', ') ?? [];
      if (!held.some((w) => same(w, s.from)) || held.some((w) => same(w, s.to.name))) return f;
      const list = held.map((w) => (same(w, s.from) ? s.to.name : w));
      return {
        ...f,
        text: f.text.replace(
          WEAPONS_HELD,
          (_line, _held: string, end: string) => `Weapons mastered: ${list.join(', ')}${end}`,
        ),
      };
    });
  } else {
    // One row only: a Repeatable option can be held twice.
    let renamed = false;
    next = features.map((f) => {
      if (renamed || !same(f.name, `${s.feature}: ${s.from}`)) return f;
      renamed = true;
      const { ref: _ref, ...rest } = f;
      return {
        ...rest,
        name: `${s.feature}: ${s.to.name}`,
        text: s.to.text,
        ...(s.to.ref ? { ref: s.to.ref } : {}),
      };
    });
  }
  let done = false;
  const nextPicks = picks?.map((p) => {
    if (done || !same(p.feature, s.feature) || !same(p.option, s.from)) return p;
    done = true;
    return { ...p, option: s.to.name };
  });
  return { features: next, picks: nextPicks };
}
