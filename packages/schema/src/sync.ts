import { z } from 'zod';
import { IsoDateTime } from './common';
import { TableNumbers } from './character';

/**
 * A PC's sheet and its card kept in step (ADR 0093): the values each side last showed, kept by
 * the player's Trifold in `joined.json`, and the notices each side reads of what the other
 * changed, kept in `joined.json` and in the GM's `sheet-notices.json`.
 */

const int = z.number().int();

/** A sheet's or a card's values: name, table numbers, sheet link, HP and conditions. */
export const SyncValues = z.object({
  name: z.string().min(1).max(80),
  numbers: TableNumbers,
  sheetUrl: z.string().max(2000).optional(),
  status: z.object({
    currentHp: int.min(0).max(999),
    tempHp: int.min(0).max(999),
    conditions: z
      .array(z.object({ name: z.string().min(1).max(60), level: int.min(1).max(6).optional() }))
      .max(30),
  }),
});
export type SyncValues = z.infer<typeof SyncValues>;

/** What each side last showed, value by value, when the two were last in step. */
export const SyncBase = z.object({ sheet: SyncValues, card: SyncValues });
export type SyncBase = z.infer<typeof SyncBase>;

/** A value both sides changed while apart, for the GM to pick (ADR 0093). */
export const SyncConflict = z.object({
  /** Which value (`SyncField`). */
  field: z.string().min(1).max(40),
  /** "HP", "AC". */
  label: z.string().max(60),
  /** Each side's value as the notice shows it. */
  sheet: z.string().max(200),
  card: z.string().max(200),
  /** The GM's pick, once made. */
  picked: z.enum(['sheet', 'card']).optional(),
});
export type SyncConflict = z.infer<typeof SyncConflict>;

/**
 * What one side changed on a character while the other was away, for the other to read until Got
 * it: "Level 4 → 5", and the values both changed.
 */
export const SyncNotice = z.object({
  id: z.string().min(1).max(64),
  at: IsoDateTime,
  /** The PC on the GM's side. */
  pcId: z.string().min(1).max(64),
  /** The character's name, as the notice was made. */
  name: z.string().max(80),
  /** Who changed it: the player's device on the GM's side; empty on the player's, for the GM. */
  from: z.string().max(80).default(''),
  /** "Level 4 → 5", one per value. */
  changes: z.array(z.string().max(200)).max(40).default([]),
  conflicts: z.array(SyncConflict).max(40).default([]),
  /** The GM's side only: the sheet's values the conflicts are between, to write the one picked. */
  offer: SyncValues.optional(),
  /**
   * What happened to the character as a whole (ADR 0093): `added`, a player brought it and the
   * table made or gave back its card; `left`, the player took it out of the campaign (the GM's
   * side); `removed`, the GM took it out (the player's side). Absent for changes to its values.
   */
  event: z.enum(['added', 'left', 'removed']).optional(),
});
export type SyncNotice = z.infer<typeof SyncNotice>;

export const SHEET_NOTICES_SCHEMA_VERSION = 1;

/** `campaigns/<slug>/sheet-notices.json`: what players changed, for the GM (ADR 0093). */
export const SheetNoticesFile = z.object({
  schemaVersion: z.literal(SHEET_NOTICES_SCHEMA_VERSION),
  notices: z.array(SyncNotice).max(200).default([]),
});
export type SheetNoticesFile = z.infer<typeof SheetNoticesFile>;
