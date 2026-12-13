import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CompendiumRecord, MonsterRecord } from '@trifold/schema';
import { describe, expect, it } from 'vitest';
import { writeCompendiumXml } from './exportXml';
import { parseCompendiumXml } from './index';

const FIXTURES = join(__dirname, '..', '..', '..', '..', 'fixtures');

function parse(xml: string, edition2024Books: string[] = []) {
  let ids = 0;
  return parseCompendiumXml(xml, {
    sourceId: 'src-test',
    defaultEdition: '2014',
    edition2024Books,
    newId: () => `id-${(ids += 1)}`,
  });
}

/** What a record says, without what an import makes up (its id) or how its name is spelled. */
function comparable(record: CompendiumRecord) {
  const { id: _id, name: _name, ...rest } = record;
  return rest;
}

function byKindAndName(records: readonly CompendiumRecord[]) {
  return [...records]
    .map(comparable)
    .sort((a, b) =>
      `${a.kind}:${a.displayName}:${a.edition}`.localeCompare(
        `${b.kind}:${b.displayName}:${b.edition}`,
      ),
    );
}

describe('writeCompendiumXml', () => {
  it.each([
    ['compendium-sample.xml', ['System Reference Document 5.2.1']],
    ['class-sample.xml', []],
  ])('writes %s so it imports again as the same records', (file, books) => {
    const first = parse(readFileSync(join(FIXTURES, file), 'utf8'), books);
    const { xml, written, leftOut } = writeCompendiumXml(first.records);
    const second = parse(xml, books);
    expect(second.warnings).toEqual(first.warnings);
    expect(written).toEqual(first.counts);
    expect(leftOut).toEqual({});
    expect(byKindAndName(second.records)).toEqual(byKindAndName(first.records));
  });

  it('starts with the compendium root and a licence statement as a comment', () => {
    const { xml } = writeCompendiumXml([], { attribution: 'Licensed -- CC BY 4.0 & more' });
    expect(xml.split('\n').slice(0, 3)).toEqual([
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!-- Licensed - - CC BY 4.0 & more -->',
      '<compendium version="5" auto_indent="NO">',
    ]);
  });

  it('writes what a homebrew record holds that the name and text do not say', () => {
    const [base] = parse(
      readFileSync(join(FIXTURES, 'compendium-sample.xml'), 'utf8'),
    ).records.filter((r): r is MonsterRecord => r.kind === 'monster');
    const action = { ...base!.data.actions[0]!, name: 'Sting', displayName: 'Sting' };
    const record: MonsterRecord = {
      ...base!,
      name: 'Copy of Lantern Wisp',
      displayName: 'Copy of Lantern Wisp',
      edition: '2024',
      sourceBook: 'Trifold Homebrew',
      sourcePage: undefined,
      data: {
        ...base!.data,
        description: 'Drifts over marshes. <Bright> & quick.',
        speeds: { walk: 10, fly: 40, hover: true, notes: [], raw: '30 ft.' },
        bonusActions: [
          { ...action, name: 'Flicker', displayName: 'Flicker', uses: { count: 2, per: 'day' } },
        ],
        proficiencyBonus: 3,
      },
    };
    const { xml } = writeCompendiumXml([record]);
    expect(xml).toContain('<name>Copy of Lantern Wisp [5.5e]</name>');
    expect(xml).toContain('<speed>walk 10 ft., fly 40 ft. (hover)</speed>');
    expect(xml).toContain('<name>Flicker (Bonus Action)</name>');
    expect(xml).toContain('<recharge>2/DAY</recharge>');
    expect(xml).toContain(
      '<description>Drifts over marshes. &lt;Bright&gt; &amp; quick.\n\nSource: Trifold Homebrew</description>',
    );
    const [back] = parse(xml).records as MonsterRecord[];
    expect(back!.edition).toBe('2024');
    expect(back!.sourceBook).toBe('Trifold Homebrew');
    expect(back!.data.description).toBe('Drifts over marshes. <Bright> & quick.');
    expect(back!.data.speeds).toMatchObject({ walk: 10, fly: 40, hover: true });
    expect(back!.data.proficiencyBonus).toBe(3);
    expect(back!.data.bonusActions[0]).toMatchObject({
      displayName: 'Flicker',
      uses: { count: 2, per: 'day' },
    });
  });

  it('numbers a second record of one name and leaves out conditions and rules', () => {
    const [spell] = parse(
      readFileSync(join(FIXTURES, 'compendium-sample.xml'), 'utf8'),
    ).records.filter((r) => r.kind === 'spell');
    const rule = {
      schemaVersion: 1,
      id: 'r1',
      key: 'cover',
      name: 'Cover',
      displayName: 'Cover',
      sourceId: 's',
      edition: '2014',
      tags: [],
      kind: 'rule',
      data: { text: 'Walls help.', section: '', order: 0, extra: {} },
    } as CompendiumRecord;
    const { xml, written, leftOut, renamed } = writeCompendiumXml([
      spell!,
      { ...spell!, id: 'other' },
      rule,
    ]);
    expect(written).toEqual({ spell: 2 });
    expect(leftOut).toEqual({ rule: 1 });
    expect(renamed).toBe(1);
    expect(xml).toContain(`<name>${spell!.name} 2</name>`);
  });
});
