import { useEffect, useState } from 'react';
import {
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
import { classDefinitions, currentCampaignId } from '../classDefinitions';

/**
 * What the guided builder offers (docs/BUILDER.md): the classes and subclasses of every book the
 * compendium shows (ADR 0085, `classDefinitions.ts`), and the bundled SRD 5.2.1's backgrounds,
 * species, feats, spells and items, read through `@trifold/rules`. Loaded once per builder
 * through the compendium API; a record the rules layer cannot read is left out.
 */

const SRD_2024 = 'srd-2024';
const SRD_2014 = 'srd-2014';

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
}

/** A bundled SRD's records of one kind, read whole through the compendium API. */
export async function recordsOf(kind: RecordKind, source = SRD_2024): Promise<CompendiumRecord[]> {
  const found = await window.trifold.compendium.search({
    kind,
    sourceIds: [source],
    edition: source === SRD_2024 ? '2024' : '2014',
    limit: 500,
  });
  const records = await Promise.all(found.rows.map((r) => window.trifold.compendium.get(r.id)));
  return records.filter((r): r is CompendiumRecord => !!r && r.sourceId === source);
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

export async function loadBuilderOptions(): Promise<BuilderOptions> {
  const campaignId = currentCampaignId();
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
  ] = await Promise.all([
    classDefinitions('2024', campaignId),
    recordsOf('background'),
    recordsOf('species'),
    recordsOf('feat'),
    recordsOf('item'),
    recordsOf('spell'),
    recordsOf('background', SRD_2014),
    recordsOf('species', SRD_2014),
    classDefinitions('2014', campaignId),
    recordsOf('spell', SRD_2014),
    recordsOf('feat', SRD_2014),
    recordsOf('item', SRD_2014),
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

/** The builder's options, loaded once; null while loading, with an error if it failed. */
export function useBuilderOptions(): { options: BuilderOptions | null; error: string | null } {
  const [options, setOptions] = useState<BuilderOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    loadBuilderOptions()
      .then((o) => live && setOptions(o))
      .catch((err: unknown) => live && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      live = false;
    };
  }, []);
  return { options, error };
}
