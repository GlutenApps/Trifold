import { createContext, useContext } from 'react';
import type { CharacterEdition } from '@trifold/schema';

/**
 * The edition of the character whose sheet is drawn, for the rows that read a linked record
 * (`recordForEdition`): a legacy character's rows read the SRD 5.1 record of their key. The sheet
 * view and the sheet editor provide it; elsewhere a row reads the compendium's first record.
 */
export const SheetEdition = createContext<CharacterEdition | undefined>(undefined);

export const useSheetEdition = (): CharacterEdition | undefined => useContext(SheetEdition);
