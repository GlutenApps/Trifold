import { blankCharacter } from '@trifold/rules';
import type { Character, CharacterEdition, Sheet } from '@trifold/schema';

/**
 * The stand-in character a sheet is shown as before there is one to save: a builder's review, a
 * PDF's preview. Never saved, so its id is not a real one, and its dates are `at` as given: the
 * builders give none, the PDF import a fixed date.
 */
export function previewCharacter(
  name: string,
  sheet: Sheet,
  edition: CharacterEdition,
  notes = '',
  at = '',
): Character {
  return blankCharacter({ id: 'preview', name, kind: 'trifold', at, edition, sheet, notes });
}
