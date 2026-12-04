import type { RecordKind } from '@trifold/schema';

/**
 * Where a compendium creature's Library-wide art lives (ADR 0033): `art/<kind>/<key>.png`, shared
 * by every source and edition of that creature. Kept apart from `art.ts` so the campaign packager
 * can read it without Electron.
 */
export const creatureArtPath = (kind: RecordKind, key: string) => `art/${kind}/${key}.png`;

/** Keys are normalised names (lowercase words); nothing else reaches a file name. */
export const ART_KEY = /^[a-z0-9][a-z0-9 '-]*$/;
