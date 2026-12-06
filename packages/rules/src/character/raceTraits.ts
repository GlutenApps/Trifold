import type { SpeciesRecord } from '@trifold/schema';

/**
 * What the two readers of an SRD 5.1 race share (`readRaces2014` for the 2014 builder,
 * `readLegacySpecies` for one used the 2024 way): a trait's text by name, the traits kept on a
 * sheet, the speed and the size.
 */

/** Traits the builders read into numbers or leave out. */
const SKIP = /^(description|ability score increase|age|alignment|size|speed|languages)$/i;

/** A trait's text by its name in lower case ("speed"), or ''. */
export const raceTrait = (r: SpeciesRecord, name: string): string =>
  r.data.traits.find((t) => t.name.toLowerCase() === name)?.text ?? '';

/** The traits a sheet lists: all but the ones read into numbers and the race's story. */
export const raceTraitsKept = (r: SpeciesRecord): Array<{ name: string; text: string }> =>
  r.data.traits
    .filter((t) => !SKIP.test(t.name) && t.category !== 'description')
    .map((t) => ({ name: t.name, text: t.text }));

/**
 * Walking speed in feet, from the Speed trait or, for a book's race, its speed field
 * (DATA-FORMATS.md §2.11); 0 when neither says.
 */
export const raceSpeed = (r: SpeciesRecord): number =>
  Number(
    /(\d+)\s*feet/i.exec(raceTrait(r, 'speed'))?.[1] ??
      /^\s*(\d+)/.exec(r.data.speed ?? '')?.[1] ??
      0,
  );

/**
 * The sizes a race or species can be, from the first text that names one: "Small or Medium" in
 * words, or a book's size code ("S", "M"). Medium when none does.
 */
export function raceSizes(...texts: string[]): Array<'Small' | 'Medium'> {
  for (const text of texts) {
    const sizes = (['Small', 'Medium'] as const).filter((s) =>
      new RegExp(`\\b${s}\\b`, 'i').test(text),
    );
    if (sizes.length) return [...sizes];
    const code = text.trim().toUpperCase();
    if (code === 'S') return ['Small'];
    if (code === 'M') return ['Medium'];
  }
  return ['Medium'];
}
