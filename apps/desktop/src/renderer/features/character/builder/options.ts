import { useEffect, useState } from 'react';
import {
  prerequisitesFromRule,
  readBackground,
  readLegacyBackground,
  readLegacySpecies,
  readRaces2014,
  readSpecies,
  type CheckDefinitions,
  type Race2014,
  type SubclassOption,
  type BackgroundOption,
  type ClassOption,
  type SpeciesOption,
} from '@trifold/rules';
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
}

export interface BuilderOptions {
  classes: Array<Offered<ClassOption>>;
  /** Subclasses, each naming its class (Level up). */
  subclasses: Array<Offered<SubclassOption>>;
  backgrounds: Array<Offered<BackgroundOption>>;
  species: Array<Offered<SpeciesOption>>;
  /** SRD 5.1 backgrounds and species, used the 2024 way (Legacy options). */
  legacyBackgrounds: Array<Offered<BackgroundOption>>;
  legacySpecies: Array<Offered<SpeciesOption>>;
  feats: FeatRecord[];
  /** The SRD's items by lowercased name, for starting equipment. */
  items: Map<string, ItemRecord>;
  /** The SRD's spells, each with the classes whose lists hold it. */
  spells: SpellRecord[];
  /** The 2014 builder's lists, from the bundled SRD 5.1 (docs/BUILDER.md, phase 8). */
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
}

/**
 * A content set's records of one kind and edition, one per key: the highest-priority copy, as
 * the compendium lists it (ADR 0027).
 */
export async function recordsIn(
  kind: RecordKind,
  edition: '2024' | '2014',
  contentFor: string | null,
): Promise<CompendiumRecord[]> {
  const found = await window.trifold.compendium.search({
    kind,
    edition,
    contentFor,
    preferEdition: edition,
    limit: 2000,
  });
  const records = await Promise.all(found.rows.map((r) => window.trifold.compendium.get(r.id)));
  return records.filter((r): r is CompendiumRecord => !!r && r.kind === kind);
}

const refOf = (r: CompendiumRecord): SheetRef => ({
  kind: r.kind,
  key: r.key,
  name: r.displayName,
});

/** A class or subclass by kind, key and name, as a sheet and a build name it. */
const classRef = (o: { key: string; name: string }): SheetRef => ({
  kind: 'class',
  key: o.key,
  name: o.name,
});

/** Definitions as the builder offers them, by name. */
function offeredClasses(defs: CheckDefinitions): {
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

export async function loadBuilderOptions(contentFor: string | null): Promise<BuilderOptions> {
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
      prerequisites: oldRules.reduce((found, r) => {
        if (found.size || r.kind !== 'rule') return found;
        return prerequisitesFromRule(r.data.text);
      }, new Map<string, string>()),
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
 * error if it failed.
 */
export function useBuilderOptions(contentFor: string | null): {
  options: BuilderOptions | null;
  error: string | null;
} {
  const [state, setState] = useState<{
    key: string | null;
    options: BuilderOptions | null;
    error: string | null;
  }>({ key: null, options: null, error: null });
  useEffect(() => {
    let live = true;
    loadBuilderOptions(contentFor)
      .then((options) => live && setState({ key: contentFor, options, error: null }))
      .catch(
        (err: unknown) =>
          live &&
          setState({
            key: contentFor,
            options: null,
            error: err instanceof Error ? err.message : String(err),
          }),
      );
    return () => {
      live = false;
    };
  }, [contentFor]);
  return state.key === contentFor ? state : { options: null, error: null };
}
