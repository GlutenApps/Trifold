import { parseCompendiumXml } from '@trifold/importers';
import type { CompendiumRecord, MonsterRecord } from '@trifold/schema';
import fixture from '../../../../../fixtures/compendium-sample.xml?raw';

/** What renderer tests share of the SRD-only sample compendium, fixtures/compendium-sample.xml. */

/** The sample compendium's records, parsed as a source with this id and default edition. */
export function sampleRecords(
  sourceId: string,
  defaultEdition: '2014' | '2024',
): CompendiumRecord[] {
  return parseCompendiumXml(fixture, { sourceId, defaultEdition }).records;
}

/** The monster with this name, tags and all; throws when the records hold none. */
export function monsterNamed(records: CompendiumRecord[], name: string): MonsterRecord {
  const r = records.find((x) => x.kind === 'monster' && x.name === name);
  if (!r || r.kind !== 'monster') throw new Error(name);
  return r;
}

/** The 2024 Goblin Warrior among the sample compendium's records. */
export function goblinWarrior(records: CompendiumRecord[]): MonsterRecord {
  return records.find(
    (r): r is MonsterRecord => r.kind === 'monster' && r.name === 'Goblin Warrior [5.5e]',
  )!;
}
