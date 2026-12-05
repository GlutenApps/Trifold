import { describe, expect, it } from 'vitest';
import { parseCampaignXml } from '../campaign/index';
import { parseCompendiumXml } from './index';

/**
 * DATA-FORMATS.md §2.9 for species and backgrounds, whose citation sits in a trait's text, and
 * ground rule 5 for a top-level `<text>` these kinds do not read. SRD content only.
 */

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<compendium version="5">
  <race>
    <name>Dwarf</name>
    <size>M</size>
    <speed>25</speed>
    <text>Kept as an unknown element.</text>
    <trait>
      <name>Darkvision</name>
      <text>You can see in dim light within 60 feet of you as if it were bright light.</text>
    </trait>
    <trait>
      <name>Dwarven Resilience</name>
      <text>You have advantage on saving throws against poison.

Source: System Reference Document 5.1 p. 18</text>
    </trait>
  </race>
  <background>
    <name>Acolyte</name>
    <proficiency>Insight, Religion</proficiency>
    <text>Kept as an unknown element.</text>
    <trait>
      <name>Shelter of the Faithful</name>
      <text>You and your companions can receive free healing and care at a temple of your faith.

Source: System Reference Document 5.1 p. 60</text>
    </trait>
  </background>
</compendium>`;

const { records } = parseCompendiumXml(XML, { sourceId: 'src', defaultEdition: '2014' });

describe('a Source line in a trait', () => {
  it('goes to the species’ header and leaves the trait’s text', () => {
    const dwarf = records.find((r) => r.kind === 'species');
    if (dwarf?.kind !== 'species') throw new Error('no species');
    expect(dwarf.sourceBook).toBe('System Reference Document 5.1');
    expect(dwarf.sourcePage).toBe(18);
    expect(dwarf.data.traits.map((t) => t.text)).toEqual([
      'You can see in dim light within 60 feet of you as if it were bright light.',
      'You have advantage on saving throws against poison.',
    ]);
  });

  it('does the same for a background', () => {
    const acolyte = records.find((r) => r.kind === 'background');
    if (acolyte?.kind !== 'background') throw new Error('no background');
    expect(acolyte.sourceBook).toBe('System Reference Document 5.1');
    expect(acolyte.sourcePage).toBe(60);
    expect(acolyte.data.traits[0]?.text).not.toContain('Source:');
  });
});

describe('a top-level text on a species or a background', () => {
  it('is kept in extra, not dropped', () => {
    for (const kind of ['species', 'background'] as const) {
      const record = records.find((r) => r.kind === kind);
      if (record?.kind !== kind) throw new Error(kind);
      expect(Object.keys(record.data.extra)).toEqual(['text']);
    }
  });
});

describe('a campaign’s repeated inline stat block', () => {
  it('warns once about what it lacks, not once for each combatant', () => {
    // No size, hit points or challenge rating: each warned for every wolf.
    const wolf = (label: string) =>
      `<combatant><monster><enemy>1</enemy><label>${label}</label><name>Wolf</name><type>beast</type><ac>13</ac><abilities>12,15,12,3,12,6</abilities></monster></combatant>`;
    let n = 0;
    const result = parseCampaignXml(
      `<data><campaign><name>Wolves</name><encounter><name>Pack</name>${wolf('Wolf 1')}${wolf('Wolf 2')}${wolf('Wolf 3')}</encounter></campaign></data>`,
      { statBlockSourceId: 'camp', defaultEdition: '2014', newId: () => `id-${(n += 1)}` },
    );
    expect(result.encounters[0]?.combatants).toHaveLength(3);
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(new Set(result.warnings).size).toBe(result.warnings.length);
  });
});
