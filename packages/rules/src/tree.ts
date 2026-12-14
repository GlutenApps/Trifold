/**
 * Tree helpers shared by the scene tree and the notes tree: ordering, siblings, navigation and
 * moves. An item sits under `parentId` (null at the root) at `order` among its siblings; ties
 * break on creation time. Folders are whatever `isFolder` says.
 */

export interface TreeItem {
  id: string;
  parentId?: string | null;
  order: number;
  createdAt: string;
}

export interface TreeRow<T extends TreeItem> {
  item: T;
  depth: number;
}

export type IsFolder<T> = (item: T) => boolean;

/** Where a dragged row is let go relative to the row under the pointer. */
export type DropPosition = 'before' | 'after' | 'inside';

function sorted<T extends TreeItem>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt));
}

export function childrenOf<T extends TreeItem>(items: readonly T[], parentId: string | null): T[] {
  return sorted(items.filter((s) => (s.parentId ?? null) === parentId));
}

/**
 * Depth-first rows for rendering. Folders in `collapsed` keep their rows out of the list. An
 * item the walk from the root never reaches is shown at the root with what is under it: an
 * orphan (missing parent), or items in a parent cycle from a damaged or hand-edited file, which
 * would otherwise be on no row.
 */
export function flattenTree<T extends TreeItem>(
  items: readonly T[],
  isFolder: IsFolder<T>,
  collapsed: ReadonlySet<string> = new Set(),
): TreeRow<T>[] {
  const rows: TreeRow<T>[] = [];
  const placed = new Set<string>();
  const walk = (parentId: string, depth: number, showing: boolean) => {
    for (const item of childrenOf(items, parentId)) {
      if (placed.has(item.id)) continue;
      placed.add(item.id);
      if (showing) rows.push({ item, depth });
      if (isFolder(item)) walk(item.id, depth + 1, showing && !collapsed.has(item.id));
    }
  };
  const top = (item: T) => {
    placed.add(item.id);
    rows.push({ item, depth: 0 });
    if (isFolder(item)) walk(item.id, 1, !collapsed.has(item.id));
  };
  for (const item of childrenOf(items, null)) if (!placed.has(item.id)) top(item);
  // What is left goes in from the highest of its parents not yet on a row.
  const byId = new Map(items.map((i) => [i.id, i]));
  const highest = (item: T): T => {
    const seen = new Set([item.id]);
    for (let at = item; ;) {
      const up = at.parentId ? byId.get(at.parentId) : undefined;
      if (!up || seen.has(up.id) || placed.has(up.id)) return at;
      seen.add(up.id);
      at = up;
    }
  };
  for (const item of sorted(items)) {
    while (!placed.has(item.id)) top(highest(item));
  }
  return rows;
}

export function siblingsOf<T extends TreeItem>(items: readonly T[], item: T): T[] {
  return childrenOf(items, item.parentId ?? null);
}

/** The item `step` positions away among its siblings, wrapping. */
export function siblingAt<T extends TreeItem>(
  items: readonly T[],
  item: T,
  step: 1 | -1,
): T | null {
  const siblings = siblingsOf(items, item);
  if (siblings.length < 2) return null;
  const i = siblings.findIndex((s) => s.id === item.id);
  return siblings[(i + step + siblings.length) % siblings.length] ?? null;
}

export function parentOf<T extends TreeItem>(items: readonly T[], item: T): T | null {
  return items.find((s) => s.id === item.parentId) ?? null;
}

export function firstChildOf<T extends TreeItem>(items: readonly T[], item: T): T | null {
  return childrenOf(items, item.id)[0] ?? null;
}

/** Next order value among a parent's children. */
export function nextOrder<T extends TreeItem>(
  items: readonly T[],
  parentId: string | null,
): number {
  const siblings = childrenOf(items, parentId);
  return siblings.length ? Math.max(...siblings.map((s) => s.order)) + 1 : 0;
}

/** Swaps order values with the neighbouring sibling; returns the two items to save, or null. */
export function reorder<T extends TreeItem>(
  items: readonly T[],
  item: T,
  step: 1 | -1,
): [T, T] | null {
  const siblings = siblingsOf(items, item);
  const i = siblings.findIndex((s) => s.id === item.id);
  const j = i + step;
  const other = siblings[j];
  if (i === -1 || !other) return null;
  // Renumber both from their positions so equal `order` values can't stick.
  return [
    { ...item, order: j },
    { ...other, order: i },
  ];
}

/**
 * The children of `id` as they are once `id` is removed: under its parent, after the last item
 * there, in the order given. Empty when `id` is unknown or holds nothing.
 */
export function liftChildren<T extends TreeItem>(items: readonly T[], id: string): T[] {
  const target = items.find((i) => i.id === id);
  if (!target) return [];
  const parentId = target.parentId ?? null;
  let order = Math.max(
    -1,
    ...items.filter((i) => (i.parentId ?? null) === parentId).map((i) => i.order),
  );
  return items
    .filter((i) => i.parentId === id)
    .map((child) => ({ ...child, parentId, order: ++order }));
}

/** Every item under `id`, depth-first: the contents of a folder. */
export function descendantsOf<T extends TreeItem>(items: readonly T[], id: string): T[] {
  const out: T[] = [];
  // A parent cycle (a damaged file) ends the walk rather than the stack.
  const seen = new Set<string>([id]);
  const walk = (parentId: string) => {
    for (const child of childrenOf(items, parentId)) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      out.push(child);
      walk(child.id);
    }
  };
  walk(id);
  return out;
}

/** The folders from the root down to `item`'s parent, nearest last. */
export function ancestorsOf<T extends TreeItem>(items: readonly T[], item: T): T[] {
  const out: T[] = [];
  const seen = new Set<string>([item.id]);
  let cursor = parentOf(items, item);
  while (cursor && !seen.has(cursor.id)) {
    out.unshift(cursor);
    seen.add(cursor.id);
    cursor = parentOf(items, cursor);
  }
  return out;
}

/** True when `id` may become a child of `parentId`: not itself, not anything it holds. */
export function canPlaceUnder<T extends TreeItem>(
  items: readonly T[],
  id: string,
  parentId: string | null,
): boolean {
  if (parentId === null) return true;
  if (parentId === id) return false;
  return !descendantsOf(items, id).some((d) => d.id === parentId);
}

/**
 * Where a drop lands: the folder and index for `draggedId` let go `position` relative to
 * `targetId`. `inside` goes last in a folder (ignored on anything else). Null when the drop
 * would put a folder into itself, or the ids are unknown.
 */
export function dropTarget<T extends TreeItem>(
  items: readonly T[],
  isFolder: IsFolder<T>,
  draggedId: string,
  targetId: string,
  position: DropPosition,
): { parentId: string | null; index: number } | null {
  const target = items.find((i) => i.id === targetId);
  if (!target || targetId === draggedId) return null;
  if (position === 'inside') {
    if (!isFolder(target) || !canPlaceUnder(items, draggedId, target.id)) return null;
    return { parentId: target.id, index: childrenOf(items, target.id).length };
  }
  const parentId = target.parentId ?? null;
  if (!canPlaceUnder(items, draggedId, parentId)) return null;
  const siblings = childrenOf(items, parentId).filter((s) => s.id !== draggedId);
  const at = siblings.findIndex((s) => s.id === targetId);
  return { parentId, index: position === 'before' ? at : at + 1 };
}

/**
 * Puts `id` under `parentId` at `index` among the siblings there (clamped) and renumbers that
 * folder from 0. Returns every item whose place changed, ready to save; empty when nothing
 * moves or the move is not allowed.
 */
export function placeItem<T extends TreeItem>(
  items: readonly T[],
  id: string,
  parentId: string | null,
  index: number,
): T[] {
  const item = items.find((i) => i.id === id);
  if (!item || !canPlaceUnder(items, id, parentId)) return [];
  const siblings = childrenOf(items, parentId).filter((s) => s.id !== id);
  const at = Math.max(0, Math.min(index, siblings.length));
  siblings.splice(at, 0, { ...item, parentId });
  return siblings
    .map((s, order) => ({ ...s, order }))
    .filter((s) => {
      const before = items.find((i) => i.id === s.id)!;
      return (before.parentId ?? null) !== (s.parentId ?? null) || before.order !== s.order;
    });
}
