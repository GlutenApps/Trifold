import type {
  Character,
  CharacterEdition,
  Sheet,
  SheetCondition,
  SheetStatus,
} from '@trifold/schema';
import { applyDamage, applyHealing, concentrationDc, type HitPoints } from '../combat/damage';
import { applyDeathSave, type DeathSaves } from '../combat/misc';
import type { SheetOfferStatus } from '../table/types';
import { tableNumbers } from './derive';

/**
 * Playing a character away from a Trifold table (ADR 0090): HP, temporary HP, conditions and
 * death saves kept on the sheet (`sheet.status`), with the tracker's own rules for damage,
 * healing and death saves. Pure: the sheet screens call these and save the sheet. Every change
 * made here marks the status as changed away, so the next table the character joins is offered
 * it rather than written to (ADR 0071's offer).
 */

export type SheetHpChange = 'damage' | 'heal' | 'temp' | 'set';

/** The character's HP as the sheet keeps it, against `maxHp` (the sheet's worked-out max). */
export function sheetHp(sheet: Pick<Sheet, 'status'>, maxHp: number): HitPoints {
  const s = sheet.status;
  return {
    current: Math.min(maxHp, s?.currentHp ?? maxHp),
    max: maxHp,
    temp: s?.tempHp ?? 0,
  };
}

/** The status with HP written back: a full, unhurt character keeps none of it. */
function withHp(status: SheetStatus | undefined, hp: HitPoints): SheetStatus {
  const next: SheetStatus = { ...status, changedAway: true };
  if (hp.current < hp.max) next.currentHp = hp.current;
  else delete next.currentHp;
  if (hp.temp > 0) next.tempHp = hp.temp;
  else delete next.tempHp;
  return next;
}

export interface HpResult {
  sheet: Sheet;
  hp: HitPoints;
  /** Damage while concentrating: the Constitution save's DC, until it is rolled or ended. */
  concentrationDc?: number;
  /** Concentration that ended at 0 HP. */
  concentrationEnded?: string;
}

/**
 * One change to HP, the HP editor's (damage, heal, temporary HP, set). Damage comes off
 * temporary HP first and stops at 0; healing stops at max and, from 0, clears death saves;
 * temporary HP does not stack, it is set. Damage while concentrating gives the save's DC (10 or
 * half the damage, at most 30 under the 2024 rules); 0 HP ends concentration.
 */
export function changeSheetHp(
  sheet: Sheet,
  maxHp: number,
  change: SheetHpChange,
  amount: number,
  edition: CharacterEdition,
): HpResult {
  const n = Math.max(0, Math.floor(amount));
  const before = sheetHp(sheet, maxHp);
  let hp: HitPoints;
  switch (change) {
    case 'damage':
      hp = applyDamage(before, n).hp;
      break;
    case 'heal':
      hp = applyHealing(before, n);
      break;
    case 'temp':
      hp = { ...before, temp: n };
      break;
    case 'set':
      hp = { ...before, current: Math.min(maxHp, n) };
      break;
  }
  let status = withHp(sheet.status, hp);
  // Back above 0: the death saves are over.
  if (hp.current > 0) delete status.deathSaves;
  else if (before.current > 0) status = { ...status, deathSaves: { successes: 0, failures: 0 } };
  let next: Sheet = { ...sheet, status };
  const result: HpResult = { sheet: next, hp };
  if (sheet.concentrating) {
    if (hp.current === 0) {
      result.concentrationEnded = sheet.concentrating.name;
      const { concentrating: _ended, ...rest } = next;
      next = rest;
      result.sheet = next;
    } else if (change === 'damage' && n > 0) {
      const dc = concentrationDc(n);
      result.concentrationDc = edition === '2024' ? Math.min(30, dc) : dc;
    }
  }
  return result;
}

/**
 * A change to the table's HP read as damage (ADR 0083): at a table the sheet only sees
 * its HP go from one view to the next, so a fall in HP and temporary HP together is the damage
 * taken. Null when nothing fell or the character was healed; `down` when it dropped to 0.
 */
export function tableHit(
  before: HitPoints | null | undefined,
  after: HitPoints | null | undefined,
): { damage: number; down: boolean } | null {
  if (!before || !after || after.current > before.current) return null;
  const damage = before.current + before.temp - (after.current + after.temp);
  if (damage <= 0) return null;
  return { damage, down: after.current === 0 && before.current > 0 };
}

/**
 * What damage at the table does to the sheet's concentration (ADR 0083), as on the
 * Library sheet (ADR 0090): at 0 HP it ends (`ended`, the sheet without it); otherwise the
 * Constitution save's DC, 10 or half the damage, at most 30 under the 2024 rules. Null when the
 * character is not concentrating.
 */
export function concentrationAfterHit(
  sheet: Sheet,
  hit: { damage: number; down: boolean },
  edition: CharacterEdition,
): { ended: string; sheet: Sheet } | { dc: number } | null {
  if (!sheet.concentrating) return null;
  if (hit.down) {
    const { concentrating, ...rest } = sheet;
    return { ended: concentrating.name, sheet: rest };
  }
  const dc = concentrationDc(hit.damage);
  return { dc: edition === '2024' ? Math.min(30, dc) : dc };
}

/** The character's conditions as the sheet keeps them. */
export function sheetConditions(sheet: Pick<Sheet, 'status'>): SheetCondition[] {
  return sheet.status?.conditions ?? [];
}

/** The conditions set (from the table's picker): changed away. */
export function setSheetConditions(sheet: Sheet, conditions: readonly SheetCondition[]): Sheet {
  const status: SheetStatus = { ...sheet.status, changedAway: true };
  if (conditions.length) status.conditions = conditions.map((c) => ({ ...c }));
  else delete status.conditions;
  return { ...sheet, status };
}

/** Death saves while at 0 HP; null above it. */
export function sheetDeathSaves(sheet: Pick<Sheet, 'status'>, maxHp: number): DeathSaves | null {
  if (sheetHp(sheet, maxHp).current > 0) return null;
  return sheet.status?.deathSaves ?? { successes: 0, failures: 0 };
}

/** Death saves set by hand (a pip pressed). */
export function setSheetDeathSaves(sheet: Sheet, saves: DeathSaves): Sheet {
  return { ...sheet, status: { ...sheet.status, deathSaves: { ...saves }, changedAway: true } };
}

export interface DeathSaveResult {
  sheet: Sheet;
  /** What the roll did, for the readout. */
  said: string;
  stable: boolean;
  dead: boolean;
}

/**
 * A death save rolled at 0 HP, the tracker's rule: 10 or higher a success, below a failure, a 1
 * two failures, a 20 back to 1 HP. Three successes are kept as Stable and three failures as Dead
 * until healing; nothing is removed.
 */
export function rollSheetDeathSave(sheet: Sheet, maxHp: number, natural: number): DeathSaveResult {
  const saves = sheetDeathSaves(sheet, maxHp) ?? { successes: 0, failures: 0 };
  const out = applyDeathSave(saves, natural);
  if (out.revived) {
    const status: SheetStatus = {
      ...sheet.status,
      currentHp: Math.min(1, maxHp),
      changedAway: true,
    };
    delete status.deathSaves;
    if (maxHp <= 1) delete status.currentHp;
    return {
      sheet: { ...sheet, status },
      said: 'a 20: back on your feet with 1 HP',
      stable: false,
      dead: false,
    };
  }
  // The tracker clears a stable creature's saves; the sheet keeps the three to show it.
  const kept = out.stable ? { successes: 3, failures: saves.failures } : out.saves;
  const said = out.dead
    ? 'three failures: dead'
    : out.stable
      ? 'three successes: stable'
      : natural === 1
        ? 'a 1: two failures'
        : natural >= 10
          ? 'a success'
          : 'a failure';
  return {
    sheet: setSheetDeathSaves(sheet, kept),
    said,
    stable: out.stable,
    dead: out.dead,
  };
}

/** What a sheet holds of play rather than of the character: HP and conditions, and what is spent. */
const PLAY_STATE = ['status', 'slotsUsed', 'hitDiceUsed', 'inspiration', 'concentrating'] as const;

/**
 * A sheet read again from a PDF (ADR 0073), with the play state of the one it replaces: the PDF
 * has none, and without it the character would be at full HP with no conditions, which a table
 * would take as the player's change. Readers clamp HP, slots and hit dice to the new sheet.
 * Feature uses and item charges are per row and start full.
 */
export function withPlayState(next: Sheet, from: Sheet): Sheet {
  const out: Sheet = { ...next };
  for (const key of PLAY_STATE) {
    if (from[key] === undefined) delete out[key];
    else (out as Record<string, unknown>)[key] = from[key];
  }
  return out;
}

/**
 * HP on a long rest away from a table (ADR 0090): back to max, temporary HP and death saves gone,
 * one level of exhaustion off. At a table the table's HP is not the sheet's to restore.
 */
export function restStatus(sheet: Sheet): Sheet {
  const s = sheet.status;
  if (!s) return sheet;
  const status: SheetStatus = { ...s, changedAway: true };
  delete status.currentHp;
  delete status.tempHp;
  delete status.deathSaves;
  const conditions = (s.conditions ?? []).flatMap((c) => {
    if (c.name !== 'Exhaustion') return [c];
    const level = (c.level ?? 1) - 1;
    return level > 0 ? [{ ...c, level }] : [];
  });
  if (conditions.length) status.conditions = conditions;
  else delete status.conditions;
  return { ...sheet, status };
}

/**
 * What a joining character offers its table of its status (ADR 0090): HP, temporary HP and
 * conditions, only while changed away from a table. Death saves stay off the card.
 */
export function offeredStatus(character: Character): SheetOfferStatus | undefined {
  if (character.kind !== 'trifold' || !character.sheet?.status?.changedAway) return undefined;
  const sheet = character.sheet;
  const hp = sheetHp(sheet, tableNumbers(character).maxHp);
  return {
    currentHp: hp.current,
    tempHp: hp.temp,
    conditions: sheetConditions(sheet).map((c) => ({
      name: c.name,
      ...(c.level ? { level: c.level } : {}),
    })),
  };
}

/**
 * The table's HP and conditions for the character it holds, as the sheet keeps them (ADR 0090):
 * the status following the table, no longer changed away. Null when nothing differs.
 */
export function followTable(
  sheet: Sheet,
  table: { hp: HitPoints | null; conditions: readonly SheetCondition[] },
): Sheet | null {
  const s = sheet.status;
  const next: SheetStatus = {};
  if (table.hp) {
    if (table.hp.current < table.hp.max) next.currentHp = table.hp.current;
    if (table.hp.temp > 0) next.tempHp = table.hp.temp;
  } else {
    if (s?.currentHp !== undefined) next.currentHp = s.currentHp;
    if (s?.tempHp !== undefined) next.tempHp = s.tempHp;
  }
  if (table.conditions.length)
    next.conditions = table.conditions.map((c) => ({
      id: c.id,
      name: c.name,
      ...(c.level ? { level: c.level } : {}),
    }));
  // Death saves are the table's while at it; a sheet above 0 keeps none.
  if (s?.deathSaves && (next.currentHp ?? 1) === 0) next.deathSaves = s.deathSaves;
  if (JSON.stringify(next) === JSON.stringify(s ?? {})) return null;
  const { status: _old, ...rest } = sheet;
  return Object.keys(next).length ? { ...rest, status: next } : (rest as Sheet);
}
