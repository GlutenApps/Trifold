import { blankCharacter } from '@trifold/rules';
import type { Character, CharacterBuild, CharacterEdition, Sheet } from '@trifold/schema';

/**
 * The stand-in character a sheet is shown as before there is one to save: a builder's review, a
 * PDF's preview. Never saved, so its id is not a real one, and its dates are `at` as given: the
 * builders give none, the PDF import a fixed date. `campaign` is the campaign the character is
 * being made for, so the rules check reads that campaign's content, as it will for the saved one.
 * `build` is the build log the character will be saved with, where there is one (a builder's),
 * so the check counts against it what it will count once the character is saved.
 */
export function previewCharacter(
  name: string,
  sheet: Sheet,
  edition: CharacterEdition,
  more: {
    notes?: string;
    at?: string;
    campaign?: Character['campaign'] | null;
    build?: CharacterBuild;
  } = {},
): Character {
  const character = blankCharacter({
    id: 'preview',
    name,
    kind: 'trifold',
    at: more.at ?? '',
    edition,
    sheet,
    notes: more.notes ?? '',
    campaign: more.campaign ?? null,
  });
  return more.build ? { ...character, build: more.build } : character;
}
