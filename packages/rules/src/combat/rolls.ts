import {
  doubleDice,
  formatTerms,
  parseDice,
  roll,
  timesDice,
  type DiceTerm,
  type RollResult,
  type Rng,
  type Term,
} from '../dice';

/** d20 tests, attacks and the roller's request syntax (DESIGN.md §6.4, §6.7). */

export type RollMode = 'normal' | 'advantage' | 'disadvantage';

export interface D20Roll {
  /** Every d20 face rolled (two under advantage/disadvantage). */
  faces: number[];
  natural: number;
  modifier: number;
  total: number;
  mode: RollMode;
}

/**
 * One d20 test. Under advantage or disadvantage two faces are rolled and `natural` is the
 * higher or the lower one; otherwise it is the single face. `total` is `natural + modifier`.
 */
export function rollD20(
  modifier: number,
  mode: RollMode = 'normal',
  rng: Rng = Math.random,
): D20Roll {
  const face = () => 1 + Math.floor(rng() * 20);
  const faces = mode === 'normal' ? [face()] : [face(), face()];
  const natural =
    mode === 'advantage'
      ? Math.max(...faces)
      : mode === 'disadvantage'
        ? Math.min(...faces)
        : faces[0]!;
  return { faces, natural, modifier, total: natural + modifier, mode };
}

export interface AttackRollResult {
  toHit: D20Roll;
  crit: boolean;
  fumble: boolean;
  /** Absent for damage-only attacks (blank to-hit). */
  damage?: RollResult & { crit: boolean };
  extraDamage: Array<RollResult & { damageType?: string }>;
}

export interface AttackInput {
  toHit?: number;
  damage?: string;
  extraDamage?: Array<{ damage: string; damageType?: string }>;
}

/**
 * Rolls to-hit (crit on a natural 20, fumble on a 1) and damage in one go; a crit doubles the
 * dice but not the modifiers. A blank to-hit rolls damage only.
 */
export function rollAttack(
  attack: AttackInput,
  mode: RollMode = 'normal',
  rng: Rng = Math.random,
  /** How many times over the damage is rolled: a horde's members still standing (ADR 0047). */
  copies = 1,
): AttackRollResult {
  const toHit = rollD20(attack.toHit ?? 0, mode, rng);
  const crit = attack.toHit !== undefined && toHit.natural === 20;
  const fumble = attack.toHit !== undefined && toHit.natural === 1;
  const result: AttackRollResult = { toHit, crit, fumble, extraDamage: [] };
  const damageOf = (expression: string): string => {
    if (!crit && copies <= 1) return expression;
    const terms = timesDice(parseDice(expression), copies);
    return formatTerms(crit ? doubleDice(terms) : terms);
  };
  if (attack.damage) {
    const expression = damageOf(attack.damage);
    result.damage = { ...roll(expression, rng), crit };
  }
  for (const extra of attack.extraDamage ?? []) {
    const expression = damageOf(extra.damage);
    result.extraDamage.push({
      ...roll(expression, rng),
      ...(extra.damageType ? { damageType: extra.damageType } : {}),
    });
  }
  return result;
}

export interface RollRequest {
  expression: string;
  mode: RollMode;
}

/**
 * The one d20 a roll with advantage or disadvantage applies to: the expression's only d20, a
 * single die added at the top level (`1d20+1d4+5`). -1 when it has none, several (`2d20`), or
 * one inside a group or taken away, which advantage cannot apply to.
 */
function d20TermIndex(terms: readonly Term[]): number {
  let d20s = 0;
  const count = (list: readonly Term[]) => {
    for (const t of list) {
      if (t.kind === 'group') count(t.terms);
      else if (t.kind === 'dice' && t.sides === 20) d20s += t.count;
    }
  };
  count(terms);
  if (d20s !== 1) return -1;
  return terms.findIndex(
    (t) =>
      t.kind === 'dice' && t.sides === 20 && t.count === 1 && t.sign === 1 && !t.keep && !t.factor,
  );
}

/**
 * Roller input (DESIGN.md §6.7): a dice expression optionally followed by `adv` or `dis`
 * (`d20 adv`, `1d20+5 dis`, `1d20+1d4 adv`). A bare modifier such as `+5` means `1d20+5`.
 * Advantage or disadvantage needs exactly one d20 in the expression; otherwise nothing is read.
 */
export function parseRollRequest(input: string): RollRequest | null {
  let text = input.trim();
  if (!text) return null;
  let mode: RollMode = 'normal';
  const m = /\s+(adv|advantage|dis|disadvantage)$/i.exec(text);
  if (m?.[1]) {
    mode = m[1].toLowerCase().startsWith('adv') ? 'advantage' : 'disadvantage';
    text = text.slice(0, m.index).trim();
  }
  if (/^[+-]\s*\d+$/.test(text)) text = `1d20${text.replace(/\s+/g, '')}`;
  let terms: Term[];
  try {
    terms = parseDice(text);
  } catch {
    return null;
  }
  if (mode !== 'normal' && d20TermIndex(terms) < 0) return null;
  return { expression: text, mode };
}

/**
 * Rolls a request. Advantage or disadvantage rolls the expression's one d20 twice and keeps the
 * higher or lower (`d20` says which faces came up); the other dice and modifiers are added.
 */
export function rollRequest(
  request: RollRequest,
  rng: Rng = Math.random,
): RollResult & { d20?: D20Roll } {
  const single = /^(?:1)?d20\s*([+-]\s*\d+)?$/i.exec(request.expression.replace(/\s+/g, ''));
  if (request.mode !== 'normal' && single) {
    const modifier = single[1] ? Number(single[1]) : 0;
    const d20 = rollD20(modifier, request.mode, rng);
    return {
      expression: request.expression,
      total: d20.total,
      dice: [
        {
          term: { kind: 'dice', sign: 1, count: d20.faces.length, sides: 20 },
          rolls: d20.faces,
          kept: [d20.natural],
          subtotal: d20.natural,
        },
      ],
      d20,
    };
  }
  const terms = parseDice(request.expression);
  const at = request.mode === 'normal' ? -1 : d20TermIndex(terms);
  if (at < 0) return roll(request.expression, rng);
  const two: DiceTerm = {
    kind: 'dice',
    sign: 1,
    count: 2,
    sides: 20,
    keep: { mode: request.mode === 'advantage' ? 'h' : 'l', n: 1 },
  };
  const rolled = roll(formatTerms(terms.map((t, i) => (i === at ? two : t))), rng);
  const die = rolled.dice.find((d) => d.term.sides === 20)!;
  const natural = die.kept[0]!;
  return {
    expression: request.expression,
    total: rolled.total,
    dice: rolled.dice,
    d20: {
      faces: die.rolls,
      natural,
      modifier: rolled.total - natural,
      total: rolled.total,
      mode: request.mode,
    },
  };
}
