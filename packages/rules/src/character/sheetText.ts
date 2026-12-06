import type { Roll, Sheet, SpellRecord } from '@trifold/schema';
import { signed } from '../numbers';
import { armourWorn } from './derive';
import { spellUpcasts } from './resources';

/**
 * Small readers and writers of a sheet's and a record's text, for the sheet and its editor: the
 * dice and the damage type in an attack's damage line, a spell's facts from its record, and the
 * lines the sheet shows for armour, coins, senses and defences.
 */

const DAMAGE_DICE = /\d*d\d+(?:\s*[+-]\s*\d+)?/i;

/** The dice in a damage line ("1d8+3 slashing" → "1d8+3"), or null when it has none. */
export function damageDice(text: string): string | null {
  const m = DAMAGE_DICE.exec(text);
  return m ? m[0].replace(/\s+/g, '') : null;
}

/** What a damage line says beside its dice ("1d8+3 slashing" → "slashing"); none without dice. */
export function damageKind(text: string): string {
  return DAMAGE_DICE.test(text) ? text.replace(DAMAGE_DICE, '').trim() : '';
}

/**
 * What a spell row shows and casting needs from a linked spell's compendium record
 * (docs/CHARACTER-SHEET.md, items 14 and 15): whether it needs concentration or can be a ritual,
 * its casting time and range.
 */
export interface SpellFacts {
  concentration: boolean;
  ritual: boolean;
  /** The casting time, short: "Action", "Reaction", "1 minute". */
  time: string;
  /** What a reaction answers ("which you take when…"), shown in the row's tooltip. */
  when?: string;
  range: string;
  /** Its rolls by level, as the record has them; the sheet picks the ones it can cast. */
  rolls: Roll[];
  /** Whether a higher slot does more (`spellUpcasts`): Cast at shows only one line when not. */
  upcasts: boolean;
}

/**
 * A casting time as a row shows it. The two SRDs write the same time three ways ("1 action",
 * "Action", "Bonus-action"); the row reads "Action", "Bonus action" or "Reaction". A reaction's
 * trigger, after the first comma, is too long for a row and goes to `when`.
 */
export function castingTime(raw: string): { time: string; when?: string } {
  const text = raw.trim().replace(/(\w)-(\w)/g, '$1 $2');
  const comma = text.indexOf(',');
  const head = (comma >= 0 ? text.slice(0, comma) : text).trim();
  const rest = comma >= 0 ? text.slice(comma + 1).trim() : '';
  const kind = /^(?:1\s+)?(action|bonus action|reaction)$/i.exec(head)?.[1];
  const time = kind ? kind[0]!.toUpperCase() + kind.slice(1).toLowerCase() : head;
  return rest ? { time, when: rest } : { time };
}

/** A spell record's facts for its row on a sheet. */
export function spellFactsOf(d: SpellRecord['data']): SpellFacts {
  return {
    concentration: /^\s*concentration/i.test(d.duration),
    ritual: d.ritual,
    ...castingTime(d.time),
    range: d.range.trim(),
    rolls: d.rolls,
    upcasts: spellUpcasts(d),
  };
}

/** The armour behind AC, as the AC tile's tooltip: what is worn, from items or the setting. */
export function armourText(sheet: Sheet | undefined): string | undefined {
  if (!sheet) return undefined;
  const { body, shield } = armourWorn(sheet);
  const kind = body ? `${body.armor.kind[0]!.toUpperCase()}${body.armor.kind.slice(1)}` : '';
  const bodyText = body
    ? body.item
      ? `${body.item} (${body.armor.kind}, base ${body.armor.base})`
      : `${kind} armour, base ${body.armor.base}`
    : 'No armour';
  const shieldText = shield ? `, ${shield.item ?? 'shield'} (+${shield.armor.base})` : '';
  const bonus = sheet.armor.bonus ? `, ${signed(sheet.armor.bonus)}` : '';
  return `${bodyText}${shieldText}${bonus}`;
}

/** Coins as the Equipment tab shows them, largest first: "5 PP · 47 GP · 12 SP". */
export function coinsText(sheet: Pick<Sheet, 'coins' | 'gp'>): string {
  const c = sheet.coins;
  return (
    [
      ['PP', c?.pp ?? 0],
      ['GP', sheet.gp],
      ['EP', c?.ep ?? 0],
      ['SP', c?.sp ?? 0],
      ['CP', c?.cp ?? 0],
    ] as const
  )
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${n.toLocaleString()} ${k}`)
    .join(' · ');
}

/** "fly 30 ft, swim 30 ft": a list of named distances, the ones set. */
export function distancesText(list: Partial<Record<string, number>> | undefined): string {
  return Object.entries(list ?? {})
    .filter((e): e is [string, number] => typeof e[1] === 'number' && e[1] > 0)
    .map(([k, n]) => `${k} ${n} ft`)
    .join(', ');
}

/** Defences, senses and other speeds the sheet has (docs/CHARACTER-SHEET.md, items 20 and 21). */
export function defenceLines(
  sheet: Pick<Sheet, 'defenses' | 'senses' | 'speeds'>,
): { label: string; value: string }[] {
  const d = sheet.defenses;
  return [
    { label: 'Resistant', value: d?.resist.join(', ') ?? '' },
    { label: 'Immune', value: d?.immune.join(', ') ?? '' },
    { label: 'Vulnerable', value: d?.vulnerable.join(', ') ?? '' },
    { label: 'Condition immunities', value: d?.conditionImmune.join(', ') ?? '' },
    { label: 'Senses', value: distancesText(sheet.senses) },
    { label: 'Other speeds', value: distancesText(sheet.speeds) },
  ].filter((l) => l.value);
}
