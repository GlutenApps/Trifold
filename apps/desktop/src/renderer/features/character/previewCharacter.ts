import { blankCharacter } from '@trifold/rules';
import type { Character, CharacterEdition, Sheet } from '@trifold/schema';

/**
 * The stand-in character a sheet is shown as before there is one to save: a builder's review, a
 * PDF's preview. Never saved, so its id is not a real one, and its dates are `at` as given: the
 * builders give none, the PDF import a fixed date. `builtFor` is the campaign the character is
 * being made for, so the rules check reads that campaign's content, as it will for the saved one.
 */
export function previewCharacter(
  name: string,
  sheet: Sheet,
  edition: CharacterEdition,
  more: { notes?: string; at?: string; builtFor?: Character['builtFor'] | null } = {},
): Character {
  return blankCharacter({
    id: 'preview',
    name,
    kind: 'trifold',
    at: more.at ?? '',
    edition,
    sheet,
    notes: more.notes ?? '',
    builtFor: more.builtFor ?? null,
  });
}
