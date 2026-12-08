import { create } from 'zustand';
import { glyphForCreature, type GlyphMatch, type IconTableSet } from '@trifold/rules';

/**
 * The token glyph lookup (DESIGN.md §6.8): the bundled mapping tables and the set of game-icons
 * names the build actually ships, fetched once from main and kept in memory for the session.
 * Nothing is written from here except a miss report, so the mapping can grow from real names.
 * Read-only for features; `load()` is safe to call from every mount.
 */
const EMPTY: IconTableSet = {
  creatureType: {},
  typeTags: {},
  nameKeywords: {},
  roleKeywords: {},
  synonyms: {},
};

/** The marker token's glyph, when the set has it. */
const MARKER_GLYPH = 'position-marker';

/** A creature to find a glyph for: its name, and its whole type, tag included (`creatureTypeText`). */
export interface GlyphCreature {
  name: string;
  type?: string | null;
}

interface IconState {
  tables: IconTableSet;
  available: Set<string>;
  loaded: boolean;
  load(): Promise<void>;
  /**
   * The glyph name for a creature (or 'marker'), or null when the tables have no match or the
   * icon set lacks the name. Misses are reported once per name so the tables can grow.
   */
  glyphForCreature(creature: GlyphCreature, kind: 'creature' | 'marker'): string | null;
  /**
   * The glyph for a creature and how the tables found it (`via: 'type'` is the creature type's
   * generic icon), or null when there is none the set has. No miss report: for previews that
   * look at many creatures at once (Library › Images). Answers are kept for the session.
   */
  matchCreature(creature: GlyphCreature): GlyphMatch | null;
}

/** `matchCreature`'s answers, for the tables and icon set they were worked out from. */
let matches = new Map<string, GlyphMatch | null>();
let matchesFor: { tables: IconTableSet; available: Set<string> } | null = null;

let loading: Promise<void> | null = null;

export const useIconStore = create<IconState>((set, get) => ({
  tables: EMPTY,
  available: new Set(),
  loaded: false,

  async load() {
    if (get().loaded) return;
    if (!loading) {
      loading = Promise.all([window.trifold.icons.tables(), window.trifold.icons.available()])
        .then(([tables, available]) => set({ tables, available: new Set(available), loaded: true }))
        .catch(() => set({ loaded: true }))
        .finally(() => {
          loading = null;
        });
    }
    await loading;
  },

  glyphForCreature(creature, kind) {
    const { tables, available } = get();
    if (kind === 'marker') return available.has(MARKER_GLYPH) ? MARKER_GLYPH : null;
    const match = glyphForCreature({ name: creature.name, type: creature.type ?? null }, tables);
    if (match && available.has(match.icon)) return match.icon;
    if (available.size > 0) {
      void window.trifold.icons.reportMiss(
        match ? `creature (icon ${match.icon} missing)` : 'creature',
        creature.name,
      );
    }
    return null;
  },

  matchCreature(creature) {
    const { tables, available } = get();
    if (matchesFor?.tables !== tables || matchesFor.available !== available) {
      matches = new Map();
      matchesFor = { tables, available };
    }
    const key = `${creature.name}\u0000${creature.type ?? ''}`;
    let match = matches.get(key);
    if (match === undefined) {
      const found = glyphForCreature({ name: creature.name, type: creature.type ?? null }, tables);
      match = found && available.has(found.icon) ? found : null;
      matches.set(key, match);
    }
    return match;
  },
}));
