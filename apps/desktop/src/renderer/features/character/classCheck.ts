import { useMemo } from 'react';
import { checkSheet, type Finding } from '@trifold/rules';
import type { Character } from '@trifold/schema';
import { useClassDefinitions, useContentFor } from './classDefinitions';

/**
 * The rules check on a sheet (ADR 0085): the findings for a Trifold character's sheet against the
 * classes and subclasses its edition's books define (`classDefinitions.ts`), in the content set of
 * the campaign it plays in (ADR 0086).
 */

/** The rules check's findings for a Trifold character's sheet; none for an External one. */
export function useClassCheck(character: Character, contentFor?: string | null): Finding[] {
  const own = useContentFor(character);
  const defs = useClassDefinitions(character.edition, contentFor === undefined ? own : contentFor);
  const sheet = character.kind === 'trifold' ? character.sheet : undefined;
  const edition = character.edition;
  return useMemo(
    () => (sheet && defs ? checkSheet(sheet, defs, edition) : []),
    [sheet, defs, edition],
  );
}
