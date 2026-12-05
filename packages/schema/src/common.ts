import { z } from 'zod';

/** ISO 8601 date-time. On disk we always write UTC (`Date#toISOString`). */
export const IsoDateTime = z.iso.datetime({ offset: true });

export const Edition = z.enum(['2024', '2014', 'unknown']);
export type Edition = z.infer<typeof Edition>;

export const RecordKind = z.enum([
  'monster',
  'spell',
  'item',
  'feat',
  'species',
  'background',
  'class',
  'condition',
  'rule',
]);
export type RecordKind = z.infer<typeof RecordKind>;

export const Ability = z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']);
export type Ability = z.infer<typeof Ability>;
/** The six abilities in their usual order. */
export const ABILITIES: readonly Ability[] = Ability.options;

/** An id that is safe as a file or folder name: letters, digits, `_` and `-`, at most 64. */
export const SafeId = z.string().regex(/^[0-9A-Za-z_-]{1,64}$/);

/** The text of a thrown value, for banners and logs: an Error's message, else String(err). */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function nowIso(): string {
  return new Date().toISOString();
}
