import { writeFile } from 'node:fs/promises';
import type { XmlExportPreview } from '@trifold/api';
import { SRD_ATTRIBUTION, writeCompendiumXml } from '@trifold/importers';
import type { CompendiumRecord, Source } from '@trifold/schema';
import type { SourceCatalog } from './catalog';

/**
 * Compendium XML export of one source (DESIGN.md §6.2, DATA-FORMATS.md §2.15): its records in the
 * format the other apps read, with what the DM should know before sharing the file. Records from
 * a source flagged `nonSrd`, or copied from one (`basedOn`), are user content and the panel warns
 * first (DESIGN.md §8); an SRD's text, the source's own or a copy's, takes the SRD's attribution
 * statement into the file, as its licence asks.
 */

export interface XmlExportPlan {
  source: Source;
  records: CompendiumRecord[];
  preview: XmlExportPreview;
  attribution: string | null;
}

/** The sources the Files tab lists and an export can be asked for. */
function exportable(source: Source): boolean {
  return source.kind === 'srd' || source.kind === 'xml' || source.kind === 'homebrew';
}

export async function planXmlExport(
  catalog: SourceCatalog,
  sourceId: string,
): Promise<XmlExportPlan> {
  const sources = await catalog.list();
  const source = sources.find((s) => s.id === sourceId);
  if (!source || !exportable(source)) throw new Error('This source cannot be exported');
  const records = await catalog.readAllRecords(sourceId);
  const byId = new Map(sources.map((s) => [s.id, s]));

  const userSources = new Set<string>();
  let userRecords = 0;
  const srd = new Set<string>();
  for (const record of records) {
    const from = record.basedOn ? byId.get(record.basedOn.sourceId) : source;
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
