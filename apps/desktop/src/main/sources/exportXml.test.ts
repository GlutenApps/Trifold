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
    source('campaign:silt', 'This campaign', 'campaign', false),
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

describe('planXmlExport (ADR 0098)', () => {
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

  it("exports a campaign's own creatures, with no attribution when none copies the SRD", async () => {
    const plan = await planXmlExport(
      catalog({ 'campaign:silt': [feat('a', 'campaign:silt')] }),
      'campaign:silt',
    );
    expect(plan.preview.written).toEqual({ feat: 1 });
    expect(plan.preview.userContent).toEqual({ records: 0, sources: [] });
    expect(plan.attribution).toBeNull();
  });

  it('follows a copy of a copy back to the record its text came from', async () => {
    const homebrew = [
      feat('h1', 'homebrew', { recordId: 'o1', sourceId: 'srd-2024' }),
      feat('h2', 'homebrew', { recordId: 'o2', sourceId: 'x1' }),
      feat('h3', 'homebrew', { recordId: 'h2', sourceId: 'homebrew' }),
      feat('mine', 'homebrew'),
    ];
    const plan = await planXmlExport(
      catalog({
        homebrew,
        'campaign:silt': [
          // An NPC's own stat block from a homebrew copy of an SRD record.
          feat('c1', 'campaign:silt', { recordId: 'h1', sourceId: 'homebrew' }),
          // From a homebrew copy of an imported record, two copies deep.
          feat('c2', 'campaign:silt', { recordId: 'h3', sourceId: 'homebrew' }),
          // From the DM's own homebrew: nothing to say.
          feat('c3', 'campaign:silt', { recordId: 'mine', sourceId: 'homebrew' }),
          // From a homebrew record since deleted: can't be checked.
          feat('c4', 'campaign:silt', { recordId: 'deleted', sourceId: 'homebrew' }),
        ],
      }),
      'campaign:silt',
    );
    expect(plan.preview.userContent).toEqual({ records: 2, sources: ['Gloomwood'] });
    expect(plan.attribution).toBe(SRD_ATTRIBUTION['srd-2024']);
  });

  it('stops on a loop in hand-edited files', async () => {
    const plan = await planXmlExport(
      catalog({
        homebrew: [
          feat('a', 'homebrew', { recordId: 'b', sourceId: 'homebrew' }),
          feat('b', 'homebrew', { recordId: 'a', sourceId: 'homebrew' }),
        ],
      }),
      'homebrew',
    );
    expect(plan.preview.userContent).toEqual({ records: 2, sources: [] });
  });

  it('refuses an imported file, an SRD and shared content, and a campaign with no creatures', async () => {
    const records = { x1: [feat('a', 'x1')], 'srd-2024': [feat('b', 'srd-2024')] };
    for (const id of ['x1', 'srd-2024', 'shared:c1', 'nope']) {
      await expect(planXmlExport(catalog(records), id)).rejects.toThrow(
        'Only homebrew and campaign creatures can be exported',
      );
    }
    await expect(planXmlExport(catalog({}), 'campaign:empty')).rejects.toThrow(
      'This campaign has no creatures of its own',
    );
  });

  it('writes the file with the attribution at the top', async () => {
    dir = await mkdtemp(join(tmpdir(), 'trifold-xml-'));
    const plan = await planXmlExport(
      catalog({ homebrew: [feat('b', 'homebrew', { recordId: 'o', sourceId: 'srd-2024' })] }),
      'homebrew',
    );
    const path = join(dir, 'out.xml');
    expect(await writeXmlExport(plan, path)).toEqual({ written: { feat: 1 }, renamed: 0 });
    const xml = await readFile(path, 'utf8');
    expect(xml).toContain(
      '<!-- This work includes material from the System Reference Document 5.2.1',
    );
    expect(xml).toContain(
      '<feat><name>Feat b [5.5e]</name><text>Some text.</text><text>Source: Trifold Homebrew</text>',
    );
  });
});
