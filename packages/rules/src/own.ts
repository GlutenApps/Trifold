/**
 * A table's value for a key, looked up among the table's own keys only: a name such as
 * "constructor" or "__proto__" (a homebrew class, a typed word) finds nothing rather than what
 * every object has of its own accord.
 */
export function own<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}
