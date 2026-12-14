import { useEffect, useState } from 'react';
import {
  prerequisitesFromRule,
  multiclassGainsFromRule,
  type MulticlassGain,
  readBackground,
  readLegacyBackground,
  readLegacySpecies,
  readRaces2014,
  readSpecies,
  refOrigin,
  type ClassDefinitions,
  type Race2014,
  type SubclassOption,
  type BackgroundOption,
  type ClassOption,
  type SpeciesOption,
} from '@trifold/rules';
import { errorMessage } from '@trifold/schema';
import type {
  CompendiumRecord,
  FeatRecord,
  ItemRecord,
  RecordKind,
  SheetRef,
  SpeciesRecord,
  SpellRecord,
} from '@trifold/schema';
import { classDefinitions } from '../classDefinitions';
import { useAsksAllowed } from '../contentKeys';
import { searchAll } from '../../compendium/searchAll';

/**
 * What the guided builder and Level up offer (docs/BUILDER.md): the classes, subclasses,
 * backgrounds, species, feats, spells and items of a content set (ADR 0086), read through
 * `@trifold/rules`. The set is named by the campaign the character is for (`contentFor`): its
 * Player Character Content gives the SRD, books and homebrew to read; null reads the whole
 * Library. Loaded once per builder through the compendium API; a record the rules layer cannot
 * read is left out.
 */

export interface Offered<T> {
  option: T;
  ref: SheetRef;
  /**
   * Outside the campaign's Player Character Content, offered because its players may ask for
   * anything else (ADR 0086): marked Ask your GM, and the GM approves or declines it.
   */
  ask?: boolean;
}

export interface BuilderOptions {
  classes: Array<Offered<ClassOption>>;
  /** Subclasses, each naming its class (Level up). */
  subclasses: Array<Offered<SubclassOption>>;
  backgrounds: Array<Offered<BackgroundOption>>;
  species: Array<Offered<SpeciesOption>>;
  /** The set's 2014 backgrounds and species, used the 2024 way (Legacy options). */
  legacyBackgrounds: Array<Offered<BackgroundOption>>;
  legacySpecies: Array<Offered<SpeciesOption>>;
  feats: FeatRecord[];
  /** The set's items by lowercased name, for starting equipment. */
  items: Map<string, ItemRecord>;
  /** The set's spells, each with the classes whose lists hold it. */
  spells: SpellRecord[];
  /** The 2014 builder's lists, from the set's 2014 records (docs/BUILDER.md, phase 8). */
  srd2014: Srd2014Options;
}

export interface Srd2014Options {
  classes: Array<Offered<ClassOption>>;
  subclasses: Array<Offered<SubclassOption>>;
  /** Races with their subraces; `subraceRefs` names each subrace's record by key. */
  races: Array<Offered<Race2014> & { subraceRefs: Map<string, SheetRef> }>;
  spells: SpellRecord[];
  feats: FeatRecord[];
  items: Map<string, ItemRecord>;
  /** The SRD 5.1's multiclassing prerequisites, by class key (ADR 0085 item 6). */
  prerequisites: Map<string, string>;
  /** The SRD 5.1's multiclassing proficiencies, by class key (ADR 0085 item 6). */
  multiclassGains: Map<string, MulticlassGain>;
}

/**
 * A content set's records of one kind and edition, one per key: the highest-priority copy, as
 * the compendium lists it (ADR 0027).
 */
async function recordsIn(
  kind: RecordKind,
  edition: '2024' | '2014',
  contentFor: string | null,
): Promise<CompendiumRecord[]> {
  const found = await searchAll({ kind, edition, contentFor, preferEdition: edition });
  const records = await Promise.all(found.map((r) => window.trifold.compendium.get(r.id)));
  return records.filter((r): r is CompendiumRecord => !!r && r.kind === kind);
}

/**
 * A record by kind, key and name, as a sheet and a build name it, with where it was found
 * (`SheetRef.from`, ADR 0086) for the rules check.
 */
export const refOf = (r: CompendiumRecord): SheetRef => ({
  kind: r.kind,
  key: r.key,
  name: r.displayName,
  from: refOrigin(r),
});

/** A class or subclass by kind, key and name, with where its record was found. */
const classRef = (o: {
  key: string;
  name: string;
  sourceId?: string;
  book?: string;
}): SheetRef => ({
  kind: 'class',
  key: o.key,
  name: o.name,
  ...(o.sourceId ? { from: refOrigin({ sourceId: o.sourceId, sourceBook: o.book }) } : {}),
});

/** Definitions as the builder offers them, by name. */
function offeredClasses(defs: ClassDefinitions): {
  classes: Array<Offered<ClassOption>>;
  subclasses: Array<Offered<SubclassOption>>;
} {
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  return {
    classes: [...defs.classes].sort(byName).map((option) => ({ option, ref: classRef(option) })),
    subclasses: [...defs.subclasses]
      .sort(byName)
      .map((option) => ({ option, ref: classRef(option) })),
  };
}

/**
 * The builder's options for a content set. With `ask` (the campaign lets players ask for anything
 * else, ADR 0086), the whole Library's classes, subclasses, backgrounds and species that the set
 * does not give follow the set's own, marked to ask the GM about. Feats, spells and items are the
 * set's only.
 */
async function loadBuilderOptions(contentFor: string | null, ask = false): Promise<BuilderOptions> {
  if (!ask || contentFor === null) return loadSet(contentFor);
  const [set, all] = await Promise.all([loadSet(contentFor), loadSet(null)]);
  const more = <T, O extends Offered<T>>(mine: O[], whole: O[]): O[] => {
    const have = new Set(mine.map((o) => o.ref.key));
    return [
      ...mine,
      ...whole.filter((o) => !have.has(o.ref.key)).map((o) => ({ ...o, ask: true })),
    ];
  };
  return {
    ...set,
    classes: more(set.classes, all.classes),
    subclasses: more(set.subclasses, all.subclasses),
    backgrounds: more(set.backgrounds, all.backgrounds),
    species: more(set.species, all.species),
    legacyBackgrounds: more(set.legacyBackgrounds, all.legacyBackgrounds),
    legacySpecies: more(set.legacySpecies, all.legacySpecies),
    srd2014: {
      ...set.srd2014,
      classes: more(set.srd2014.classes, all.srd2014.classes),
      subclasses: more(set.srd2014.subclasses, all.srd2014.subclasses),
      races: more(set.srd2014.races, all.srd2014.races),
    },
  };
}

async function loadSet(contentFor: string | null): Promise<BuilderOptions> {
  const [
    defs,
    backgrounds,
    species,
    feats,
    items,
    spells,
    oldBackgrounds,
    oldSpecies,
    oldDefs,
    oldSpells,
    oldFeats,
    oldItems,
    oldRules,
  ] = await Promise.all([
    classDefinitions('2024', contentFor),
    recordsIn('background', '2024', contentFor),
    recordsIn('species', '2024', contentFor),
    recordsIn('feat', '2024', contentFor),
    recordsIn('item', '2024', contentFor),
    recordsIn('spell', '2024', contentFor),
    recordsIn('background', '2014', contentFor),
    recordsIn('species', '2014', contentFor),
    classDefinitions('2014', contentFor),
    recordsIn('spell', '2014', contentFor),
    recordsIn('feat', '2014', contentFor),
    recordsIn('item', '2014', contentFor),
    recordsIn('rule', '2014', contentFor),
  ]);
  const oldSpeciesRecords = oldSpecies.filter((r): r is SpeciesRecord => r.kind === 'species');
  const speciesRefs = new Map(oldSpeciesRecords.map((r) => [r.key, refOf(r)]));
  const byName = <T extends { option: { name: string } }>(a: T, b: T) =>
    a.option.name.localeCompare(b.option.name);
  return {
    ...offeredClasses(defs),
    backgrounds: backgrounds
      .flatMap((r) => {
        const option = r.kind === 'background' ? readBackground(r) : null;
        return option ? [{ option, ref: refOf(r) }] : [];
      })
      .sort(byName),
    species: species
      .flatMap((r) => (r.kind === 'species' ? [{ option: readSpecies(r), ref: refOf(r) }] : []))
      .sort(byName),
    legacyBackgrounds: oldBackgrounds
      .flatMap((r) =>
        r.kind === 'background' ? [{ option: readLegacyBackground(r), ref: refOf(r) }] : [],
      )
      .sort(byName),
    legacySpecies: oldSpecies
      .flatMap((r) => {
        const option = r.kind === 'species' ? readLegacySpecies(r) : null;
        return option ? [{ option, ref: refOf(r) }] : [];
      })
      .sort(byName),
    srd2014: {
      ...offeredClasses(oldDefs),
      races: readRaces2014(oldSpeciesRecords).map((option) => ({
        option,
        ref: speciesRefs.get(option.key) ?? { kind: 'species', key: option.key, name: option.name },
        subraceRefs: new Map(
          option.subraces.flatMap((s) => {
            const r = speciesRefs.get(s.key);
            return r ? [[s.key, r] as const] : [];
          }),
        ),
      })),
      spells: oldSpells
        .filter((r): r is SpellRecord => r.kind === 'spell')
        .sort((a, b) => a.displayName.localeCompare(b.displayName)),
      feats: oldFeats.filter((r): r is FeatRecord => r.kind === 'feat'),
      // The fullest table: the prerequisites rule, whichever rule sorts first.
      prerequisites: oldRules.reduce((found, r) => {
        if (r.kind !== 'rule') return found;
        const table = prerequisitesFromRule(r.data.text);
        return table.size > found.size ? table : found;
      }, new Map<string, string>()),
      multiclassGains: oldRules.reduce((found, r) => {
        if (found.size || r.kind !== 'rule') return found;
        return multiclassGainsFromRule(r.data.text);
      }, new Map<string, MulticlassGain>()),
      items: new Map(
        oldItems
          .filter((r): r is ItemRecord => r.kind === 'item')
          .map((r) => [r.displayName.toLowerCase(), r]),
      ),
    },
    feats: feats.filter((r): r is FeatRecord => r.kind === 'feat'),
    spells: spells
      .filter((r): r is SpellRecord => r.kind === 'spell')
      .sort((a, b) => a.displayName.localeCompare(b.displayName)),
    items: new Map(
      items
        .filter((r): r is ItemRecord => r.kind === 'item')
        .map((r) => [r.displayName.toLowerCase(), r]),
    ),
  };
}

/**
 * The builder's options for a content set, loaded once per set; null while loading, with an
 * error if it failed. A joined campaign that lets players ask adds what they may ask for.
 */
export function useBuilderOptions(contentFor: string | null): {
  options: BuilderOptions | null;
  error: string | null;
} {
  const ask = useAsksAllowed(contentFor);
  const key = `${contentFor ?? ''}|${ask}`;
  const [state, setState] = useState<{
    key: string | null;
    options: BuilderOptions | null;
    error: string | null;
  }>({ key: null, options: null, error: null });
  useEffect(() => {
    let live = true;
    loadBuilderOptions(contentFor, ask)
      .then((options) => live && setState({ key, options, error: null }))
      .catch(
        (err: unknown) =>
          live &&
          setState({
            key,
            options: null,
            error: errorMessage(err),
          }),
      );
    return () => {
      live = false;
    };
  }, [contentFor, ask, key]);
  return state.key === key ? state : { options: null, error: null };
}
