let nextId = 0;

/** An id for a new row on a sheet (a feature, a spell, an item, an attack), unique in this run. */
export const rowId = (prefix: string): string =>
  `${prefix}-${Date.now().toString(36)}-${(nextId += 1)}`;
