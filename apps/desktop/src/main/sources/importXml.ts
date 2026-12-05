import { markLibraryChoices } from '../index/sync';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, open, rename, stat, unlink } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { ulid } from 'ulid';
import type { ImportProgress, ImportReport } from '@trifold/api';
import { createCompendiumImporter, detectXmlKind, IMPORTER_VERSION } from '@trifold/importers';
import { nowIso, type CompendiumRecord, type Source } from '@trifold/schema';
import type { IndexDb } from '../index/IndexDb';
import type { LibraryStore } from '../library/LibraryStore';
import type { Logger } from '../log';
import { bookOfRecord, countsOf } from './deleteBooks';
import type { SourceRepository } from './repository';

/**
 * Importing a Lion's Den compendium XML into the Library (DESIGN.md §6.1, DATA-FORMATS.md §2):
 * the file is hashed, copied to `sources/<id>/original.xml`, stream-parsed by
 * `@trifold/importers`, written as `records.jsonl` plus `source.json` (DATA-FORMATS.md §5.1 and
 * §5.2) and indexed. `importXmlSource` below has the details, including how record ids survive
 * a re-import so campaign references keep working.
 */
export interface ImportContext {
  store: LibraryStore;
  sources: SourceRepository;
  /** Null when the index is unavailable; the files are still written. */
  index: IndexDb | null;
  logger: Logger;
  onProgress?: (progress: ImportProgress) => void;
}

class ImportError extends Error {
  override name = 'ImportError';
}

async function hashFile(path: string, onBytes: (bytes: number) => void): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk as Buffer);
    onBytes((chunk as Buffer).length);
  }
  return `sha256:${hash.digest('hex')}`;
}

async function readHead(path: string, bytes: number): Promise<string> {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead).toString('utf8');
  } finally {
    await handle.close();
  }
}

function matchKey(record: CompendiumRecord): string {
  return `${record.kind}:${record.key}:${record.edition}`;
}

function recordSignature(record: CompendiumRecord): string {
  const { id: _id, ...rest } = record;
  return JSON.stringify(rest);
}

/** True when a source's records were produced by an older importer. */
export function isStale(source: Source): boolean {
  return source.importerVersion < IMPORTER_VERSION;
}

/**
 * Re-parses an existing source from its stored original.xml. With `edition2024Books`, the
 * source's books marked as 2024 rules change first (ADR 0028): the file is re-parsed even though
 * it is unchanged, and record ids are kept by position in the file, since a record's edition (part
 * of the usual match) is what changes.
 */
export async function reimportSource(
  ctx: ImportContext,
  sourceId: string,
  edition2024Books?: readonly string[],
): Promise<ImportReport> {
  const existing = await ctx.sources.get(sourceId);
  if (!existing) throw new ImportError(`Source ${sourceId} not found`);
  const original = join(ctx.sources.dirFor(sourceId), existing.filePath ?? 'original.xml');
  return importXmlSource(ctx, original, existing, edition2024Books);
}

/**
 * Imports a Lion's Den compendium XML file into `sources/<id>/` (DESIGN.md §6.1):
 * hash → skip if unchanged and parsed by the current importer; copy the original; stream-parse;
 * write records.jsonl and source.json; index. Re-importing a changed file keeps record ids stable
 * by key and reports a diff.
 */
export async function importXmlSource(
  ctx: ImportContext,
  filePath: string,
  target?: Source,
  retag?: readonly string[],
): Promise<ImportReport> {
  const started = performance.now();
  const info = await stat(filePath);
  const totalBytes = info.size;
  let bytesRead = 0;
  let recordCount = 0;
  const progress = (phase: ImportProgress['phase']) =>
    ctx.onProgress?.({ phase, records: recordCount, bytesRead, totalBytes });

  const kind = detectXmlKind(await readHead(filePath, 8192));
  if (kind === 'campaign') {
    throw new ImportError(
      'This is a Game Master campaign file. Import it from Library › Campaigns (Create campaign, then Game Master XML); Compendium › Sources is for compendium files.',
    );
  }
  if (kind !== 'compendium') {
    throw new ImportError("This file is not a Lion's Den compendium XML (no <compendium> root).");
  }

  progress('hashing');
  const fileHash = await hashFile(filePath, (n) => {
    bytesRead += n;
  });

  const name = target?.name ?? basename(filePath, extname(filePath));
  const existing =
    target ?? (await ctx.sources.list()).find((s) => s.kind === 'xml' && s.name === name);
  // Books the DM deleted (ADR 0065) stay out on Re-parse; importing the file again brings them back.
  const deletedBooks = target ? (existing?.deletedBooks ?? []) : [];
  const restoring = !target && (existing?.deletedBooks?.length ?? 0) > 0;
  if (existing && !retag && !restoring && existing.fileHash === fileHash && !isStale(existing)) {
    ctx.logger.info(`source "${name}" unchanged (hash match); nothing to do`);
    progress('done');
    return {
      sourceId: existing.id,
      name,
      status: 'unchanged',
      counts: existing.recordCounts,
      warnings: existing.warnings,
      durationMs: Math.round(performance.now() - started),
    };
  }

  const sourceId = existing?.id ?? ulid();
  const dir = ctx.sources.dirFor(sourceId);
  await mkdir(dir, { recursive: true });

  // Keep ids stable across re-imports so campaign references survive (DESIGN.md §5.4).
  // Records are matched by kind, key and edition, then by occurrence order for duplicates.
  // A retag re-reads the same file, so the n-th record of a kind and key is the same entry.
  const keyOf = retag ? (r: CompendiumRecord) => `${r.kind}:${r.key}` : matchKey;
  const previous = new Map<string, Array<{ id: string; signature: string }>>();
  if (existing) {
    for await (const r of ctx.sources.readRecords(sourceId)) {
      const list = previous.get(keyOf(r)) ?? [];
      list.push({ id: r.id, signature: recordSignature(r) });
      previous.set(keyOf(r), list);
    }
  }

  const originalPath = join(dir, 'original.xml');
  if (resolve(filePath) !== resolve(originalPath)) {
    progress('copying');
    const tmpCopy = join(dir, `original.xml.${process.pid}.tmp`);
    try {
      await copyFile(filePath, tmpCopy);
      await rename(tmpCopy, originalPath);
    } catch (err) {
      await unlink(tmpCopy).catch(() => undefined);
      throw err;
    }
  }

  progress('parsing');
  bytesRead = 0;
  const settings = ctx.store.getSettings();
  const edition2024Books = retag
    ? [...retag]
    : (existing?.edition2024Books ?? settings.edition2024Books);
  const records: CompendiumRecord[] = [];
  const occurrences = new Map<string, number>();
  const deleted = new Set(deletedBooks);
  let skipped = 0;
  const importer = createCompendiumImporter(
    {
      sourceId,
      defaultEdition: existing?.defaultEdition ?? '2014',
      edition2024Books,
    },
    (record) => {
      // Left out before ids are matched, as the records.jsonl it is matched against left it out.
      if (deleted.size > 0 && deleted.has(bookOfRecord(record, sourceId))) {
        skipped += 1;
        return;
      }
      const keyed = keyOf(record);
      const n = occurrences.get(keyed) ?? 0;
      occurrences.set(keyed, n + 1);
      const old = previous.get(keyed)?.[n];
      if (old) record.id = old.id;
      records.push(record);
      recordCount += 1;
      if (recordCount % 500 === 0) progress('parsing');
    },
  );
  const reader = createReadStream(filePath, { encoding: 'utf8', highWaterMark: 1 << 20 });
  for await (const chunk of reader) {
    bytesRead += Buffer.byteLength(chunk as string, 'utf8');
    importer.write(chunk as string);
  }
  const stats = importer.end();

  let diff: ImportReport['diff'];
  if (existing) {
    let added = 0;
    let changed = 0;
    const counted = new Map<string, number>();
    for (const r of records) {
      const keyed = keyOf(r);
      const n = counted.get(keyed) ?? 0;
      counted.set(keyed, n + 1);
      const old = previous.get(keyed)?.[n];
      if (!old) added += 1;
      else if (old.signature !== recordSignature(r)) changed += 1;
    }
    let removed = 0;
    for (const [keyed, list] of previous) {
      removed += Math.max(0, list.length - (counted.get(keyed) ?? 0));
    }
    diff = { added, changed, removed };
  }

  progress('writing');
  const counts = skipped > 0 ? countsOf(records) : stats.counts;
  const source: Source = {
    schemaVersion: 1,
    id: sourceId,
    name,
    kind: 'xml',
    filePath: 'original.xml',
    fileHash,
    enabled: existing?.enabled ?? true,
    // The campaigns it shows in (ADR 0036) survive a re-import.
    ...(existing?.campaignIds !== undefined ? { campaignIds: existing.campaignIds } : {}),
    defaultEdition: existing?.defaultEdition ?? '2014',
    edition2024Books,
    ...(deletedBooks.length > 0 ? { deletedBooks: [...deletedBooks] } : {}),
    license: existing?.license ?? { nonSrd: true, attribution: null },
    importedAt: nowIso(),
    importerVersion: IMPORTER_VERSION,
    recordCounts: counts,
    warnings: stats.warnings,
  };
  await ctx.sources.writeRecords(sourceId, records);
  await ctx.sources.write(source);

  progress('indexing');
  if (ctx.index) {
    ctx.index.replaceSource(source, records);
    markLibraryChoices(ctx.index, ctx.store);
  } else {
    ctx.logger.warn('index unavailable; source written to disk only');
  }

  const durationMs = Math.round(performance.now() - started);
  ctx.logger.info(
    `source "${name}" ${existing ? 'updated' : 'imported'}: ${records.length} records, ${stats.warnings.length} warnings, ${durationMs} ms`,
  );
  progress('done');
  return {
    sourceId,
    name,
    status: existing ? 'updated' : 'imported',
    counts,
    warnings: stats.warnings,
    durationMs,
    ...(diff ? { diff } : {}),
  };
}
