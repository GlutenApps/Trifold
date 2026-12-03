import { useEffect, useMemo, useState } from 'react';
import {
  checkSheet,
  readClass,
  readSubclass,
  type CheckDefinitions,
  type ClassOption,
  type Finding,
  type SubclassOption,
} from '@trifold/rules';
import type { Character, CharacterEdition } from '@trifold/schema';
import { recordsOf } from './builder/options';

/**
 * The rules check on a sheet (ADR 0085): the bundled SRD's classes and subclasses for the
 * character's edition, read once a session, and the findings for the sheet. Until a campaign's
 * books feed it (ADR 0086), the SRD is what a character is checked against.
 */

const loaded = new Map<CharacterEdition, Promise<CheckDefinitions>>();
const NONE: CheckDefinitions = { classes: [], subclasses: [] };

async function load(edition: CharacterEdition): Promise<CheckDefinitions> {
  const records = await recordsOf('class', edition === '2014' ? 'srd-2014' : 'srd-2024');
  const classes: ClassOption[] = [];
  const subclasses: SubclassOption[] = [];
  for (const r of records) {
    if (r.kind !== 'class') continue;
    const sub = readSubclass(r);
    if (sub) subclasses.push(sub);
    else {
      const cls = readClass(r);
      if (cls) classes.push(cls);
    }
  }
  return { classes, subclasses };
}

/** The definitions for an edition; a failed or empty read is tried again next time. */
export function checkDefinitions(edition: CharacterEdition): Promise<CheckDefinitions> {
  let p = loaded.get(edition);
  if (!p) {
    p = load(edition).then(
      (d) => {
        if (!d.classes.length) loaded.delete(edition);
        return d;
      },
      () => {
        loaded.delete(edition);
        return NONE;
      },
    );
    loaded.set(edition, p);
  }
  return p;
}

/** The rules check's findings for a Trifold character's sheet; none for an External one. */
export function useClassCheck(character: Character): Finding[] {
  const [defs, setDefs] = useState<{ edition: CharacterEdition; d: CheckDefinitions } | null>(null);
  const edition = character.edition;
  useEffect(() => {
    let live = true;
    void checkDefinitions(edition).then((d) => live && setDefs({ edition, d }));
    return () => {
      live = false;
    };
  }, [edition]);
  const sheet = character.kind === 'trifold' ? character.sheet : undefined;
  return useMemo(
    () => (sheet && defs && defs.edition === edition ? checkSheet(sheet, defs.d, edition) : []),
    [sheet, defs, edition],
  );
}
