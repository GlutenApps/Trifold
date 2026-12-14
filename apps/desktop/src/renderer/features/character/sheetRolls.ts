import {
  d20Outcome,
  facesText,
  parseRollRequest,
  roll,
  rollRequest,
  tableRollProblem,
  type RollMode,
  type RollResult,
} from '@trifold/rules';
import { useRollLogStore } from '../../stores/rollLogStore';
import { tableRollSender, type TableRollExtra } from '../../stores/tableRollStore';

/**
 * Rolling from the sheet (ADR 0075): a save, a skill, initiative, an attack or its damage, rolled
 * the way the Dice pop-up rolls. With **Table** chosen and the player at the table, the GM's
 * Trifold makes the roll and every roll log shows it, named for what it was; otherwise it is made
 * here and logged here. An initiative roll at the table is entered there; made here, its total
 * goes to `onInitiative`. The Library's sheet rolls privately (ADR 0090): always here, never at
 * a table, even while one is connected.
 */

export interface SheetRollOptions {
  /** Who rolled, as the roll log names them. */
  actor: string;
  /** The character's id, which finds its rolls again after a rename. */
  actorId?: string;
  mode: RollMode;
  /** An initiative roll: whose initiative, at the table. */
  initiative?: TableRollExtra['initiative'];
  /** At the table: which character rolled, when the player holds more than one (ADR 0091). */
  as?: TableRollExtra['as'];
  /** A private initiative roll's total, to send as the creature's initiative. */
  onInitiative?(total: number): void;
  /** Rolled here even with a table connected: the Library's sheet (ADR 0090). */
  private?: boolean;
  /** The roll made here, for a caller that acts on it (a death save). */
  onRolled?(result: RollResult): void;
}

/** A d20 test's expression: "1d20+5", "1d20-1", "1d20". */
export function d20(modifier: number): string {
  return modifier === 0 ? '1d20' : `1d20${modifier > 0 ? '+' : ''}${modifier}`;
}

/** Rolls it; returns a problem to show, or null when it rolled or was asked of the table. */
export function rollFromSheet(
  label: string,
  expression: string,
  o: SheetRollOptions,
): string | null {
  const single = /^1?d20([+-]\d+)?$/i.test(expression);
  const text =
    o.mode !== 'normal' && single
      ? `${expression} ${o.mode === 'advantage' ? 'adv' : 'dis'}`
      : expression;
  const toTable = o.private ? null : tableRollSender();
  if (toTable) {
    const problem = tableRollProblem(text);
    if (problem) return problem;
    toTable(text, {
      for: label,
      ...(o.initiative ? { initiative: o.initiative } : {}),
      ...(o.as ? { as: o.as } : {}),
    });
    return null;
  }
  const request = parseRollRequest(text);
  if (!request) return `Cannot read "${expression}".`;
  const result = rollRequest(request);
  const modeNote = request.mode === 'normal' ? '' : ` (${request.mode})`;
  const outcome = d20Outcome(result);
  useRollLogStore.getState().add({
    kind: 'dice',
    label: `${label}: ${request.expression}${modeNote}`,
    expression: request.expression,
    total: result.total,
    faces: facesText(result),
    source: 'pool',
    actor: o.actor,
    ...(o.actorId ? { actorId: o.actorId } : {}),
    ...(outcome ? { outcome } : {}),
  });
  o.onInitiative?.(result.total);
  o.onRolled?.(result);
  return null;
}

/**
 * A roll whose number the sheet needs at once (a spent hit die, a level's hit points): always
 * made here and logged here under the character's name, and never asked of the table, even with
 * Table rolls on. With `atLeast`, the logged total is no lower than it. Returns the roll.
 */
export function rollOnSheet(
  label: string,
  expression: string,
  o: { actor: string; actorId?: string; atLeast?: number },
): RollResult {
  const result = roll(expression);
  useRollLogStore.getState().add({
    kind: 'dice',
    label: `${label}: ${expression}`,
    expression,
    total: o.atLeast === undefined ? result.total : Math.max(o.atLeast, result.total),
    faces: facesText(result),
    source: 'pool',
    actor: o.actor,
    ...(o.actorId ? { actorId: o.actorId } : {}),
  });
  return result;
}
