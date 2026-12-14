import type { Combatant, ConditionDuration } from '@trifold/schema';
import type { DamageTarget, SaveCallView } from '../../stores/combatStore';
import { signed } from '../compendium/formatting';

/**
 * The combat tracker's pure pieces (CombatView, DESIGN.md §6.4): the damage types offered, the
 * HP colour, a condition's duration from the drawer's fields, and the damage pop-up's sums.
 */

export const DAMAGE_TYPES = [
  '',
  'bludgeoning',
  'piercing',
  'slashing',
  'acid',
  'cold',
  'fire',
  'force',
  'lightning',
  'necrotic',
  'poison',
  'psychic',
  'radiant',
  'thunder',
];

export function hpClass(c: Combatant): string {
  if (c.dead) return 'hp dead';
  if (c.hp.max > 0 && c.hp.current <= c.hp.max / 2) return 'hp bloodied';
  return 'hp';
}

/** The drawer's duration choice for a condition. */
export type DurationKind = 'none' | 'rounds' | 'untilStartOfTurn' | 'untilEndOfTurn' | 'untilSave';

/**
 * A condition's duration from the drawer's fields, as typed: rounds at least 1, a save DC of 10
 * when the box does not read as a number. `turnOwnerId` is whose turn a start- or end-of-turn
 * duration follows.
 */
export function conditionDuration({
  kind,
  rounds,
  saveAbility,
  saveDc,
  turnOwnerId,
}: {
  kind: DurationKind;
  rounds: string;
  saveAbility: string;
  saveDc: string;
  turnOwnerId: string;
}): ConditionDuration | undefined {
  switch (kind) {
    case 'rounds':
      // Whole numbers, as the fight's file keeps them: a fraction typed (1.5) is not a reason for
      // every save of the fight to fail.
      return { kind: 'rounds', remaining: Math.max(1, Math.trunc(Number(rounds)) || 1) };
    case 'untilStartOfTurn':
    case 'untilEndOfTurn':
      return { kind, combatantId: turnOwnerId };
    case 'untilSave':
      return {
        kind: 'untilSave',
        ability: saveAbility as ConditionDuration extends { ability: infer A } ? A : never,
        dc: Math.trunc(Number(saveDc)) || 10,
      };
    default:
      return undefined;
  }
}

/** How much of the damage a target in the pop-up takes. */
export type Share = 'none' | DamageTarget['share'];

export const SHARES: Array<{ share: Share; label: string; name: (who: string) => string }> = [
  { share: 'none', label: 'None', name: (who) => `No damage to ${who}` },
  { share: 'half', label: 'Half', name: (who) => `Half damage to ${who}` },
  { share: 'full', label: 'Full', name: (who) => `Full damage to ${who}` },
];

/** A save result (creatures) or save bonus (PCs) shown beside a target in the pop-up. */
export interface TargetNote {
  text: string;
  title: string;
  success?: boolean;
}

export type DamagePart = { amount: number; type?: string };

/** What a creature takes no, less or more of, for the first of the damage's types that applies. */
export function affinity(c: Combatant, types: string[]): string | null {
  if (types.some((t) => c.damageImmunities.includes(t))) return 'immune';
  if (types.some((t) => c.damageResistances.includes(t))) return 'resists';
  if (types.some((t) => c.damageVulnerabilities.includes(t))) return 'vulnerable';
  return null;
}

/**
 * A called save's starting shares and notes: a failed creature takes it all, one that saved half
 * or none; each PC shows the bonus the player adds to their roll.
 */
export function saveCallShares(call: SaveCallView): {
  initial: Record<string, Share>;
  notes: Record<string, TargetNote>;
} {
  const initial: Record<string, Share> = {};
  const notes: Record<string, TargetNote> = {};
  for (const x of call.creatures) {
    initial[x.id] = x.success ? (call.halfOnSuccess ? 'half' : 'none') : 'full';
    notes[x.id] = {
      text: `${x.total}${x.natural === 20 ? ' nat 20' : ''} ${x.success ? '✓' : '✗'}`,
      title: x.success ? 'Saved' : 'Failed',
      success: x.success,
    };
  }
  for (const p of call.pcs) {
    notes[p.id] = { text: signed(p.bonus), title: 'Ask the player to roll' };
  }
  return { initial, notes };
}

/** A typed amount and type as damage parts: none until the amount is a whole number above 0. */
export function typedParts(amount: string, type: string): DamagePart[] {
  const n = Number.parseInt(amount, 10);
  return Number.isFinite(n) && n > 0 ? [{ amount: n, ...(type ? { type } : {}) }] : [];
}

/** The damage's total, its half (each part rounded down) and the types named. */
export function partTotals(parts: DamagePart[]): {
  total: number;
  halfTotal: number;
  types: string[];
} {
  return {
    total: parts.reduce((sum, p) => sum + p.amount, 0),
    halfTotal: parts.reduce((sum, p) => sum + Math.floor(p.amount / 2), 0),
    types: parts.flatMap((p) => (p.type ? [p.type] : [])),
  };
}

/**
 * The targets given a share, in the order shown, each horde with how many of its members the
 * area catches when that is more than one (ADR 0052).
 */
export function chosenTargets(
  targets: Combatant[],
  shares: Record<string, Share>,
  caught: Record<string, number>,
): DamageTarget[] {
  return targets.flatMap((c) => {
    const share = shares[c.id] ?? 'none';
    if (share === 'none') return [];
    const members = c.horde ? (caught[c.id] ?? 1) : 1;
    return [{ id: c.id, share, ...(members > 1 ? { caught: members } : {}) }];
  });
}
