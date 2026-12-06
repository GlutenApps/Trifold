import { ABILITIES, type Ability } from '@trifold/schema';

/**
 * The six abilities' names, one home for every reader: the ordered keys themselves are
 * `ABILITIES` in `@trifold/schema`, the skills' tables are in `character/derive`.
 */

/** Ability names as a sheet shows them. */
export const ABILITY_NAMES: Readonly<Record<Ability, string>> = {
  str: 'Strength',
  dex: 'Dexterity',
  con: 'Constitution',
  int: 'Intelligence',
  wis: 'Wisdom',
  cha: 'Charisma',
};

/** The short labels beside a skill or an attack: "Str", "Dex". */
export const ABILITY_SHORT: Readonly<Record<Ability, string>> = {
  str: 'Str',
  dex: 'Dex',
  con: 'Con',
  int: 'Int',
  wis: 'Wis',
  cha: 'Cha',
};

/** An ability by its full name in lower case ("strength" → str): look a word up lowercased. */
export const ABILITY_BY_NAME: Readonly<Record<string, Ability>> = {
  strength: 'str',
  dexterity: 'dex',
  constitution: 'con',
  intelligence: 'int',
  wisdom: 'wis',
  charisma: 'cha',
};

/**
 * The ability a word names in full, in lower case as the table has it; none for any other word,
 * including one an object has of its own accord ("constructor"). Callers lowercase and trim.
 */
export function abilityByName(word: string): Ability | undefined {
  return Object.hasOwn(ABILITY_BY_NAME, word) ? ABILITY_BY_NAME[word] : undefined;
}

/**
 * The abilities a text names in full, in the usual order, whatever their case. `wholeWords`
 * asks for the name as a word of its own; without it the name anywhere in the text counts.
 */
export function abilitiesInText(text: string, wholeWords = false): Ability[] {
  const lower = text.toLowerCase();
  return ABILITIES.filter((a) =>
    wholeWords
      ? new RegExp(`\\b${ABILITY_NAMES[a]}\\b`, 'i').test(text)
      : lower.includes(ABILITY_NAMES[a].toLowerCase()),
  );
}
