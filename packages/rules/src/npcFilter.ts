/**
 * Finding NPCs in a campaign (ADR 0092): the NPCs tab's search, its location and role lists
 * built from the values the NPCs already have, its status choices, and grouping. Pure.
 */

/** An NPC as these functions see it. */
export interface FilterableNpc {
  name: string;
  role: string;
  location: string;
  isAlive: boolean;
  hp?: { current: number; max: number } | undefined;
  companionOf?: string | undefined;
  playerControllable?: boolean | undefined;
}

export type NpcField = 'location' | 'role';
export type NpcStatus = 'any' | 'alive' | 'dead' | 'hurt' | 'companions' | 'claimable';
export type NpcGroupBy = 'none' | NpcField;

/**
 * The tab's choices. A field's value is a key from `npcValueKey`: null for any, `''` for the
 * NPCs with none.
 */
export interface NpcFilter {
  text: string;
  location: string | null;
  role: string | null;
  status: NpcStatus;
  groupBy: NpcGroupBy;
}

export const NO_NPC_FILTER: NpcFilter = {
  text: '',
  location: null,
  role: null,
  status: 'any',
  groupBy: 'none',
};

/** One choice in a location or role list: the key, the spelling used most, and how many. */
export interface NpcValueOption {
  key: string;
  label: string;
  count: number;
}

/** A role or location as one value: case and spaces around and between words ignored. */
export function npcValueKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * The values `field` takes across `npcs`, by name, each with the spelling used most (the first
 * seen on a tie) and its count. NPCs with none are left out: `npcNoneCount` counts them.
 */
export function npcValueOptions(npcs: readonly FilterableNpc[], field: NpcField): NpcValueOption[] {
  const byKey = new Map<string, { count: number; spellings: Map<string, number> }>();
  for (const npc of npcs) {
    const key = npcValueKey(npc[field]);
    if (!key) continue;
    const entry = byKey.get(key) ?? { count: 0, spellings: new Map<string, number>() };
    entry.count++;
    const spelling = npc[field].trim().replace(/\s+/g, ' ');
    entry.spellings.set(spelling, (entry.spellings.get(spelling) ?? 0) + 1);
    byKey.set(key, entry);
  }
  return [...byKey]
    .map(([key, { count, spellings }]) => {
      let label = '';
      let most = 0;
      for (const [spelling, n] of spellings) {
        if (n > most) [label, most] = [spelling, n];
      }
      return { key, label, count };
    })
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
}

/** How many of `npcs` have no value for `field`. */
export function npcNoneCount(npcs: readonly FilterableNpc[], field: NpcField): number {
  return npcs.filter((n) => !npcValueKey(n[field])).length;
}

/** Whether `npc` is in the status asked for. Hurt is carried HP below max. */
export function npcHasStatus(npc: FilterableNpc, status: NpcStatus): boolean {
  switch (status) {
    case 'any':
      return true;
    case 'alive':
      return npc.isAlive;
    case 'dead':
      return !npc.isAlive;
    case 'hurt':
      return !!npc.hp && npc.hp.current < npc.hp.max;
    case 'companions':
      return !!npc.companionOf;
    case 'claimable':
      return !!npc.playerControllable;
  }
}

/** Whether `npc` passes every choice in `filter`. The text matches name, role or location. */
export function matchesNpcFilter(npc: FilterableNpc, filter: NpcFilter): boolean {
  const text = npcValueKey(filter.text);
  if (text && ![npc.name, npc.role, npc.location].some((v) => npcValueKey(v).includes(text))) {
    return false;
  }
  if (filter.location !== null && npcValueKey(npc.location) !== filter.location) return false;
  if (filter.role !== null && npcValueKey(npc.role) !== filter.role) return false;
  return npcHasStatus(npc, filter.status);
}

/** Whether any choice that hides NPCs is on. Grouping hides nothing. */
export function npcFilterIsOn(filter: NpcFilter): boolean {
  return (
    !!filter.text.trim() ||
    filter.location !== null ||
    filter.role !== null ||
    filter.status !== 'any'
  );
}

export interface NpcGroup<T> {
  /** The value's key; `''` for the group with none. */
  key: string;
  label: string;
  npcs: T[];
}

/**
 * `npcs` in groups by `field`, each group in the list's own order. Groups are by name, the one
 * with no value last, labelled `noneLabel`.
 */
export function groupNpcs<T extends FilterableNpc>(
  npcs: readonly T[],
  field: NpcField,
  noneLabel: string,
): NpcGroup<T>[] {
  const labels = new Map(npcValueOptions(npcs, field).map((o) => [o.key, o.label]));
  const groups = new Map<string, T[]>();
  for (const npc of npcs) {
    const key = npcValueKey(npc[field]);
    groups.set(key, [...(groups.get(key) ?? []), npc]);
  }
  return [...groups]
    .map(([key, list]) => ({ key, label: key ? labels.get(key)! : noneLabel, npcs: list }))
    .sort((a, b) =>
      !a.key ? 1 : !b.key ? -1 : a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }),
    );
}
