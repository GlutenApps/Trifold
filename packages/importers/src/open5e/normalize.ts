import {
  ABILITY_BY_NAME,
  abilityByName,
  ABILITY_NAMES,
  SKILL_NAMES,
  findAttacksInText,
  normalizeCr,
  normalizeKey,
  parseDamageList,
  xpForCr,
} from '@trifold/rules';
import type {
  Attack,
  ClassLevel,
  CompendiumRecord,
  Edition,
  Feature,
  MonsterData,
  SimpleTrait,
  Size,
} from '@trifold/schema';
import { RECORD_SCHEMA_VERSION } from '@trifold/schema';
import { equipmentOptions } from '@trifold/rules';
import { attackFromText, featureBase } from '../compendium/feature';
import { spellRolls } from './spellRolls';
import type {
  O5eAction,
  O5eAttack,
  O5eBackground,
  O5eBase,
  O5eClass,
  O5eCondition,
  O5eRuleset,
  O5eCreature,
  O5eFeat,
  O5eItem,
  O5eKind,
  O5eSpecies,
  O5eSpell,
} from './types';

/**
 * Open5e v2 JSON to Trifold records (DATA-FORMATS.md §4), used by the build-time SRD fetch and
 * never at runtime. Open5e records are structured, so most fields map directly; action text is
 * still run through the §2.5 attack and save patterns because the text is more reliable than
 * the structured attack data, which only fills gaps. The output matches the compendium
 * importer's shapes so both feed the same index.
 */
export interface Open5eContext {
  /** Trifold source id, e.g. `srd-2024`. */
  sourceId: string;
  edition: Edition;
  /** Document name used as the citation (`System Reference Document 5.2`). */
  sourceBook: string;
  warn(message: string): void;
}

// ---------- shared ----------

function header(raw: O5eBase, ctx: Open5eContext, kind: string) {
  const name = raw.name.trim();
  return {
    schemaVersion: RECORD_SCHEMA_VERSION as 1,
    // Open5e keys are unique per endpoint only (a monster, an item and a class can share one).
    id: `${ctx.sourceId}:${kind}:${raw.key}`,
    key: normalizeKey(name),
    name,
    displayName: name,
    sourceId: ctx.sourceId,
    sourceBook: ctx.sourceBook,
    edition: ctx.edition,
    tags: [] as string[],
  };
}

function text(value: string | null | undefined): string {
  return (value ?? '').replace(/\r\n/g, '\n').trim();
}

function titleCase(snake: string): string {
  return snake
    .split('_')
    .map((w) => (w.length ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(' ');
}

const SIZE_KEY: Record<string, Size> = {
  tiny: 'T',
  small: 'S',
  medium: 'M',
  large: 'L',
  huge: 'H',
  gargantuan: 'G',
};

function crString(cr: number | null | undefined): string {
  if (cr === null || cr === undefined) return '';
  return normalizeCr(cr) ?? String(cr);
}

function dice(
  count: number | null | undefined,
  die: string | null | undefined,
  bonus: number | null | undefined,
): string | undefined {
  const sides = /^d?(\d+)$/i.exec((die ?? '').trim())?.[1];
  if (!count || !sides) return bonus ? String(bonus) : undefined;
  const mod = bonus ? (bonus > 0 ? `+${bonus}` : `${bonus}`) : '';
  return `${count}d${sides}${mod}`;
}

// ---------- creatures ----------

function usageFrom(action: O5eAction, feature: Feature): void {
  const limits = action.usage_limits;
  if (!limits?.type) return;
  const param = limits.param ?? undefined;
  switch (limits.type) {
    case 'RECHARGE_ON_ROLL':
      if (param && param >= 1 && param <= 6) feature.recharge = { min: param, max: 6 };
      break;
    case 'PER_DAY':
      if (param) feature.uses = { count: param, per: 'day' };
      break;
    case 'RECHARGE_AFTER_REST':
      feature.uses = { count: param ?? 1, per: 'rest' };
      break;
    default:
      break;
  }
}

function attackFrom(
  raw: O5eAttack,
  body: string,
  index: number,
  fallbackLabel: string,
): Attack | null {
  const textAttacks = findAttacksInText(body);
  const fromText = textAttacks[index];
  // The stat block text is the authority; Open5e's structured attack data is incomplete in
  // places (missing damage bonuses, wrong damage types), so it only fills gaps.
  const damage =
    fromText?.damage ?? dice(raw.damage_die_count, raw.damage_die_type, raw.damage_bonus);
  const toHit = fromText?.toHit ?? raw.to_hit_mod ?? undefined;
  if (damage === undefined && toHit === undefined) return null;
  const attack: Attack = {
    label: (raw.name ?? fallbackLabel).replace(/\s+attack$/i, '').trim() || fallbackLabel,
    extraDamage: [],
  };
  if (toHit !== undefined) attack.toHit = toHit;
  if (damage !== undefined) attack.damage = damage;
  // The text is the authority for damage types; structured types are wrong in places.
  const damageType = fromText?.damageType ?? raw.damage_type?.key ?? undefined;
  if (damageType) attack.damageType = damageType.toLowerCase();
  if (fromText?.reach) attack.reach = fromText.reach;
  else if (raw.reach) attack.reach = `${raw.reach} ft`;
  if (fromText?.range) attack.range = fromText.range;
  else if (raw.range)
    attack.range = raw.long_range ? `${raw.range}/${raw.long_range} ft` : `${raw.range} ft`;
  const extra = dice(raw.extra_damage_die_count, raw.extra_damage_die_type, raw.extra_damage_bonus);
  if (fromText && fromText.extraDamage.length > 0) attack.extraDamage = fromText.extraDamage;
  else if (extra) {
    const extraType = raw.extra_damage_type?.key ?? undefined;
    attack.extraDamage = [{ damage: extra, ...(extraType ? { damageType: extraType } : {}) }];
  }
  return attack;
}

function featureFrom(name: string, body: string, action?: O5eAction): Feature {
  const { feature, parsed } = featureBase(name, body);
  if (action) {
    usageFrom(action, feature);
    if ((action.legendary_action_cost ?? 1) > 1)
      feature.cost = action.legendary_action_cost ?? undefined;
    (action.attacks ?? []).forEach((a, i) => {
      const attack = attackFrom(a, body, i, parsed.displayName);
      if (attack) feature.attacks.push(attack);
    });
    if (feature.attacks.length === 0 && !(action.attacks ?? []).length) {
      for (const a of findAttacksInText(body)) {
        feature.attacks.push(attackFromText(parsed.displayName, a));
      }
    }
  }
  return feature;
}

function sensesText(raw: O5eCreature): string {
  const parts: string[] = [];
  if (raw.blindsight_range) parts.push(`blindsight ${raw.blindsight_range} ft.`);
  if (raw.darkvision_range) parts.push(`darkvision ${raw.darkvision_range} ft.`);
  if (raw.tremorsense_range) parts.push(`tremorsense ${raw.tremorsense_range} ft.`);
  if (raw.truesight_range) parts.push(`truesight ${raw.truesight_range} ft.`);
  return parts.join(', ');
}

/**
 * A creature to a monster record. Missing ability scores, CR or size warn and get defaults;
 * actions are split by `action_type` into actions, bonus actions, reactions, legendary and
 * lair; XP comes from Open5e when present, else from the CR table.
 */
export function normalizeCreature(raw: O5eCreature, ctx: Open5eContext): CompendiumRecord {
  const abilities = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };
  for (const [name, key] of Object.entries(ABILITY_BY_NAME)) {
    const value = raw.ability_scores?.[name];
    if (typeof value === 'number') abilities[key] = value;
    else ctx.warn(`${raw.name}: missing ${key}`);
  }
  const saves: Partial<Record<'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha', number>> = {};
  for (const [name, value] of Object.entries(raw.saving_throws ?? {})) {
    const key = abilityByName(name);
    if (key && typeof value === 'number') saves[key] = value;
  }
  const skills: Record<string, number> = {};
  for (const [name, value] of Object.entries(raw.skill_bonuses ?? {})) {
    if (typeof value === 'number') skills[titleCase(name)] = value;
  }

  const traits: Feature[] = (raw.traits ?? []).map((t) => featureFrom(text(t.name), text(t.desc)));
  const actions: Feature[] = [];
  const bonusActions: Feature[] = [];
  const reactions: Feature[] = [];
  const legendaryActions: Feature[] = [];
  const lair: Feature[] = [];
  for (const a of raw.actions ?? []) {
    const feature = featureFrom(text(a.name), text(a.desc), a);
    switch ((a.action_type ?? 'ACTION').toUpperCase()) {
      case 'BONUS_ACTION':
        feature.tags.push('bonus-action');
        bonusActions.push(feature);
        break;
      case 'REACTION':
        reactions.push(feature);
        break;
      case 'LEGENDARY_ACTION':
        legendaryActions.push(feature);
        break;
      case 'LAIR_ACTION':
        lair.push(feature);
        break;
      default:
        actions.push(feature);
    }
  }
  const hasAttacks = [...actions, ...bonusActions, ...reactions, ...legendaryActions].some(
    (f) => f.attacks.length > 0,
  );

  const cr = crString(raw.challenge_rating);
  if (!cr) ctx.warn(`${raw.name}: missing cr`);
  const sizeKey = (raw.size?.key ?? '').toLowerCase();
  const size = SIZE_KEY[sizeKey] ?? null;
  if (!size) ctx.warn(`${raw.name}: unknown size "${sizeKey}"`);

  const speed = raw.speed ?? {};
  const num = (v: unknown): number | undefined => (typeof v === 'number' && v > 0 ? v : undefined);
  const speeds: MonsterData['speeds'] = {
    notes: [],
    raw: Object.entries(speed)
      .filter(([k, v]) => k !== 'unit' && typeof v === 'number' && v > 0)
      .map(([k, v]) => (k === 'walk' ? `${v} ft.` : `${k} ${v} ft.`))
      .join(', '),
  };
  if (num(speed['walk']) !== undefined) speeds.walk = num(speed['walk']);
  if (num(speed['fly']) !== undefined) speeds.fly = num(speed['fly']);
  if (num(speed['swim']) !== undefined) speeds.swim = num(speed['swim']);
  if (num(speed['climb']) !== undefined) speeds.climb = num(speed['climb']);
  if (num(speed['burrow']) !== undefined) speeds.burrow = num(speed['burrow']);
  if (raw.speed_all?.['hover'] === true) speeds.hover = true;

  const ri = raw.resistances_and_immunities ?? {};
  const description = text(raw.desc);
  const data: MonsterData = {
    size,
    type: (raw.type?.key ?? raw.type?.name ?? '').toLowerCase(),
    ...(raw.subcategory ? { subtype: raw.subcategory } : {}),
    alignment: text(raw.alignment),
    ac:
      raw.armor_class != null
        ? { value: raw.armor_class, ...(raw.armor_detail ? { note: raw.armor_detail } : {}) }
        : null,
    hp:
      raw.hit_points != null
        ? {
            average: raw.hit_points,
            ...(raw.hit_dice ? { formula: raw.hit_dice.replace(/\s+/g, '') } : {}),
          }
        : null,
    speeds,
    abilities,
    saves,
    skills,
    ...(raw.proficiency_bonus != null ? { proficiencyBonus: raw.proficiency_bonus } : {}),
    ...(raw.initiative_bonus != null ? { initiativeBonus: raw.initiative_bonus } : {}),
    senses: sensesText(raw),
    ...(raw.passive_perception != null ? { passivePerception: raw.passive_perception } : {}),
    languages: text(raw.languages?.as_string),
    cr,
    xp: raw.experience_points ?? xpForCr(cr, { hasAttacks }) ?? 0,
    damageVulnerabilities: parseDamageList(ri.damage_vulnerabilities_display ?? ''),
    damageResistances: parseDamageList(ri.damage_resistances_display ?? ''),
    damageImmunities: parseDamageList(ri.damage_immunities_display ?? ''),
    conditionImmunities: parseDamageList(ri.condition_immunities_display ?? ''),
    environment: (raw.environments ?? [])
      .map((e) => (e.key ?? e.name ?? '').toLowerCase())
      .filter(Boolean),
    isNpc: false,
    ...(description ? { description } : {}),
    traits,
    actions,
    bonusActions,
    reactions,
    legendary: { ...(legendaryActions.length ? { perTurn: 3 } : {}), actions: legendaryActions },
    lair,
    extra: {},
  };
  return { ...header(raw, ctx, 'monster'), kind: 'monster', data };
}

// ---------- spells ----------

const SCHOOL_CODE: Record<string, string> = {
  abjuration: 'A',
  conjuration: 'C',
  divination: 'D',
  enchantment: 'EN',
  evocation: 'EV',
  illusion: 'I',
  necromancy: 'N',
  transmutation: 'T',
};

export function normalizeSpell(raw: O5eSpell, ctx: Open5eContext): CompendiumRecord {
  const components: string[] = [];
  if (raw.verbal) components.push('V');
  if (raw.somatic) components.push('S');
  if (raw.material) components.push(raw.material_specified ? `M (${raw.material_specified})` : 'M');
  const duration = text(raw.duration);
  const level = raw.level ?? 0;
  // Damage, healing, a cantrip's steps and the caster's modifier (DATA-FORMATS.md §4).
  const rolls = spellRolls(raw, text(raw.desc), text(raw.higher_level));
  const body = [
    text(raw.desc),
    raw.higher_level ? `Using a Higher-Level Spell Slot. ${text(raw.higher_level)}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  const castingTime = text(raw.casting_time);
  return {
    ...header(raw, ctx, 'spell'),
    kind: 'spell',
    data: {
      level: Math.min(9, Math.max(0, level)),
      school: SCHOOL_CODE[(raw.school?.key ?? '').toLowerCase()] ?? '',
      ritual: raw.ritual === true,
      time: castingTime
        ? castingTime[0]!.toUpperCase() +
          castingTime.slice(1) +
          (raw.reaction_condition ? `, ${raw.reaction_condition}` : '')
        : '',
      range: text(raw.range_text),
      components: components.join(', '),
      duration: raw.concentration ? `Concentration, ${duration}` : duration,
      classes: (raw.classes ?? []).map((c) => c.name ?? '').filter(Boolean),
      text: body,
      rolls,
      modifiers: [],
      extra: {},
    },
  };
}

// ---------- items ----------

const CATEGORY_CODE: Record<string, string> = {
  armor: 'LA',
  shield: 'S',
  weapon: 'M',
  ammunition: 'A',
  potion: 'P',
  scroll: 'SC',
  'wondrous-item': 'W',
  staff: 'ST',
  rod: 'RD',
  wand: 'WD',
  ring: 'RG',
};
const MAGIC_CATEGORIES = new Set([
  'potion',
  'scroll',
  'wondrous-item',
  'staff',
  'rod',
  'wand',
  'ring',
]);
const DAMAGE_CODE: Record<string, string> = {
  bludgeoning: 'B',
  piercing: 'P',
  slashing: 'S',
  acid: 'A',
  cold: 'C',
  fire: 'F',
  force: 'FC',
  lightning: 'L',
  necrotic: 'N',
  poison: 'PS',
  psychic: 'PY',
  radiant: 'R',
  thunder: 'T',
};
const PROPERTY_CODE: Record<string, string> = {
  ammunition: 'A',
  finesse: 'F',
  heavy: 'H',
  light: 'L',
  loading: 'LD',
  reach: 'R',
  special: 'S',
  thrown: 'T',
  'two-handed': '2H',
  versatile: 'V',
};

/**
 * Weapons the SRD's tables list as ranged though they have no Ammunition property, which is
 * all the API's fields can tell apart: a thrown melee weapon (a dagger, a javelin) looks the same.
 */
const RANGED_WITHOUT_AMMUNITION: ReadonlySet<string> = new Set(['dart', 'net']);

export function normalizeItem(raw: O5eItem, ctx: Open5eContext): CompendiumRecord {
  const category = (raw.category?.key ?? '').toLowerCase();
  let typeCode = CATEGORY_CODE[category] ?? 'G';
  const properties: string[] = [];
  let dmg2: string | undefined;
  let range: string | undefined;
  // A 2024 weapon's mastery property, with what it does (CHARACTER-SHEET.md item 12).
  let mastery: { name: string; text: string } | undefined;
  if (raw.weapon) {
    for (const p of raw.weapon.properties ?? []) {
      if ((p.property?.type ?? '').toLowerCase() === 'mastery' && p.property?.name) {
        mastery = { name: text(p.property.name), text: text(p.property.desc) };
        continue;
      }
      const name = (p.property?.name ?? '').toLowerCase();
      const code = PROPERTY_CODE[name];
      if (code) properties.push(code);
      if (name === 'versatile' && p.detail) dmg2 = p.detail.replace(/\s+/g, '');
      if ((name === 'ammunition' || name === 'thrown') && p.detail) range = p.detail;
    }
    if (raw.weapon.is_martial) properties.push('M');
    if (properties.includes('A') || RANGED_WITHOUT_AMMUNITION.has(normalizeKey(raw.name ?? ''))) {
      typeCode = 'R';
    }
  }
  if (raw.armor) {
    const kind = (raw.armor.category ?? '').toLowerCase();
    typeCode = kind === 'heavy' ? 'HA' : kind === 'medium' ? 'MA' : kind === 'shield' ? 'S' : 'LA';
  }
  const body = text(raw.desc);
  const magic = MAGIC_CATEGORIES.has(category) || /\bis a magic item\b/i.test(body);
  const weight = raw.weight != null ? Number(raw.weight) : Number.NaN;
  const cost = raw.cost != null ? Number(raw.cost) : Number.NaN;
  const rarity = typeof raw.rarity === 'string' ? raw.rarity : (raw.rarity?.key ?? undefined);
  const dmgType = raw.weapon?.damage_type?.key
    ? DAMAGE_CODE[raw.weapon.damage_type.key.toLowerCase()]
    : undefined;
  return {
    ...header(raw, ctx, 'item'),
    kind: 'item',
    data: {
      typeCode,
      magic,
      ...(rarity ? { rarity: rarity.replace('-', ' ') } : {}),
      ...(raw.requires_attunement != null
        ? { requiresAttunement: Boolean(raw.requires_attunement) }
        : {}),
      ...(Number.isFinite(weight) ? { weight } : {}),
      ...(Number.isFinite(cost) ? { value: cost } : {}),
      ...(raw.armor?.ac_base != null ? { ac: raw.armor.ac_base } : {}),
      ...(raw.armor?.strength_score_required != null
        ? { strength: raw.armor.strength_score_required }
        : {}),
      stealthDisadvantage: raw.armor?.grants_stealth_disadvantage === true,
      ...(raw.weapon?.damage_dice ? { dmg1: raw.weapon.damage_dice.replace(/\s+/g, '') } : {}),
      ...(dmg2 ? { dmg2 } : {}),
      ...(dmgType ? { dmgType } : {}),
      properties,
      ...(range ? { range } : {}),
      text: body,
      rolls: [],
      modifiers: [],
      contents: [],
      extra: {
        ...(category ? { category: [category] } : {}),
        ...(mastery
          ? { mastery: [mastery.name], ...(mastery.text ? { masteryText: [mastery.text] } : {}) }
          : {}),
      },
    },
  };
}

// ---------- feats, species, backgrounds, classes ----------

export function normalizeFeat(raw: O5eFeat, ctx: Open5eContext): CompendiumRecord {
  const body = [text(raw.desc), ...(raw.benefits ?? []).map((b) => text(b.desc))]
    .filter(Boolean)
    .join('\n\n');
  const prerequisite = text(raw.prerequisite);
  return {
    ...header(raw, ctx, 'feat'),
    kind: 'feat',
    data: {
      ...(prerequisite ? { prerequisite } : {}),
      text: body,
      rolls: [],
      modifiers: [],
      extra: raw.type ? { type: [raw.type] } : {},
    },
  };
}

function simpleTraits(
  items: Array<{ name?: string | null; desc?: string | null; type?: string | null }>,
): SimpleTrait[] {
  return items.map((t) => ({
    name: text(t.name),
    text: text(t.desc),
    ...(t.type ? { category: t.type.toLowerCase() } : {}),
    rolls: [],
    modifiers: [],
  }));
}

export function normalizeSpecies(raw: O5eSpecies, ctx: Open5eContext): CompendiumRecord {
  const traits = simpleTraits(raw.traits ?? []);
  const size = traits.find((t) => t.category === 'size')?.text;
  const speed = traits.find((t) => t.category === 'speed')?.text;
  const of = raw.subspecies_of;
  const parent = typeof of === 'string' ? undefined : (of?.name ?? undefined);
  // A subspecies names its parent by key ("srd_elf"): kept as the parent record's key, as a
  // subclass keeps `subclassOf` (docs/BUILDER.md, the 2014 builder's subraces).
  const parentRef = typeof of === 'string' ? of : (of?.key ?? of?.name ?? '');
  const parentKey = parentRef
    ? normalizeKey(parentRef.replace(/^[a-z0-9-]+_/i, '').replace(/-/g, ' '))
    : '';
  const record = {
    ...header(raw, ctx, 'species'),
    kind: 'species' as const,
    data: {
      ...(size ? { size } : {}),
      ...(speed ? { speed } : {}),
      spells: [],
      ...(parent ? { ancestry: parent } : {}),
      traits: text(raw.desc)
        ? [
            {
              name: 'Description',
              text: text(raw.desc),
              category: 'description',
              rolls: [],
              modifiers: [],
            },
            ...traits,
          ]
        : traits,
      extra: (parentKey ? { subspeciesOf: [parentKey] } : {}) as Record<string, string[]>,
    },
  };
  if (parent) record.tags.push('subspecies');
  return record;
}

export function normalizeBackground(raw: O5eBackground, ctx: Open5eContext): CompendiumRecord {
  const benefits = raw.benefits ?? [];
  const proficiency =
    benefits.find((b) => (b.type ?? '') === 'skill_proficiency')?.desc ?? undefined;
  return {
    ...header(raw, ctx, 'background'),
    kind: 'background',
    data: {
      ...(proficiency ? { proficiency: text(proficiency) } : {}),
      traits: simpleTraits(benefits),
      modifiers: [],
      extra: {},
    },
  };
}

/** The rows of a two-column markdown table, `|name|value|`; header and rule rows left out. */
export function tableRows(markdown: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const line of markdown.split(/\r?\n/)) {
    const m = /^\|([^|]*)\|([^|]*)\|$/.exec(line.trim());
    if (!m) continue;
    const name = m[1]!.trim();
    if (!name || /^-+$/.test(name)) continue;
    out.push([name, m[2]!.trim()]);
  }
  return out;
}

/**
 * A class's saving throws from its core traits row, "Strength and Constitution", in the order
 * written; null when the row names no ability, so the caller falls back.
 */
export function savesFromCoreTraits(row: string): string[] | null {
  const lower = row.toLowerCase();
  const found = Object.values(ABILITY_NAMES)
    .map((a) => ({ a, at: lower.indexOf(a.toLowerCase()) }))
    .filter((x) => x.at >= 0)
    .sort((x, y) => x.at - y.at)
    .map((x) => x.a);
  return found.length ? found : null;
}

/**
 * A class's skill choice from its core traits: "Choose 2: Arcana, History, or Religion" is two
 * of those three; "Choose any 3 skills" is three of all of them (`from` empty). Skill names are
 * matched with spaces ignored, so a stray space in the source ("In sight") still reads.
 */
export function skillChoice(
  text: string,
  skills: readonly string[],
): { choose: number; from: string[] } | null {
  // SRD 5.1 writes the number as a word ("Choose two skills from …", "Choose any three").
  const number = (w: string) => NUMBER_WORDS[w.toLowerCase()] ?? Number(w);
  const any = /^choose any (\w+)/i.exec(text);
  if (any && number(any[1]!) > 0) return { choose: number(any[1]!), from: [] };
  const m =
    /^choose (\d+):\s*(.+)$/i.exec(text) ?? /^choose (\w+)(?: skills)? from (.+?)\.?$/i.exec(text);
  if (!m || !(number(m[1]!) > 0)) return null;
  const squash = (s: string) => s.replace(/\s+/g, '').toLowerCase();
  const known = new Map(skills.map((s) => [squash(s), s]));
  const from = m[2]!
    .split(/,|\bor\b|\band\b/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => known.get(squash(s)) ?? s);
  return { choose: number(m[1]!), from };
}

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
};

/**
 * An SRD 5.1 class's proficiencies feature (`PROFICIENCIES`): "**Armor:** Light armor" lines, by
 * label. The 2024 classes keep the same facts in a core traits table instead.
 */
export function proficiencyLines(markdown: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of markdown.split(/\r?\n/)) {
    const m = /^\s*\*\*([^*]+?):?\*\*:?\s*(.*)$/.exec(line);
    if (m) out.set(m[1]!.trim().replace(/:$/, ''), m[2]!.trim());
  }
  return out;
}

/**
 * An SRD 5.1 class's starting equipment (`STARTING_EQUIPMENT`): one choice per line, as written
 * without its markdown ("(a) chain mail or (b) leather armor, longbow, and 20 arrows", "A
 * spellbook"). The 2024 classes offer whole options A and B instead (`equipmentOptions`).
 */
export function equipmentLines(markdown: string): string[] {
  return markdown
    .split(/\r?\n/)
    .map((l) => /^\s*[*-]\s+(.+)$/.exec(l)?.[1] ?? '')
    .map((l) =>
      l
        .replace(/\*/g, '')
        .replace(/\uFFFD/g, "'")
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean);
}

/** The skills a core traits table can name, as the SRD writes them. */
const SKILL_NAMES_2024: readonly string[] = Object.values(SKILL_NAMES);

/**
 * Class levels where the SRD 5.1 gives an Ability Score Improvement and Open5e's data has none:
 * every class has one at 4th, 8th, 12th, 16th and 19th level.
 */
const SRD_2014_MISSING_IMPROVEMENTS: Readonly<Record<string, readonly number[]>> = {
  cleric: [12],
  warlock: [16],
};

/**
 * Option headings Open5e's SRD 5.1 data runs into the option before them: the Warlock's Armor of
 * Shadows has no `###` of its own, so its text would read as part of Agonizing Blast.
 */
const SRD_2014_MISSING_OPTION_HEADINGS: readonly string[] = ['Armor of Shadows'];

/**
 * A class's option list (`CLASS_FEATURE_OPTION_LIST`: the Metamagic and Eldritch Invocation
 * options), its options as `### Name` headings. A heading the SRD 5.1 data lacks is put back.
 */
function optionList(desc: string | null | undefined, ctx: Open5eContext): string {
  let list = text(desc);
  if (ctx.sourceId !== 'srd-2014') return list;
  for (const name of SRD_2014_MISSING_OPTION_HEADINGS) {
    // Only a bare line of the name: data that has the heading is left as it is.
    list = list.replace(new RegExp(`\\n${name}\\n`), `\n\n### ${name}\n`);
  }
  return list;
}

export function normalizeClass(raw: O5eClass, ctx: Open5eContext): CompendiumRecord {
  const byLevel = new Map<number, ClassLevel>();
  const level = (n: number): ClassLevel => {
    let entry = byLevel.get(n);
    if (!entry) {
      entry = { level: n, scoreImprovement: false, features: [], counters: [] };
      byLevel.set(n, entry);
    }
    return entry;
  };
  for (const f of raw.features ?? []) {
    if ((f.feature_type ?? '') !== 'CLASS_LEVEL_FEATURE') continue;
    for (const g of f.gained_at ?? []) {
      if (!g.level || g.level < 1 || g.level > 20) continue;
      const entry = level(g.level);
      const name = text(f.name);
      if (/^ability score improvement$/i.test(name)) entry.scoreImprovement = true;
      entry.features.push({
        name,
        text: text(f.desc),
        optional: false,
        ...(g.detail ? { special: g.detail } : {}),
        rolls: [],
        modifiers: [],
      });
    }
  }
  // Open5e's SRD 5.1 data leaves out two Ability Score Improvements the document gives, so
  // those levels have no row at all. They are put back with the class's own feature text, and
  // only while the data still lacks them.
  const improvement = (raw.features ?? []).find(
    (f) =>
      f.feature_type === 'CLASS_LEVEL_FEATURE' && /^ability score improvement$/i.test(text(f.name)),
  );
  if (ctx.sourceId === 'srd-2014' && !raw.subclass_of && improvement) {
    for (const n of SRD_2014_MISSING_IMPROVEMENTS[raw.name.trim().toLowerCase()] ?? []) {
      const entry = level(n);
      if (entry.scoreImprovement) continue;
      entry.scoreImprovement = true;
      entry.features.push({
        name: text(improvement.name),
        text: text(improvement.desc),
        optional: false,
        rolls: [],
        modifiers: [],
      });
    }
  }
  const hd = /d?(\d+)/i.exec(raw.hit_dice ?? '')?.[1];
  const parent = raw.subclass_of?.name ?? undefined;

  // The core traits table (docs/BUILDER.md): skill choice, weapons, armour, tools, equipment.
  const core = new Map(
    tableRows((raw.features ?? []).find((f) => f.feature_type === 'CORE_TRAITS_TABLE')?.desc ?? ''),
  );
  // Saves from the core traits table's own words, the SRD text: Open5e's `saving_throws` field
  // is wrong for some 2024 classes (Fighter, Monk). It is the fallback for a class with no table.
  const saves =
    savesFromCoreTraits(core.get('Saving Throw Proficiencies') ?? '') ??
    (raw.saving_throws ?? []).map((s) => s.name ?? '').filter(Boolean);
  const skills = skillChoice(core.get('Skill Proficiencies') ?? '', SKILL_NAMES_2024) ?? null;
  if (core.size && !skills) ctx.warn(`class ${raw.key}: skill proficiencies not read`);
  // SRD 5.1 classes keep the same facts in a proficiencies feature and an equipment list.
  const lines = proficiencyLines(
    (raw.features ?? []).find((f) => f.feature_type === 'PROFICIENCIES')?.desc ?? '',
  );
  const skills2014 = core.size ? null : skillChoice(lines.get('Skills') ?? '', SKILL_NAMES_2024);
  if (lines.size && !skills2014) ctx.warn(`class ${raw.key}: skill proficiencies not read`);
  const someText = (v: string | undefined) => (v && !/^none$/i.test(v) ? v : undefined);
  const armor = core.get('Armor Training') ?? someText(lines.get('Armor'));
  const weapons = core.get('Weapon Proficiencies') ?? someText(lines.get('Weapons'));
  const tools = core.get('Tool Proficiencies') ?? someText(lines.get('Tools'));
  const equipment = equipmentOptions(core.get('Starting Equipment') ?? '');
  const equipmentChoices = equipmentLines(
    (raw.features ?? []).find((f) => f.feature_type === 'STARTING_EQUIPMENT')?.desc ?? '',
  );
  const primary = core.get('Primary Ability');
  // Open5e gives SRD 5.1 classes no caster type: their slot columns say it.
  const slotLevels = (raw.features ?? []).filter((f) => f.feature_type === 'SPELL_SLOTS').length;
  const pact = (raw.features ?? []).some(
    (f) => f.feature_type === 'CLASS_TABLE_DATA' && /^spell slots$/i.test(f.name ?? ''),
  );
  const casterType =
    raw.caster_type ||
    (slotLevels >= 9 ? 'FULL' : slotLevels > 0 ? 'HALF' : pact ? 'PACT' : undefined);

  // The class table's own columns (Cantrips, Prepared Spells, Rages…), one value per level,
  // a level the source leaves out taking the value before it.
  const columns: Record<string, string[]> = {};
  for (const f of raw.features ?? []) {
    if (f.feature_type !== 'CLASS_TABLE_DATA' || !f.name) continue;
    const at = new Map<number, string>();
    for (const v of f.data_for_class_table ?? []) {
      if (v.level && v.level >= 1 && v.level <= 20) at.set(v.level, (v.column_value ?? '').trim());
    }
    if (!at.size) continue;
    const values: string[] = [];
    let last = '';
    for (let l = 1; l <= 20; l += 1) {
      last = at.get(l) ?? last;
      values.push(last);
    }
    columns[`table:${text(f.name)}`] = values;
  }
  // The options a feature picks from, kept whole (ADR 0085): they belong to no level.
  const options: Record<string, string[]> = {};
  for (const f of raw.features ?? []) {
    if (f.feature_type !== 'CLASS_FEATURE_OPTION_LIST' || !f.name) continue;
    const list = optionList(f.desc, ctx);
    if (list) options[`options:${text(f.name)}`] = [list];
  }
  const record = {
    ...header(raw, ctx, 'class'),
    kind: 'class' as const,
    data: {
      ...(hd ? { hd: Number(hd) } : {}),
      // As a Lion's Den file writes it (DATA-FORMATS.md §2.12): saves, then the skill options.
      ...(saves.length || (skills ?? skills2014)?.from.length
        ? { proficiency: [...saves, ...((skills ?? skills2014)?.from ?? [])].join(', ') }
        : {}),
      ...((skills ?? skills2014) ? { numSkills: (skills ?? skills2014)!.choose } : {}),
      ...(armor && !/^none$/i.test(armor) ? { armor } : {}),
      ...(weapons ? { weapons } : {}),
      ...(tools ? { tools } : {}),
      levels: [...byLevel.values()].sort((a, b) => a.level - b.level),
      extra: {
        ...(parent ? { subclassOf: [parent] } : {}),
        ...(casterType ? { casterType: [casterType] } : {}),
        ...((skills ?? skills2014)?.from.length === 0 ? { anySkills: ['true'] } : {}),
        ...(equipment.length ? { equipment } : {}),
        ...(equipmentChoices.length ? { equipmentChoices } : {}),
        ...(primary ? { primaryAbility: [primary] } : {}),
        ...columns,
        ...options,
      },
    },
  };
  if (parent) record.tags.push('subclass');
  return record;
}

/**
 * A condition for one document. Conditions are `core` records with a description per document,
 * so the text is the one filed under `ctx.sourceId`; `describesDocument` says whether there is
 * one before this is called. Without it the first description stands in, with a warning.
 */
export function normalizeCondition(raw: O5eCondition, ctx: Open5eContext): CompendiumRecord {
  const descriptions = raw.descriptions ?? [];
  const own = descriptions.find((d) => d.document === ctx.sourceId);
  if (!own) ctx.warn(`condition ${raw.key}: no ${ctx.sourceId} text; using the first description`);
  const desc = own ?? descriptions[0];
  return {
    ...header(raw, ctx, 'condition'),
    kind: 'condition',
    data: { text: text(desc?.desc), extra: {} },
  };
}

/** Whether a shared record (a condition) carries text for `documentKey`. */
export function describesDocument(raw: O5eCondition, documentKey: string): boolean {
  return (raw.descriptions ?? []).some((d) => d.document === documentKey && text(d.desc));
}

/** Dispatches one raw Open5e record by endpoint kind; `raw` is cast, not validated. */
export function normalizeOpen5e(kind: O5eKind, raw: O5eBase, ctx: Open5eContext): CompendiumRecord {
  switch (kind) {
    case 'conditions':
      return normalizeCondition(raw as O5eCondition, ctx);
    case 'creatures':
      return normalizeCreature(raw as O5eCreature, ctx);
    case 'spells':
      return normalizeSpell(raw as O5eSpell, ctx);
    case 'items':
      return normalizeItem(raw as O5eItem, ctx);
    case 'feats':
      return normalizeFeat(raw as O5eFeat, ctx);
    case 'species':
      return normalizeSpecies(raw as O5eSpecies, ctx);
    case 'backgrounds':
      return normalizeBackground(raw as O5eBackground, ctx);
    case 'classes':
      return normalizeClass(raw as O5eClass, ctx);
  }
}

const SMALL_WORDS = new Set([
  'a',
  'an',
  'and',
  'as',
  'at',
  'by',
  'for',
  'in',
  'of',
  'on',
  'or',
  'the',
  'to',
  'with',
]);

/** A rule's name from its key: `srd_actions-in-combat_use-an-object` → "Use an Object". */
export function nameFromKey(ruleKey: string, rulesetKey: string): string {
  const slug = ruleKey.startsWith(`${rulesetKey}_`) ? ruleKey.slice(rulesetKey.length + 1) : '';
  return slug
    .split('-')
    .filter(Boolean)
    .map((w, i) => (i > 0 && SMALL_WORDS.has(w) ? w : w[0]!.toUpperCase() + w.slice(1)))
    .join(' ');
}

/** Which document a ruleset belongs to: the API gives it as an object or a bare key. */
export function rulesetDocument(raw: O5eRuleset): string {
  const doc = raw.document;
  return (typeof doc === 'string' ? doc : doc?.key) ?? '';
}

/**
 * Rules for one document (ADR 0041): one record per rule, in its section's order, and one for a
 * section that has text but no rules of its own. A name shared by two rules in one document
 * ("Ability Checks" under D20 Tests and under Social Interaction) gets its section in front,
 * so each stays its own entry. Empty rules are skipped with a warning.
 */
export function normalizeRulesets(
  rulesets: readonly O5eRuleset[],
  ctx: Open5eContext,
): CompendiumRecord[] {
  const entries: Array<{
    key: string;
    name: string;
    desc: string;
    section: string;
    order: number;
  }> = [];
  for (const set of rulesets) {
    const rules = [...(set.rules ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    if (rules.length === 0) {
      if (text(set.desc)) {
        entries.push({
          key: set.key,
          name: set.name,
          desc: set.desc ?? '',
          section: set.name,
          order: 0,
        });
      } else ctx.warn(`ruleset ${set.key}: no text`);
      continue;
    }
    // Some rules carry the name of the rule before them ("Use an Object" named "Search"); their
    // key still says what they are, so a name repeated within a section is taken from the key.
    const seen = new Map<string, number>();
    for (const rule of rules)
      seen.set(normalizeKey(rule.name), (seen.get(normalizeKey(rule.name)) ?? 0) + 1);
    rules.forEach((rule, i) => {
      if (!text(rule.desc)) {
        ctx.warn(`rule ${rule.key}: no text`);
        return;
      }
      const fromKey = nameFromKey(rule.key, set.key);
      const repeated = (seen.get(normalizeKey(rule.name)) ?? 0) > 1;
      const misnamed = repeated && fromKey && normalizeKey(fromKey) !== normalizeKey(rule.name);
      if (misnamed)
        ctx.warn(`rule ${rule.key}: named "${rule.name}"; using "${fromKey}" from its key`);
      entries.push({
        key: rule.key,
        name: misnamed ? fromKey : rule.name,
        desc: rule.desc ?? '',
        section: set.name,
        order: i + 1,
      });
    });
  }
  const count = new Map<string, number>();
  for (const e of entries)
    count.set(normalizeKey(e.name), (count.get(normalizeKey(e.name)) ?? 0) + 1);
  return entries.map((e) => {
    const shared = (count.get(normalizeKey(e.name)) ?? 0) > 1 && e.section !== e.name;
    const name = shared ? `${e.section}: ${e.name.trim()}` : e.name;
    return {
      ...header({ key: e.key, name } as O5eBase, ctx, 'rule'),
      kind: 'rule',
      data: { text: text(e.desc), section: e.section.trim(), order: e.order, extra: {} },
    };
  });
}
