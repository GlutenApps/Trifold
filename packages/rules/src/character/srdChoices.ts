import type { Sheet, SheetRef } from '@trifold/schema';
import { normalizeKey } from '../normalizeKey';
import type { ChoiceFeature, ChoiceOptionItem } from './build2024';
import { SKILL_NAMES } from './derive';

/**
 * The SRD classes' choice features (ADR 0085 §3, "Choice features become picks"): which features
 * ask for a pick, how many at each level, and where the options come from.
 * - **The feature's own text**, where it lists its options: Divine Order, Primal Order, the 2014
 *   Fighting Style, Metamagic and Pact Boon.
 * - **The Fighting Style feats** (2024), with the option a Paladin's or Ranger's text adds.
 * - **The character's skills**, for Expertise: a pick marks the skill.
 * - **The weapons**, for Weapon Mastery: a pick names a weapon on the feature.
 *
 * A feature whose options the snapshot does not hold (the 2024 Metamagic and Eldritch
 * Invocations) is not asked for, and stays as text on the sheet.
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
  from: 'text' | 'fightingStyle' | 'skills' | 'weapons';
  /** For weapons: which ones the class may master. */
  weapons?(w: ChoiceWeapon): boolean;
}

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
    { feature: 'Fighting Style', count: at([[1, 1]]), from: 'fightingStyle' },
    { feature: 'Weapon Mastery', count: columnRise('Weapon Mastery'), from: 'weapons' },
  ],
  paladin: [
    { feature: 'Weapon Mastery', count: at([[1, 2]]), from: 'weapons' },
    { feature: 'Fighting Style', count: at([[2, 1]]), from: 'fightingStyle' },
  ],
  ranger: [
    { feature: 'Weapon Mastery', count: at([[1, 2]]), from: 'weapons' },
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
  warlock: [{ feature: 'Pact Boon', count: at([[3, 1]]), from: 'text' }],
};

/**
 * The options a feature's text lists: `### Name` headings, or paragraphs that open with a bold
 * name (`**Protector.** …`), each with the text up to the next.
 */
export function textOptions(text: string): Array<{ name: string; text: string }> {
  const lines = text.split(/\r?\n/);
  const out: Array<{ name: string; text: string[] }> = [];
  let current: { name: string; text: string[] } | null = null;
  for (const line of lines) {
    const heading = /^#{2,4}\s*(.+?)\s*$/.exec(line);
    const bold = /^\*\*([^*]+?)\.\*\*\s*(.*)$/.exec(line);
    if (heading || bold) {
      current = { name: (heading?.[1] ?? bold![1]!).trim(), text: bold?.[2] ? [bold[2]] : [] };
      out.push(current);
    } else if (current) {
      current.text.push(line);
    }
  }
  return out.map((o) => ({ name: o.name, text: o.text.join('\n').trim() }));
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
  const rules = (edition === '2014' ? RULES_2014 : RULES_2024)[key];
  if (!rules) return undefined;
  return (level, ctx = {}) =>
    rules.flatMap((r): ChoiceFeature[] => {
      const count = r.count(level, column);
      if (count < 1) return [];
      const taken = new Set(
        (ctx.taken ?? [])
          .filter((t) => normalizeKey(t.feature) === normalizeKey(r.feature))
          .map((t) => normalizeKey(t.option)),
      );
      let options: ChoiceOptionItem[];
      if (r.from === 'skills') {
        options = (ctx.skills ?? []).map((name) => ({ name, text: '' }));
      } else if (r.from === 'weapons') {
        options = (ctx.weapons ?? [])
          .filter((w) => !r.weapons || r.weapons(w))
          .map((w) => ({ name: w.name, text: '' }));
      } else {
        options = [
          ...(r.from === 'fightingStyle'
            ? (ctx.feats ?? [])
                .filter((f) => f.fightingStyle)
                .map((f) => ({ name: f.name, text: f.text, ref: f.ref }))
            : []),
          ...textOptions(featureText(r.feature)),
        ];
      }
      const seen = new Set<string>();
      options = options
        .filter((o) => {
          const k = normalizeKey(o.name);
          if (!k || taken.has(k) || seen.has(k)) return false;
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
          ...(r.from === 'skills'
            ? { of: 'expertise' as const }
            : r.from === 'weapons'
              ? { of: 'weapon' as const }
              : {}),
        },
      ];
    });
}

/** A pick for a choice feature: the option, and what picking it does (`ChoiceFeature.of`). */
export interface ChoicePick {
  feature: string;
  option: ChoiceOptionItem;
  of?: ChoiceFeature['of'];
}

const WEAPONS_LINE = /^Weapons mastered: (.*)\n\n/;

/**
 * Writes picks onto a sheet's features and skills (ADR 0085), in place:
 * - **Expertise** marks the skill.
 * - **Weapon Mastery** names the weapons at the top of the Weapon Mastery feature's text, adding
 *   the feature to a sheet that lacks it.
 * - **Anything else** adds a feature "<Feature>: <Option>" with the option's text (and its feat's
 *   ref), unless the sheet already has one of that name.
 */
export function applyPicks(
  sheet: { features: Sheet['features']; skills: Sheet['skills'] },
  picks: readonly ChoicePick[],
  from: string,
  newId: () => string,
): void {
  const has = new Set(sheet.features.map((f) => normalizeKey(f.name)));
  const weapons = new Map<string, string[]>();
  for (const p of picks) {
    if (p.of === 'expertise') {
      const want = p.option.name.trim().toLowerCase();
      const skill = (Object.keys(SKILL_NAMES) as Array<keyof typeof SKILL_NAMES>).find(
        (k) => SKILL_NAMES[k].toLowerCase() === want,
      );
      if (skill) sheet.skills[skill] = 'expertise';
      continue;
    }
    if (p.of === 'weapon') {
      weapons.set(p.feature, [...(weapons.get(p.feature) ?? []), p.option.name]);
      continue;
    }
    const name = `${p.feature}: ${p.option.name}`;
    const key = normalizeKey(name);
    if (has.has(key)) continue;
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
    const before = WEAPONS_LINE.exec(f.text)?.[1]?.split(', ') ?? [];
    const all = [...new Set([...before, ...names])];
    sheet.features[i] = {
      ...f,
      text: `Weapons mastered: ${all.join(', ')}\n\n${f.text.replace(WEAPONS_LINE, '')}`,
    };
  }
}
