import { parseFeatureName, parseNameTags, parseSpeed } from '@trifold/rules';
import type {
  ClassRecord,
  CompendiumRecord,
  Feature,
  ItemRecord,
  Modifier,
  MonsterRecord,
  RecordKind,
  Roll,
  SimpleTrait,
  SpeciesRecord,
  Speeds,
  SpellRecord,
} from '@trifold/schema';
import type { RecordCounts } from './index';

/**
 * Compendium XML export (DATA-FORMATS.md §2.15): records back into the Lion's Den format the
 * importer reads, so a file written here works in the other apps and imports into Trifold again
 * as the same records. Each kind writes its fields in the order §2 lists them, a `text` of several
 * paragraphs as one `<text>` per paragraph, the citation as a closing `Source:` line, and the
 * unknown elements an import kept (`data.extra`) as they came. Conditions and rules have no
 * element in the format and are left out, counted.
 */

export interface CompendiumXmlOptions {
  /**
   * A licence's attribution statement, written as a comment at the top of the file: an SRD's,
   * word for word, when its records are exported.
   */
  attribution?: string | null;
}

export interface CompendiumXmlResult {
  xml: string;
  /** Records written, by kind. */
  written: RecordCounts;
  /** Records the format has no element for (conditions, rules), by kind. */
  leftOut: RecordCounts;
  /** Records whose name another record of the same kind already had, written with a number. */
  renamed: number;
}

type Child = string | null | undefined | false;

function escapeText(value: string): string {
  return (
    value
      // Control characters XML 1.0 cannot hold, even escaped.
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
  );
}

function escapeAttr(value: string): string {
  return escapeText(value).replace(/"/g, '&quot;');
}

function attrs(values: Record<string, string | undefined>): string {
  return Object.entries(values)
    .filter((e): e is [string, string] => e[1] !== undefined && e[1] !== '')
    .map(([k, v]) => ` ${k}="${escapeAttr(v)}"`)
    .join('');
}

/** `<name>value</name>`, or nothing when the value is empty. */
function field(name: string, value: string | number | undefined | null): string | null {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  return s ? `<${name}>${escapeText(s)}</${name}>` : null;
}

function element(
  name: string,
  children: Child[],
  attributes: Record<string, string | undefined> = {},
): string {
  const inner = children.filter((c): c is string => typeof c === 'string' && c.length > 0);
  return `<${name}${attrs(attributes)}>${inner.join('')}</${name}>`;
}

/**
 * Paragraphs as separate `<text>` elements (§2.1), which the importer joins with a blank line. A
 * blank line with a space, a tab or another newline beside it stays inside one element, since the
 * importer trims each element and that whitespace would be lost.
 */
function paragraphs(text: string, tag = 'text'): string[] {
  return text
    .split(/(?<=\S)\n\n(?=\S)/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<${tag}>${escapeText(p)}</${tag}>`);
}

/** The §2.9 citation line, or null when the record names no book. */
function sourceLine(record: CompendiumRecord): string | null {
  if (!record.sourceBook) return null;
  return `Source: ${record.sourceBook}${record.sourcePage !== undefined ? ` p. ${record.sourcePage}` : ''}`;
}

/** A body's paragraphs, then its citation as the last one. */
function textWithSource(text: string, record: CompendiumRecord): string[] {
  const source = sourceLine(record);
  return [...paragraphs(text), ...(source ? paragraphs(source) : [])];
}

const signed = (n: number): string => (n >= 0 ? `+${n}` : String(n));

function rolls(list: readonly Roll[]): string[] {
  return list.map(
    (r) =>
      `<roll${attrs({ description: r.description, level: r.level === undefined ? undefined : String(r.level) })}>${escapeText(r.dice)}</roll>`,
  );
}

function modifiers(list: readonly Modifier[]): string[] {
  return list.map((m) => {
    const text = m.raw.trim() || `${m.target} ${signed(m.value)}`;
    return `<modifier${attrs({ category: m.category })}>${escapeText(text)}</modifier>`;
  });
}

/**
 * A record's `extra` (DATA-FORMATS.md §1, §2.15): the raw elements an import kept because it did
 * not know them go back as they came; a plain value (the SRD's weapon mastery, a class's caster
 * type or table column, kept by the Open5e build in the same field) goes in a
 * `<trifold-extra key="…">` element, escaped, which Trifold reads back to the same value and
 * other apps pass over. Nothing is ever written as loose text inside the record.
 */
export const EXTRA_ELEMENT = 'trifold-extra';

function extras(extra: Record<string, string[]>): string[] {
  return Object.entries(extra).flatMap(([key, values]) =>
    values.map((value) =>
      isRawElement(key, value)
        ? value
        : `<${EXTRA_ELEMENT}${attrs({ key })}>${escapeText(value)}</${EXTRA_ELEMENT}>`,
    ),
  );
}

/** What collectExtra keeps: the element itself, `<key …>` or `<key/>`. */
function isRawElement(key: string, value: string): boolean {
  if (!value.startsWith(`<${key}`)) return false;
  const next = value.charAt(key.length + 1);
  return next === '>' || next === '/' || /\s/.test(next);
}

/**
 * The name the file gives a record: its own, with `[5.5e]` added to a 2024 record that lacks
 * it (§2.10), so the other apps, and Trifold, read its edition from the name.
 */
function exportName(record: CompendiumRecord): string {
  const name = record.name.trim() || record.displayName;
  if (record.edition !== '2024' || parseNameTags(name).is2024) return name;
  return `${name} [5.5e]`;
}

// ---------- monster (§2.2 to §2.6) ----------

const USES_CODE: Record<string, string> = {
  day: 'DAY',
  turn: 'TURN',
  shortRest: 'SHORT',
  longRest: 'LONG',
  rest: 'REST',
};

/**
 * A feature's name, with what the name must say that the record knows: `(Bonus Action)` on one,
 * `(Costs N Actions)` on a legendary option. Uses and recharge the name does not give go in a
 * `<recharge>` code.
 */
function monsterFeature(
  tag: string,
  feature: Feature,
  opts: { bonus?: boolean; category?: string } = {},
): string {
  let name = feature.name.trim() || feature.displayName;
  let parsed = parseFeatureName(name);
  if (feature.cost !== undefined && feature.cost > 1 && parsed.cost === undefined) {
    name = `${name} (Costs ${feature.cost} Actions)`;
  }
  if (opts.bonus && !parsed.isBonusAction) name = `${name} (Bonus Action)`;
  parsed = parseFeatureName(name);
  let recharge: string | null = null;
  if (feature.recharge && !parsed.recharge) recharge = `D${feature.recharge.min}`;
  else if (feature.uses && !parsed.uses && !parsed.recharge) {
    recharge = `${feature.uses.count}/${USES_CODE[feature.uses.per] ?? 'DAY'}`;
  }
  const triples = [
    ...feature.attacks.map(
      (a) => `${a.label}|${a.toHit === undefined ? '' : signed(a.toHit)}|${a.damage ?? ''}`,
    ),
    ...feature.rolls.map((r) => `${r.label}||${r.dice}`),
  ];
  return element(
    tag,
    [
      field('name', name),
      ...paragraphs(feature.text),
      ...triples.map((t) => field('attack', t)),
      field('recharge', recharge),
    ],
    { category: opts.category },
  );
}

const SPEED_MODES = ['walk', 'fly', 'swim', 'climb', 'burrow'] as const;

/**
 * The speed as written when it still says what the record holds, else built from the numbers,
 * which the editor changes without touching the text.
 */
function speedText(speeds: Speeds): string {
  const fromRaw = parseSpeed(speeds.raw);
  const same =
    SPEED_MODES.every((m) => fromRaw[m] === speeds[m]) &&
    !!fromRaw.hover === !!speeds.hover &&
    fromRaw.notes.join('\n') === speeds.notes.join('\n');
  if (same && speeds.raw.trim()) return speeds.raw.trim();
  const parts: string[] = [];
  for (const mode of SPEED_MODES) {
    const value = speeds[mode];
    if (value === undefined) continue;
    const notes = speeds.notes
      .filter((n) => n.startsWith(`${mode}: `))
      .map((n) => n.slice(mode.length + 2));
    if (mode === 'fly' && speeds.hover) notes.unshift('hover');
    parts.push(`${mode} ${value} ft.${notes.map((n) => ` (${n})`).join('')}`);
  }
  for (const note of speeds.notes) {
    if (!SPEED_MODES.some((m) => note.startsWith(`${m}: `))) parts.push(note);
  }
  return parts.join(', ');
}

/** A damage or condition list: commas, or semicolons when an entry holds a comma of its own. */
function damageList(entries: readonly string[]): string {
  return entries.join(entries.some((e) => e.includes(',')) ? '; ' : ', ');
}

const ABILITY_NAME: Record<string, string> = {
  str: 'Str',
  dex: 'Dex',
  con: 'Con',
  int: 'Int',
  wis: 'Wis',
  cha: 'Cha',
};

function monsterXml(record: MonsterRecord): string {
  const d = record.data;
  const traits: Feature[] = [...d.traits];
  const description = [d.description ?? '', sourceLine(record) ?? '']
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n\n');
  const legendaryHeader =
    d.legendary.actions.length > 0 || d.legendary.header
      ? element('legendary', [
          field(
            'name',
            d.legendary.perTurn !== undefined
              ? `Legendary Actions (${d.legendary.perTurn}/Turn)`
              : 'Legendary Actions',
          ),
          ...paragraphs(d.legendary.header ?? ''),
          field(
            'recharge',
            d.legendary.perTurn !== undefined ? `${d.legendary.perTurn}/TURN` : undefined,
          ),
        ])
      : null;
  return element('monster', [
    field('name', exportName(record)),
    field('size', d.size),
    field('type', d.subtype ? `${d.type} (${d.subtype})` : d.type),
    field('alignment', d.alignment),
    field('ac', d.ac ? `${d.ac.value}${d.ac.note ? ` (${d.ac.note})` : ''}` : undefined),
    field('hp', d.hp ? `${d.hp.average}${d.hp.formula ? ` (${d.hp.formula})` : ''}` : undefined),
    field('speed', speedText(d.speeds)),
    field('init', d.initiativeBonus === undefined ? undefined : signed(d.initiativeBonus)),
    field('str', d.abilities.str),
    field('dex', d.abilities.dex),
    field('con', d.abilities.con),
    field('int', d.abilities.int),
    field('wis', d.abilities.wis),
    field('cha', d.abilities.cha),
    field(
      'save',
      Object.entries(d.saves)
        .map(([k, v]) => `${ABILITY_NAME[k] ?? k} ${signed(v)}`)
        .join(', '),
    ),
    field(
      'skill',
      Object.entries(d.skills)
        .map(([k, v]) => `${k} ${signed(v)}`)
        .join(', '),
    ),
    field('vulnerable', damageList(d.damageVulnerabilities)),
    field('resist', damageList(d.damageResistances)),
    field('immune', damageList(d.damageImmunities)),
    field('conditionImmune', damageList(d.conditionImmunities)),
    field('senses', d.senses),
    field('passive', d.passivePerception),
    field('languages', d.languages),
    field('cr', d.cr),
    // 2024 blocks carry their proficiency bonus as a trait (§2.2).
    d.proficiencyBonus !== undefined &&
      element('trait', [
        field('name', 'Proficiency Bonus'),
        field('text', signed(d.proficiencyBonus)),
      ]),
    ...traits.map((f) => monsterFeature('trait', f)),
    ...d.actions.map((f) => monsterFeature('action', f)),
    ...d.bonusActions.map((f) => monsterFeature('action', f, { bonus: true })),
    ...d.reactions.map((f) => monsterFeature('reaction', f)),
    legendaryHeader,
    ...d.legendary.actions.map((f) => monsterFeature('legendary', f)),
    ...d.lair.map((f) => monsterFeature('legendary', f, { category: 'lair' })),
    field('spells', d.spellcasting?.spells.join(', ')),
    field('slots', d.spellcasting?.slots?.join(',')),
    field('description', description),
    field('environment', d.environment.join(', ')),
    field('sortname', d.sortName),
    field('ancestry', d.ancestry),
    d.isNpc && field('npc', 'YES'),
    ...extras(d.extra),
  ]);
}

// ---------- spell (§2.7) ----------

function spellXml(record: SpellRecord): string {
  const d = record.data;
  return element('spell', [
    field('name', exportName(record)),
    field('level', d.level),
    field('school', d.school),
    d.ritual && field('ritual', 'YES'),
    field('time', d.time),
    field('range', d.range),
    field('components', d.components),
    field('duration', d.duration),
    field('classes', d.classes.join(', ')),
    ...textWithSource(d.text, record),
    ...rolls(d.rolls),
    ...modifiers(d.modifiers),
    field('special', d.special),
    ...extras(d.extra),
  ]);
}

// ---------- item (§2.8) ----------

/** `detail` as written, or made from the rarity and attunement the editor sets. */
function itemDetail(d: ItemRecord['data']): string | undefined {
  if (d.detail) return d.detail;
  const parts = [d.rarity, d.requiresAttunement ? '(requires attunement)' : undefined].filter(
    Boolean,
  );
  return parts.length ? parts.join(' ') : undefined;
}

function itemXml(record: ItemRecord): string {
  const d = record.data;
  if (d.contents.length > 0) {
    // An equipment pack is a `<container>` of `<item>` entries, as in the SRD file (§2.8).
    return element('container', [
      field('name', exportName(record)),
      ...textWithSource(d.text, record),
      ...d.contents.map((c) =>
        element('item', [field('name', c.name), field('quantity', c.quantity)]),
      ),
      ...extras(d.extra),
    ]);
  }
  return element('item', [
    field('name', exportName(record)),
    field('type', d.typeCode),
    d.magic && field('magic', 'YES'),
    field('detail', itemDetail(d)),
    field('weight', d.weight),
    field('value', d.value),
    field('ac', d.ac),
    field('strength', d.strength),
    d.stealthDisadvantage && field('stealth', 'YES'),
    field('dmg1', d.dmg1),
    field('dmg2', d.dmg2),
    field('dmgType', d.dmgType),
    field('property', d.properties.join(',')),
    field('range', d.range),
    ...textWithSource(d.text, record),
    ...rolls(d.rolls),
    ...modifiers(d.modifiers),
    ...extras(d.extra),
  ]);
}

// ---------- feat, species, background (§2.11, §2.13) ----------

function traitXml(t: SimpleTrait, extraText?: string | null): string {
  return element(
    'trait',
    [
      field('name', t.name),
      ...paragraphs(t.text),
      ...(extraText ? paragraphs(extraText) : []),
      ...rolls(t.rolls),
      ...modifiers(t.modifiers),
    ],
    { category: t.category },
  );
}

/** Traits, the last one closing with the record's citation (§2.9). */
function citedTraitsXml(record: CompendiumRecord, traits: readonly SimpleTrait[]): string[] {
  const source = sourceLine(record);
  return traits.map((t, i) => traitXml(t, i === traits.length - 1 ? source : null));
}

function speciesXml(record: SpeciesRecord): string {
  const d = record.data;
  return element('race', [
    field('name', exportName(record)),
    field('size', d.size),
    field('speed', d.speed),
    field('ability', d.ability),
    field('proficiency', d.proficiency),
    field('spellAbility', d.spellAbility),
    field('spells', d.spells.join(', ')),
    field('languages', d.languages),
    field('weapons', d.weapons),
    field('tools', d.tools),
    field('armor', d.armor),
    field('resist', d.resist),
    field('vulnerable', d.vulnerable),
    field('conditionResist', d.conditionResist),
    field('conditionImmune', d.conditionImmune),
    field('speedOther', d.speedOther),
    field('ancestry', d.ancestry),
    ...citedTraitsXml(record, d.traits),
    ...extras(d.extra),
  ]);
}

// ---------- class (§2.12) ----------

function classXml(record: ClassRecord): string {
  const d = record.data;
  return element('class', [
    field('name', exportName(record)),
    field('hd', d.hd),
    field('proficiency', d.proficiency),
    field('numSkills', d.numSkills),
    field('armor', d.armor),
    field('weapons', d.weapons),
    field('tools', d.tools),
    field('wealth', d.wealth),
    field('spellAbility', d.spellAbility),
    field('slotsReset', d.slotsReset),
    ...d.levels.map((l) =>
      element(
        'autolevel',
        [
          l.slots &&
            element('slots', [escapeText(l.slots.values.join(','))], {
              optional: l.slots.optional ? 'YES' : undefined,
            }),
          ...l.features.map((f) =>
            element(
              'feature',
              [
                field('name', f.name),
                ...paragraphs(f.text),
                field('special', f.special),
                ...rolls(f.rolls),
                ...modifiers(f.modifiers),
              ],
              { optional: f.optional ? 'YES' : undefined },
            ),
          ),
          ...l.counters.map((c) =>
            element('counter', [
              field('name', c.name),
              field('value', c.value),
              field('reset', c.reset),
              field('subclass', c.subclass),
            ]),
          ),
        ],
        { level: String(l.level), scoreImprovement: l.scoreImprovement ? 'YES' : undefined },
      ),
    ),
    ...extras(d.extra),
  ]);
}

function recordXml(record: CompendiumRecord): string | null {
  switch (record.kind) {
    case 'monster':
      return monsterXml(record);
    case 'spell':
      return spellXml(record);
    case 'item':
      return itemXml(record);
    case 'feat': {
      const d = record.data;
      return element('feat', [
        field('name', exportName(record)),
        field('prerequisite', d.prerequisite),
        ...textWithSource(d.text, record),
        field('proficiency', d.proficiency),
        field('special', d.special),
        ...rolls(d.rolls),
        ...modifiers(d.modifiers),
        ...extras(d.extra),
      ]);
    }
    case 'species':
      return speciesXml(record);
    case 'background': {
      const d = record.data;
      return element('background', [
        field('name', exportName(record)),
        field('proficiency', d.proficiency),
        ...citedTraitsXml(record, d.traits),
        ...modifiers(d.modifiers),
        field('ancestry', d.ancestry),
        ...extras(d.extra),
      ]);
    }
    case 'class':
      return classXml(record);
    case 'condition':
    case 'rule':
      return null;
  }
}

/** Kinds in the order a file lists them. */
const ORDER: readonly RecordKind[] = [
  'class',
  'species',
  'background',
  'feat',
  'spell',
  'item',
  'monster',
];

function bump(counts: RecordCounts, kind: RecordKind): void {
  counts[kind] = (counts[kind] ?? 0) + 1;
}

/**
 * Writes records as one `<compendium version="5" auto_indent="NO">` file, kinds grouped, each
 * kind by name. Names are unique per kind: a second record of a name is written as "Name 2".
 */
export function writeCompendiumXml(
  records: readonly CompendiumRecord[],
  options: CompendiumXmlOptions = {},
): CompendiumXmlResult {
  const written: RecordCounts = {};
  const leftOut: RecordCounts = {};
  let renamed = 0;
  const lines: string[] = ['<?xml version="1.0" encoding="UTF-8"?>'];
  if (options.attribution) {
    // `--` may not appear inside a comment.
    lines.push(`<!-- ${options.attribution.replace(/--/g, '- -')} -->`);
  }
  lines.push('<compendium version="5" auto_indent="NO">');
  const sorted = [...records].sort(
    (a, b) =>
      (ORDER.indexOf(a.kind) + 1 || 99) - (ORDER.indexOf(b.kind) + 1 || 99) ||
      a.displayName.localeCompare(b.displayName) ||
      a.id.localeCompare(b.id),
  );
  const seen = new Map<string, Set<string>>();
  for (const original of sorted) {
    let record = original;
    const names = seen.get(record.kind) ?? new Set<string>();
    seen.set(record.kind, names);
    const name = exportName(record);
    if (names.has(name.toLowerCase())) {
      let n = 2;
      const tags = parseNameTags(name);
      const base = tags.is2024 ? name.replace(/\s*\[5\.5e\]\s*$/i, '') : name;
      const numbered = (i: number) => `${base} ${i}${tags.is2024 ? ' [5.5e]' : ''}`;
      while (names.has(numbered(n).toLowerCase())) n += 1;
      record = { ...record, name: numbered(n) };
      renamed += 1;
    }
    const xml = recordXml(record);
    if (xml === null) {
      bump(leftOut, record.kind);
      continue;
    }
    names.add(exportName(record).toLowerCase());
    bump(written, record.kind);
    lines.push(`  ${xml}`);
  }
  lines.push('</compendium>', '');
  return { xml: lines.join('\n'), written, leftOut, renamed };
}
