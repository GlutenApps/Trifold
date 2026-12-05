/**
 * Lists the DM orders by hand (counters, timers): each item carries an `order`, and these sort,
 * move and append without knowing what the items are.
 */
export interface Ordered {
  id: string;
  name: string;
  order: number;
}

/** Items in list order (ties by name, then id, so the list never shuffles). */
export function sortByOrder<T extends Ordered>(items: readonly T[]): T[] {
  return [...items].sort(
    (a, b) => a.order - b.order || a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
}

/**
 * Puts item `id` at `index` (in the list without it) and renumbers the list from 0. Returns
 * the items whose `order` changed; empty when nothing moved or the id is unknown.
 */
export function moveOrdered<T extends Ordered>(
  items: readonly T[],
  id: string,
  index: number,
): T[] {
  const list = sortByOrder(items);
  const from = list.findIndex((c) => c.id === id);
  if (from < 0) return [];
  const [moved] = list.splice(from, 1);
  const at = Math.max(0, Math.min(list.length, Math.trunc(index)));
  list.splice(at, 0, moved!);
  return list.flatMap((c, i) => (c.order === i ? [] : [{ ...c, order: i }]));
}

/** The `order` for a new item: after every other one. */
export function nextListOrder(items: readonly Pick<Ordered, 'order'>[]): number {
  return Math.max(-1, ...items.map((c) => c.order)) + 1;
}
