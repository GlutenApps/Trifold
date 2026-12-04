import type { ClassRecord } from '@trifold/schema';
import { normalizeKey } from '../normalizeKey';
import {
  readClass,
  type CasterType,
  type ChoiceFeature,
  type ClassOption,
  type LimitedUse,
} from './build2024';
import { readSubclass, type SubclassOption } from './levelUp';

/**
 * Class definitions from an imported XML book (ADR 0085, DATA-FORMATS.md §2.12). The XML writes a
 * class as many `<autolevel>` blocks a level: the class's own features (`Level 3: Action Surge`),
 * then, for each subclass, an optional declaration (`Fighter Subclass: Champion`) and optional
 * features ending in the subclass's name in brackets, which can nest
 * (`Level 3: Curving Shot (Arcane Archer (Legacy))`). This reads them into the same options the
 * SRD's records give. Pure and lenient: what it cannot place is left out, never thrown.
 */

export interface ClassDefinitions {
  classes: ClassOption[];
  subclasses: SubclassOption[];
}

type Feature = { name: string; text: string };

const LEVEL_PREFIX = /^level\s*\d+\s*:\s*/i;
/** "Becoming a Fighter as a Level 1 Character" and the like: the core traits, as text. */
const INTRO = /^becoming an? /i;
const DECLARATION = /^(.+?)\s+subclass\s*:\s*(.+)$/i;
const SPELLCASTING = /^(spellcasting|pact magic)\b/i;
/** Counters that count spells or the like rather than uses: Spells Known, Knacks Known. */
const NOT_USES = /\b(known|prepared)$/i;

/**
 * The record is written the XML way: a level in more than one block, a level prefix on a feature,
 * or an optional feature. The SRD snapshot writes one block a level and no optional features.
 */
export function isImportedClass(record: ClassRecord): boolean {
  const levels = record.data.levels;
  return (
    new Set(levels.map((l) => l.level)).size < levels.length ||
    levels.some((l) => l.features.some((f) => f.optional || LEVEL_PREFIX.test(f.name)))
  );
}

/**
 * A name's trailing bracket group, balanced: `Curving Shot (Arcane Archer (Legacy))` gives
 * `Curving Shot` and `Arcane Archer (Legacy)`. Null when the name does not end in one.
 */
export function trailingGroup(name: string): { head: string; group: string } | null {
  const s = name.trim();
  if (!s.endsWith(')')) return null;
  let depth = 0;
  for (let i = s.length - 1; i >= 0; i -= 1) {
    if (s[i] === ')') depth += 1;
    else if (s[i] === '(') {
      depth -= 1;
      if (depth === 0) return { head: s.slice(0, i).trim(), group: s.slice(i + 1, -1).trim() };
    }
  }
  return null;
}

/** A subclass's name compared whole, brackets kept: `Hearth Domain (HB)` is not `Hearth Domain`. */
const nameKey = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const strip = (name: string) => name.replace(LEVEL_PREFIX, '').replace(/\s+/g, ' ').trim();

function pushUnique(map: Map<number, Feature[]>, level: number, feature: Feature): void {
  const list = map.get(level) ?? [];
  const key = normalizeKey(feature.name);
  if (key && !list.some((f) => normalizeKey(f.name) === key)) list.push(feature);
  map.set(level, list);
}

/** A slot table, by level: the latest level at or below the one asked, slots without cantrips. */
function slotTable(rows: Map<number, number[]>): ((level: number) => number[]) | undefined {
  if (![...rows.values()].some((v) => v.slice(1).some((n) => n > 0))) return undefined;
  return (level) => {
    for (let l = Math.min(20, Math.max(1, level)); l >= 1; l -= 1) {
      const row = rows.get(l);
      if (row) return row.slice(1);
    }
    return [];
  };
}

/** A table written at the levels it changes: the latest at or below a level. */
function latest<T>(rows: Map<number, T>, level: number): T | undefined {
  for (let l = Math.min(20, Math.max(1, level)); l >= 1; l -= 1) {
    const row = rows.get(l);
    if (row !== undefined) return row;
  }
  return undefined;
}

type Counters = Map<string, { name: string; rows: Map<number, { value: number; reset?: string }> }>;

function addCounter(
  into: Counters,
  level: number,
  c: { name: string; value: number; reset?: string | undefined },
): void {
  const key = normalizeKey(c.name);
  if (!key) return;
  const entry = into.get(key) ?? { name: c.name.trim(), rows: new Map() };
  if (!entry.rows.has(level))
    entry.rows.set(level, { value: c.value, ...(c.reset ? { reset: c.reset } : {}) });
  into.set(key, entry);
}

/** Limited uses at a level: each counter with a rest, at its latest written value. */
function usesTable(counters: Counters): ((level: number) => LimitedUse[]) | undefined {
  const uses = [...counters.values()].filter(
    (c) => !NOT_USES.test(c.name) && [...c.rows.values()].some((r) => r.reset),
  );
  if (!uses.length) return undefined;
  return (level) =>
    uses.flatMap((c) => {
      const row = latest(c.rows, level);
      if (!row || row.value < 1) return [];
      return [
        {
          name: c.name,
          max: Math.min(99, row.value),
          reset: /^s/i.test(row.reset ?? '') ? ('short' as const) : ('long' as const),
        },
      ];
    });
}

/** The book a feature's text names on its Source line: "Source: Some Book p. 52". */
function sourceBook(text: string): string | undefined {
  const m = /^\s*source:\s*(.+?)(?:\s+p\.?\s*\d+.*)?\s*$/im.exec(text);
  return m?.[1]?.trim() || undefined;
}

/** Starting equipment from the core traits text: the lines lettered (A), (B), (C). */
function introEquipment(text: string): string[] {
  const at = text.search(/equipment/i);
  if (at < 0) return [];
  const out: string[] = [];
  for (const line of text.slice(at).split(/\r?\n/)) {
    const m = /^\W*\(([A-Z])\)\s*(.+?)\s*$/.exec(line);
    if (m) out.push(`${m[1]}: ${m[2]!.replace(/\.$/, '')}`);
  }
  return out;
}

/**
 * The caster type a slot table follows: one slot level at a time is Pact Magic; a full caster
 * reaches spell level ceil(level / 2) from 3rd level on, and a half caster does not.
 */
function casterTypeOf(rows: Map<number, number[]>): CasterType {
  const tables = [...rows.entries()].map(([level, v]) => ({ level, slots: v.slice(1) }));
  if (!tables.some((t) => t.slots.some((n) => n > 0))) return 'NONE';
  if (tables.every((t) => t.slots.filter((n) => n > 0).length <= 1)) return 'PACT';
  const highest = (slots: number[]) => slots.reduce((top, n, i) => (n > 0 ? i + 1 : top), 0);
  const full = tables.some((t) => t.level >= 3 && highest(t.slots) >= Math.ceil(t.level / 2));
  return full ? 'FULL' : 'HALF';
}

/**
 * An XML-shaped class record as a class and its subclasses; null when it lacks the core traits
 * (hit die and skill count) a class needs.
 */
export function readImportedClass(record: ClassRecord): ClassDefinitions | null {
  const read = readClass(record);
  if (!read) return null;
  // A book's class counts its uses and offers its choices from its own record, never the SRD
  // class of its key's.
  const { uses: _srdUses, choices: _srdChoices, ...base } = read;
  const levels = [...record.data.levels].sort((a, b) => a.level - b.level);

  // The subclasses, from their declarations.
  const declared = new Map<string, { name: string; level: number; book?: string }>();
  let headingLevel: number | null = null;
  for (const al of levels) {
    for (const f of al.features) {
      const name = strip(f.name);
      const m = DECLARATION.exec(name);
      if (!m) continue;
      if (f.optional && !LEVEL_PREFIX.test(f.name)) {
        const sub = m[2]!.trim();
        const book = sourceBook(f.text);
        if (sub && !declared.has(nameKey(sub)))
          declared.set(nameKey(sub), { name: sub, level: al.level, ...(book ? { book } : {}) });
      }
    }
    if (headingLevel === null) {
      const heading = al.features.find(
        (f) => !f.optional && /\bsubclass(es)?$/i.test(strip(f.name)),
      );
      if (heading) headingLevel = al.level;
    }
  }

  const own = new Map<number, Feature[]>();
  const bySub = new Map<string, Map<number, Feature[]>>();
  /** Options for a feature of the class's own (`Level 1: Divine Order: Protector`). */
  const options: Array<{ level: number; base: string; option: Feature }> = [];
  let intro = '';
  const subOf = (name: string): { key: string; head: string } | null => {
    const g = trailingGroup(name);
    return g && declared.has(nameKey(g.group)) ? { key: nameKey(g.group), head: g.head } : null;
  };

  for (const al of levels) {
    // A feature with no bracket group belongs with its autolevel's subclass, if there is one.
    const owners = new Set<string>();
    for (const f of al.features) {
      if (!f.optional) continue;
      const name = strip(f.name);
      const decl = DECLARATION.exec(name);
      if (decl && !LEVEL_PREFIX.test(f.name)) owners.add(nameKey(decl[2]!));
      const s = subOf(name);
      if (s) owners.add(s.key);
    }
    const sibling = owners.size === 1 ? [...owners][0]! : null;

    for (const f of al.features) {
      const name = strip(f.name);
      if (INTRO.test(name)) intro ||= f.text;
      if (!name || INTRO.test(name)) continue;
      if (!f.optional) {
        pushUnique(own, al.level, { name, text: f.text });
        continue;
      }
      if (!LEVEL_PREFIX.test(f.name)) continue; // a declaration, or a note without a level
      const s = subOf(name);
      const key = s?.key ?? sibling;
      if (!key) {
        // A choice option, or a feature no subclass claims.
        const i = name.indexOf(':');
        if (i > 0)
          options.push({
            level: al.level,
            base: name.slice(0, i).trim(),
            option: { name: name.slice(i + 1).trim(), text: f.text },
          });
        continue;
      }
      const map = bySub.get(key) ?? new Map<number, Feature[]>();
      pushUnique(map, al.level, { name: s?.head ?? name, text: f.text });
      bySub.set(key, map);
    }
  }

  // A part of a feature the class already has ("Channel Divinity: Turn Undead") is not its own.
  const ownNames = new Map<string, number>();
  for (const [level, list] of [...own.entries()].sort((a, b) => a[0] - b[0])) {
    for (const f of list)
      if (!ownNames.has(normalizeKey(f.name))) ownNames.set(normalizeKey(f.name), level);
  }
  for (const [level, list] of own) {
    own.set(
      level,
      list.filter((f) => {
        const i = f.name.indexOf(':');
        if (i < 0) return true;
        const at = ownNames.get(normalizeKey(f.name.slice(0, i)));
        return at === undefined || at > level;
      }),
    );
  }

  // Choices: options of a feature the class has at that level or before.
  const choiceRows = new Map<number, ChoiceFeature[]>();
  for (const o of options) {
    const at = ownNames.get(normalizeKey(o.base));
    if (at === undefined || at > o.level || !o.option.name) continue;
    const list = choiceRows.get(o.level) ?? [];
    let choice = list.find((c) => normalizeKey(c.feature) === normalizeKey(o.base));
    if (!choice) {
      const feature =
        (own.get(at) ?? []).find((f) => normalizeKey(f.name) === normalizeKey(o.base))?.name ??
        o.base;
      choice = { feature, options: [] };
      list.push(choice);
    }
    if (!choice.options.some((x) => normalizeKey(x.name) === normalizeKey(o.option.name)))
      choice.options.push(o.option);
    choiceRows.set(o.level, list);
  }
  const multiple = (list: ChoiceFeature[]) => list.filter((c) => c.options.length > 1);

  // Counters: the class's own, and each subclass's (`<subclass>`).
  const classCounters: Counters = new Map();
  const subCounters = new Map<string, Counters>();
  for (const al of levels) {
    for (const c of al.counters ?? []) {
      const sub = c.subclass?.trim();
      if (sub) {
        if (!declared.has(nameKey(sub))) continue;
        const into: Counters = subCounters.get(nameKey(sub)) ?? new Map();
        addCounter(into, al.level, c);
        subCounters.set(nameKey(sub), into);
      } else addCounter(classCounters, al.level, c);
    }
  }
  const classUses = usesTable(classCounters);
  const counted = (pattern: RegExp, level: number) => {
    const c = [...classCounters.values()].find((x) => pattern.test(x.name));
    const row = c ? latest(c.rows, level) : undefined;
    return row && row.value > 0 ? String(row.value) : '';
  };

  // Slots: the class's own, and a casting subclass's (`optional="YES"`).
  const classSlots = new Map<number, number[]>();
  const subclassSlots = new Map<number, number[]>();
  for (const al of levels) {
    if (!al.slots) continue;
    const into = al.slots.optional ? subclassSlots : classSlots;
    if (!into.has(al.level)) into.set(al.level, al.slots.values);
  }
  const ownSlots = slotTable(classSlots);
  const castingSlots = slotTable(subclassSlots);
  const cantrips = (level: number) => {
    const row = latest(classSlots, level);
    return row?.[0] ? String(row[0]) : '';
  };
  const equipment = introEquipment(intro);
  const primary = /primary ability:\s*([^\n]+)/i.exec(intro)?.[1]?.trim();

  const cls: ClassOption = {
    ...base,
    casterType: casterTypeOf(classSlots),
    subclassLevel:
      headingLevel ??
      (declared.size
        ? Math.min(...[...declared.values()].map((d) => d.level))
        : base.subclassLevel),
    asiLevels: [...new Set(base.asiLevels)].sort((a, b) => a - b),
    ...(equipment.length ? { equipment } : {}),
    ...(primary && !base.primaryAbility ? { primaryAbility: primary } : {}),
    column: (name, level) =>
      /^cantrips( known)?$/i.test(name)
        ? cantrips(level)
        : /^prepared spells$/i.test(name)
          ? counted(/^spells prepared$/i, level) || counted(/^spells known$/i, level)
          : /^spells known$/i.test(name)
            ? counted(/^spells known$/i, level)
            : '',
    features: (level) => own.get(level) ?? [],
    ...(ownSlots ? { slots: ownSlots } : {}),
    ...(classUses ? { uses: classUses } : {}),
    ...(choiceRows.size
      ? { choices: (level: number) => multiple(choiceRows.get(level) ?? []) }
      : {}),
  };

  // Subclasses whose names have no brackets first, so "Knowledge Domain" is found before
  // "Knowledge Domain (Legacy)" when a sheet names neither.
  const subclasses: SubclassOption[] = [...declared.entries()]
    .map(([key, d]) => {
      const map = bySub.get(key) ?? new Map<number, Feature[]>();
      const casts = [...map.values()].some((list) => list.some((f) => SPELLCASTING.test(f.name)));
      const counters = subCounters.get(key);
      const uses = counters ? usesTable(counters) : undefined;
      const book = d.book ?? cls.book;
      return {
        key: normalizeKey(d.name),
        name: d.name,
        of: cls.name,
        features: (level: number) => map.get(level) ?? [],
        ...(casts && castingSlots ? { slots: castingSlots } : {}),
        ...(book ? { book } : {}),
        sourceId: record.sourceId,
        ...(uses ? { uses } : {}),
      };
    })
    .sort((a, b) => Number(a.name.includes('(')) - Number(b.name.includes('(')));

  return { classes: [cls], subclasses };
}

/**
 * Any class record as definitions, whatever wrote it: an SRD subclass record, an XML-shaped
 * class (an imported book, or homebrew copied from one), or an SRD-shaped class.
 */
export function readClassDefinitions(record: ClassRecord): ClassDefinitions {
  const sub = readSubclass(record);
  if (sub) return { classes: [], subclasses: [sub] };
  if (isImportedClass(record)) return readImportedClass(record) ?? { classes: [], subclasses: [] };
  const cls = readClass(record);
  return { classes: cls ? [cls] : [], subclasses: [] };
}

/**
 * Definitions from groups of records, the first group's first (ADR 0085): a class key's first
 * readable class wins, so an imported or homebrew class stands in for the SRD's; every subclass
 * is kept, earlier groups' first, so a sheet's subclass is found in its own book first.
 */
export function classDefinitionsFrom(
  ...groups: ReadonlyArray<readonly ClassRecord[]>
): ClassDefinitions {
  const classes: ClassOption[] = [];
  const subclasses: SubclassOption[] = [];
  const seen = new Set<string>();
  for (const group of groups) {
    for (const record of group) {
      const d = readClassDefinitions(record);
      for (const cls of d.classes) {
        if (seen.has(cls.key)) continue;
        seen.add(cls.key);
        classes.push(cls);
      }
      subclasses.push(...d.subclasses);
    }
  }
  return { classes, subclasses };
}
