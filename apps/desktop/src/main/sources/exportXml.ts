import { writeFile } from 'node:fs/promises';
import type { XmlExportPreview } from '@trifold/api';
import { SRD_ATTRIBUTION, writeCompendiumXml } from '@trifold/importers';
import type { CompendiumRecord, Source } from '@trifold/schema';
import { isCampaignSource } from '@trifold/rules';
import type { SourceCatalog } from './catalog';

/**
 * Compendium XML export of the DM's own records (DESIGN.md §6.2, DATA-FORMATS.md §2.15, ADR 0098):
 * the Library's homebrew or a campaign's creatures, in the format the other apps read, with what
 * the DM should know before sharing the file. An imported file or an SRD is never exported: the
 * DM has the original, and a copy written from what the import read would carry its gaps as fact.
 * A copy (`basedOn`) of a record from a source flagged `nonSrd` is user content and the panel warns
 * first (DESIGN.md §8); a copy of SRD text takes the SRD's attribution statement into the file, as
 * its licence asks.
 */

export interface XmlExportPlan {
  source: Source;
  records: CompendiumRecord[];
  preview: XmlExportPreview;
  attribution: string | null;
}

/** The DM's own records: the Library's homebrew and each campaign's creatures. */
function exportable(source: Source): boolean {
  return source.kind === 'homebrew' || source.kind === 'campaign';
}

export async function planXmlExport(
  catalog: SourceCatalog,
  sourceId: string,
): Promise<XmlExportPlan> {
  const sources = await catalog.list();
  const source = sources.find((s) => s.id === sourceId);
  // A campaign without creatures has no source in the catalog.
  if (!source && isCampaignSource(sourceId))
    throw new Error('This campaign has no creatures of its own');
  if (!source || !exportable(source))
    throw new Error('Only homebrew and campaign creatures can be exported');
  const records = await catalog.readAllRecords(sourceId);
  const byId = new Map(sources.map((s) => [s.id, s]));

  const userSources = new Set<string>();
  let userRecords = 0;
  const srd = new Set<string>();
  for (const record of records) {
    if (!record.basedOn) continue;
    const from = byId.get(record.basedOn.sourceId);
    if (from?.kind === 'srd') srd.add(from.id);
    // A copy whose original's source is gone can't be checked, so it counts as user content.
    if (!from || from.license.nonSrd) {
      userRecords += 1;
      if (from) userSources.add(from.name);
    }
  }

  const { written, leftOut } = writeCompendiumXml(records);
  const attribution =
    [...srd]
      .sort()
      .map((id) => SRD_ATTRIBUTION[id] ?? byId.get(id)?.license.attribution ?? '')
      .filter(Boolean)
      .join(' ') || null;
  return {
    source,
    records,
    attribution,
    preview: {
      sourceName: source.name,
      written,
      leftOut,
      userContent: { records: userRecords, sources: [...userSources].sort() },
    },
  };
}

/**
 * Writes the plan's file to a path the DM chose. A copy outside the Library, theirs to keep: not
 * a Library write.
 */
export async function writeXmlExport(
  plan: XmlExportPlan,
  path: string,
): Promise<{ written: XmlExportPreview['written']; renamed: number }> {
  const { xml, written, renamed } = writeCompendiumXml(plan.records, {
    attribution: plan.attribution,
  });
  await writeFile(path, xml, 'utf8');
  return { written, renamed };
}
