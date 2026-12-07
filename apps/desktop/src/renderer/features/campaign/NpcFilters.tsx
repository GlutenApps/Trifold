import {
  npcNoneCount,
  npcValueOptions,
  type FilterableNpc,
  type NpcField,
  type NpcFilter,
  type NpcGroupBy,
  type NpcStatus,
} from '@trifold/rules';

/** A location or role choice as a `<select>` value: any, the NPCs with none, or one value. */
const ANY = '';
const NONE = '-';
const toSelect = (key: string | null) => (key === null ? ANY : key === '' ? NONE : `v:${key}`);
const fromSelect = (value: string) => (value === ANY ? null : value === NONE ? '' : value.slice(2));

const STATUSES: { value: NpcStatus; label: string }[] = [
  { value: 'any', label: 'Any status' },
  { value: 'alive', label: 'Alive' },
  { value: 'dead', label: 'Dead' },
  { value: 'hurt', label: 'Hurt' },
  { value: 'companions', label: 'Companions' },
  { value: 'claimable', label: 'Players can claim' },
];

const GROUPINGS: { value: NpcGroupBy; label: string }[] = [
  { value: 'none', label: 'No groups' },
  { value: 'location', label: 'Group by location' },
  { value: 'role', label: 'Group by role' },
];

/** What a field's "none" is called, in its list and as a group heading. */
export const NO_VALUE: Record<NpcField, string> = { location: 'No location', role: 'No role' };

/**
 * The NPCs tab's filter row (ADR 0092): find, location, role, status and grouping, then how many
 * are shown and Clear filters while any choice hides NPCs. The lists come from the NPCs' own
 * values, each with its count.
 */
export function NpcFilterRow({
  npcs,
  filter,
  shown,
  on,
  onChange,
  onClear,
}: {
  npcs: readonly FilterableNpc[];
  filter: NpcFilter;
  /** How many NPCs the choices leave. */
  shown: number;
  /** Whether any choice hides NPCs. */
  on: boolean;
  onChange(patch: Partial<NpcFilter>): void;
  onClear(): void;
}) {
  const valueSelect = (field: NpcField, any: string, label: string) => {
    const none = npcNoneCount(npcs, field);
    const picked = filter[field];
    const options = npcValueOptions(npcs, field);
    // A value picked before its last NPC changed stays listed, so the list shows what is picked.
    if (picked && !options.some((o) => o.key === picked)) {
      options.push({ key: picked, label: picked, count: 0 });
    }
    return (
      <select
        aria-label={label}
        value={toSelect(picked)}
        onChange={(e) => onChange({ [field]: fromSelect(e.target.value) })}
      >
        <option value={ANY}>{any}</option>
        {options.map((o) => (
          <option key={o.key} value={toSelect(o.key)}>
            {o.label} ({o.count})
          </option>
        ))}
        {(none > 0 || picked === '') && (
          <option value={NONE}>
            {NO_VALUE[field]} ({none})
          </option>
        )}
      </select>
    );
  };
  return (
    <div className="row filters npc-filters" role="group" aria-label="Find NPCs">
      <input
        type="text"
        aria-label="Find by name, role or location"
        placeholder="Find by name, role or location"
        value={filter.text}
        onChange={(e) => onChange({ text: e.target.value })}
      />
      {valueSelect('location', 'Any location', 'Location')}
      {valueSelect('role', 'Any role', 'Role')}
      <select
        aria-label="Status"
        value={filter.status}
        onChange={(e) => onChange({ status: e.target.value as NpcStatus })}
      >
        {STATUSES.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </select>
      <select
        aria-label="Group by"
        value={filter.groupBy}
        onChange={(e) => onChange({ groupBy: e.target.value as NpcGroupBy })}
      >
        {GROUPINGS.map((g) => (
          <option key={g.value} value={g.value}>
            {g.label}
          </option>
        ))}
      </select>
      {on && (
        <>
          <span className="muted small" role="status">
            {shown} of {npcs.length}
          </span>
          <button type="button" className="btn" onClick={onClear}>
            Clear filters
          </button>
        </>
      )}
    </div>
  );
}
