import { useMemo } from 'react';
import {
  checkSheet,
  contentFindings,
  sheetOptions,
  withContentFindings,
  type Finding,
} from '@trifold/rules';
import type { Character } from '@trifold/schema';
import { useClassDefinitions, useContentFor } from './classDefinitions';
import { useCharacterContent, useContentKeys } from './contentKeys';

/**
 * The rules check on a sheet (ADR 0085): the findings for a Trifold character's sheet against the
 * classes and subclasses its edition's books define (`classDefinitions.ts`), in the content set of
 * the campaign it plays in (ADR 0086), then the options it names that the set does not give.
 */

/**
 * The rules check's findings for a Trifold character's sheet; none for an External one.
 * `sharedBy` names the player whose shared sheet the GM is reading (ADR 0086): their own books and
 * homebrew, where the setting allows them, are not checked rather than outside it.
 */
export function useClassCheck(
  character: Pick<Character, 'id' | 'builtFor' | 'kind' | 'sheet' | 'edition' | 'build'>,
  contentFor?: string | null,
  sharedBy?: string,
): Finding[] {
  const own = useContentFor(character);
  const forCampaign = contentFor === undefined ? own : contentFor;
  const defs = useClassDefinitions(character.edition, forCampaign);
  const keys = useContentKeys(forCampaign);
  const content = useCharacterContent(forCampaign);
  const sheet = character.kind === 'trifold' ? character.sheet : undefined;
  const build = character.build;
  const edition = character.edition;
  return useMemo(() => {
    if (!sheet || !defs) return [];
    const found = checkSheet(sheet, defs, edition, build);
    if (forCampaign === null || !keys) return found;
    const outside = contentFindings(sheetOptions(sheet, build), {
      keys: {
        ...keys,
        class: new Set(defs.classes.map((c) => c.key)),
        subclass: new Set(defs.subclasses.map((s) => s.key)),
      },
      content,
      sharedBy,
    });
    return withContentFindings(found, outside);
  }, [sheet, build, defs, edition, forCampaign, keys, content, sharedBy]);
}
