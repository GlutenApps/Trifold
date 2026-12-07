let nextId = 0;

/**
 * Makes the id of a new row on a sheet (a feature, a spell, an item, an attack). Trifold passes
 * `ulid`, so new rows get ULIDs like every other id; the ids rows already have stay valid.
 */
export type NewRowId = () => string;

/**
 * The stand-in id for a new row when no `newId` is given: for tests and scripts only, since the
 * app always passes one. Stamped with the time and a counter, so even a stray caller never gives
 * two rows the same id, in one run or across runs.
 */
export const rowId = (prefix: string): string =>
  `${prefix}-${Date.now().toString(36)}-${(nextId += 1)}`;

/** The id of a new row: the caller's `newId`, else `rowId`'s stand-in with `prefix`. */
export const newRowId = (prefix: string, newId?: NewRowId): string =>
  newId ? newId() : rowId(prefix);
