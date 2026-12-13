import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SRD_ATTRIBUTION } from '@trifold/importers';
import type { CompendiumRecord, Source } from '@trifold/schema';
import { afterEach, describe, expect, it } from 'vitest';
import type { SourceCatalog } from './catalog';
import { planXmlExport, writeXmlExport } from './exportXml';

const source = (id: string, name: string, kind: Source['kind'], nonSrd: boolean): Source => ({
  schemaVersion: 1,
  id,
  name,
  kind,
  enabled: true,
  defaultEdition: '2024',
  edition2024Books: [],
  license: { attribution: null, nonSrd },
  importedAt: '2026-12-01T00:00:00.000Z',
  importerVersion: 1,
  recordCounts: {},
  warnings: [],
});

const feat = (
  id: string,
  sourceId: string,
  basedOn?: { recordId: string; sourceId: string },
): CompendiumRecord => ({
  schemaVersion: 1,
  id,
  key: id,
  name: `Feat ${id}`,
  displayName: `Feat ${id}`,
  sourceId,
  sourceBook: 'Trifold Homebrew',
  edition: '2024',
  tags: [],
  ...(basedOn ? { basedOn } : {}),
  kind: 'feat',
  data: { text: 'Some text.', rolls: [], modifiers: [], extra: {} },
});

function catalog(records: Record<string, CompendiumRecord[]>): SourceCatalog {
  const sources = [
    source('srd-2024', 'SRD 5.2.1', 'srd', false),
    source('x1', 'Gloomwood', 'xml', true),
    source('homebrew', 'Homebrew', 'homebrew', false),
    source('shared:c1', 'Shared', 'shared', false),
  ];
  return {
    list: async () => sources,
    readAllRecords: async (id) => records[id] ?? [],
  };
}

let dir: string | null = null;
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = null;
});

describe('planXmlExport', () => {
  it("counts the homebrew's copies of imported content, named, and of removed sources, unnamed", async () => {
    const plan = await planXmlExport(
      catalog({
        homebrew: [
          feat('a', 'homebrew'),
          feat('b', 'homebrew', { recordId: 'o1', sourceId: 'x1' }),
          feat('c', 'homebrew', { recordId: 'o2', sourceId: 'gone' }),
          feat('d', 'homebrew', { recordId: 'o3', sourceId: 'srd-2024' }),
        ],
      }),
      'homebrew',
    );
    expect(plan.preview).toEqual({
      sourceName: 'Homebrew',
      written: { feat: 4 },
      leftOut: {},
      userContent: { records: 2, sources: ['Gloomwood'] },
    });
    // A copy of SRD text carries the SRD's statement, as its licence asks.
    expect(plan.attribution).toBe(SRD_ATTRIBUTION['srd-2024']);
  });

  it('counts every record of an imported file, and none of an SRD', async () => {
    const records = { x1: [feat('a', 'x1')], 'srd-2024': [feat('b', 'srd-2024')] };
    const file = await planXmlExport(catalog(records), 'x1');
    expect(file.preview.userContent).toEqual({ records: 1, sources: ['Gloomwood'] });
    expect(file.attribution).toBeNull();
    const srd = await planXmlExport(catalog(records), 'srd-2024');
    expect(srd.preview.userContent).toEqual({ records: 0, sources: [] });
    expect(srd.attribution).toBe(SRD_ATTRIBUTION['srd-2024']);
  });

  it('refuses what a GM shared and a source that is not there', async () => {
    await expect(planXmlExport(catalog({}), 'shared:c1')).rejects.toThrow('cannot be exported');
    await expect(planXmlExport(catalog({}), 'nope')).rejects.toThrow('cannot be exported');
  });

  it('writes the file with the attribution at the top', async () => {
    dir = await mkdtemp(join(tmpdir(), 'trifold-xml-'));
    const plan = await planXmlExport(catalog({ 'srd-2024': [feat('b', 'srd-2024')] }), 'srd-2024');
    const path = join(dir, 'out.xml');
    expect(await writeXmlExport(plan, path)).toEqual({ written: { feat: 1 }, renamed: 0 });
    const xml = await readFile(path, 'utf8');
    expect(xml).toContain(
      '<!-- This work includes material from the System Reference Document 5.2.1',
    );
    expect(xml).toContain('<feat><name>Feat b [5.5e]</name><text>Some text.</text>');
  });
});
