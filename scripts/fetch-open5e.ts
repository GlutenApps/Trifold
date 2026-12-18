// Build-time only (DESIGN.md §6.1, DATA-FORMATS.md §4). Pulls the two SRD documents from the
// Open5e v2 API, normalizes them into Trifold records and writes:
//   resources/srd-2024.jsonl, resources/srd-2014.jsonl   (git-ignored, packaged with the app)
//   resources/srd-manifest.json                          (committed: keys, counts, licenses)
// Never runs inside the app. Usage: pnpm fetch:open5e [--api https://api.open5e.com/v2]
import { createHash } from 'node:crypto';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  describesDocument,
  IMPORTER_VERSION,
  normalizeOpen5e,
  normalizeRulesets,
  rulesetDocument,
  O5E_KINDS,
  O5E_SHARED_KINDS,
  SRD_ATTRIBUTION,
  type O5eBase,
  type O5eCondition,
  type O5eKind,
  type O5eRuleset,
  type SrdManifest,
  type SrdManifestDocument,
} from '@trifold/importers';
import { CompendiumRecord, type Edition } from '@trifold/schema';

const API = process.argv.includes('--api')
  ? (process.argv[process.argv.indexOf('--api') + 1] ?? 'https://api.open5e.com/v2')
  : 'https://api.open5e.com/v2';
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'resources');
const DOCUMENTS: Array<{ key: string; edition: Edition & ('2024' | '2014') }> = [
  { key: 'srd-2024', edition: '2024' },
  { key: 'srd-2014', edition: '2014' },
];

interface Page<T> {
  count: number;
  next: string | null;
  results: T[];
}

const ATTEMPTS = 6;

/**
 * GETs JSON, retrying server errors, rate limits, a 200 whose body is not JSON (the API's front
 * end sometimes answers with an HTML page while it is busy) and a connection that drops or
 * resets before the body is in, with a growing pause.
 */
async function getJson<T>(url: string): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    let problem = '';
    let res: Response | null = null;
    let body = '';
    try {
      res = await fetch(url, { headers: { accept: 'application/json' } });
      if (res.ok) body = await res.text();
    } catch (err) {
      // Dropped or reset before the body was in (ECONNRESET, "terminated").
      res = null;
      const cause = (err as { cause?: { code?: string } }).cause?.code;
      problem = `the connection failed (${cause ?? (err as Error).message})`;
    }
    if (!res) {
      problem ||= 'the connection failed';
    } else if (res.ok) {
      try {
        return JSON.parse(body) as T;
      } catch {
        problem = `a page that is not JSON (${body.trim().slice(0, 40)}…)`;
      }
    } else if (res.status >= 500 || res.status === 429) {
      problem = `${res.status} ${res.statusText}`;
    } else {
      throw new Error(`${res.status} ${res.statusText} for ${url}`);
    }
    if (attempt >= ATTEMPTS) throw new Error(`${problem} for ${url} after ${attempt} attempts`);
    console.log(`  retrying ${url}: ${problem}`);
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
}

async function* paginate<T>(path: string): AsyncGenerator<T> {
  let url: string | null = `${API}/${path}`;
  while (url) {
    const page: Page<T> = await getJson<Page<T>>(url);
    for (const r of page.results) yield r;
    url = page.next ? page.next.replace(/^http:\/\//, 'https://') : null;
  }
}

interface ApiDocument {
  key: string;
  name: string;
  display_name?: string;
  publisher?: { name?: string; key?: string };
  permalink?: string;
  licenses?: Array<{ key: string; name: string }>;
}

interface ApiLicense {
  key: string;
  name: string;
  desc?: string;
}

/**
 * The SRDs give their own attribution statement, which is used word for word. A document that
 * is not one of them gets a sentence from its metadata; one offered under several licences is
 * under any one of them, not all.
 */
function attributionFor(doc: ApiDocument): string {
  const exact = SRD_ATTRIBUTION[doc.key];
  if (exact) return exact;
  const publisher = doc.publisher?.name ?? 'the publisher';
  const licenses = (doc.licenses ?? []).map((l) => l.name).join(' or ');
  const link = doc.permalink ? `, available at ${doc.permalink}` : '';
  return `This work includes material taken from the ${doc.name} by ${publisher}${link}. It is licensed under the ${licenses}.`;
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  console.log(`fetching from ${API}`);

  const licenses: SrdManifest['licenses'] = {};
  for await (const l of paginate<ApiLicense>('licenses/?limit=50')) {
    licenses[l.key] = { name: l.name, text: (l.desc ?? '').trim() };
  }

  // Shared kinds (conditions) are one record per entry with a description per document, so
  // they are read once and handed to every document that has text for them.
  const shared = new Map<O5eKind, O5eCondition[]>();
  for (const kind of O5E_SHARED_KINDS) {
    const all: O5eCondition[] = [];
    for await (const raw of paginate<O5eCondition>(`${kind}/?limit=200`)) all.push(raw);
    shared.set(kind, all);
  }

  // The rules chapters (ADR 0041): sections with their rules nested, filed per document.
  const rulesets: O5eRuleset[] = [];
  for await (const raw of paginate<O5eRuleset>('rulesets/?limit=100')) rulesets.push(raw);

  const documents: SrdManifestDocument[] = [];
  for (const { key, edition } of DOCUMENTS) {
    // The list filtered by key: the document's own page (`documents/<key>/`) answers with an HTML
    // page since 2026-12, every time, not only while busy.
    const found = await getJson<Page<ApiDocument>>(`${API}/documents/?key=${key}`);
    const doc = found.results.find((d) => d.key === key);
    if (!doc) throw new Error(`document ${key} is not in ${API}/documents/`);
    const warnings: string[] = [];
    const ctx = {
      sourceId: key,
      edition,
      sourceBook: doc.name,
      warn: (m: string) => warnings.push(m),
    };
    const lines: string[] = [];
    const counts: Record<string, number> = {};
    let foreign = 0;
    for (const kind of O5E_KINDS as O5eKind[]) {
      let n = 0;
      for await (const raw of paginate<O5eBase>(`${kind}/?document__key=${key}&limit=200`)) {
        // Some endpoints ignore the document filter; keep only records that belong to this document.
        if (raw.document?.key && raw.document.key !== key) {
          foreign += 1;
          continue;
        }
        const record = normalizeOpen5e(kind, raw, ctx);
        const parsed = CompendiumRecord.safeParse(record);
        if (!parsed.success) {
          warnings.push(
            `${kind} ${raw.key}: invalid (${parsed.error.issues[0]?.path.join('.')}: ${parsed.error.issues[0]?.message})`,
          );
          continue;
        }
        lines.push(JSON.stringify(parsed.data));
        counts[parsed.data.kind] = (counts[parsed.data.kind] ?? 0) + 1;
        n += 1;
      }
      console.log(`  ${key} ${kind}: ${n}`);
    }
    for (const [kind, all] of shared) {
      let n = 0;
      for (const raw of all) {
        if (!describesDocument(raw, key)) continue;
        const parsed = CompendiumRecord.safeParse(normalizeOpen5e(kind, raw, ctx));
        if (!parsed.success) {
          warnings.push(
            `${kind} ${raw.key}: invalid (${parsed.error.issues[0]?.path.join('.')}: ${parsed.error.issues[0]?.message})`,
          );
          continue;
        }
        lines.push(JSON.stringify(parsed.data));
        counts[parsed.data.kind] = (counts[parsed.data.kind] ?? 0) + 1;
        n += 1;
      }
      console.log(`  ${key} ${kind}: ${n}`);
    }
    {
      let n = 0;
      const own = rulesets.filter((r) => rulesetDocument(r) === key);
      for (const record of normalizeRulesets(own, ctx)) {
        const parsed = CompendiumRecord.safeParse(record);
        if (!parsed.success) {
          warnings.push(
            `rule ${record.id}: invalid (${parsed.error.issues[0]?.path.join('.')}: ${parsed.error.issues[0]?.message})`,
          );
          continue;
        }
        lines.push(JSON.stringify(parsed.data));
        counts[parsed.data.kind] = (counts[parsed.data.kind] ?? 0) + 1;
        n += 1;
      }
      console.log(`  ${key} rules: ${n}`);
    }
    const file = `${key}.jsonl`;
    const content = `${lines.join('\n')}\n`;
    // Kept aside until every document is fetched (audit light#15): a pass that fails part-way
    // leaves the snapshot and its manifest as they were.
    writeFileSync(join(OUT, `${file}.tmp`), content, 'utf8');
    documents.push({
      key,
      name: doc.name,
      displayName: doc.display_name ?? doc.name,
      edition,
      publisher: doc.publisher?.name ?? '',
      permalink: doc.permalink ?? '',
      licenses: (doc.licenses ?? []).map((l) => ({ key: l.key, name: l.name })),
      attribution: attributionFor(doc),
      file,
      sha256: createHash('sha256').update(content).digest('hex'),
      counts,
      warnings,
    });
    if (foreign) console.log(`  ${key}: skipped ${foreign} records that belong to other documents`);
    if (warnings.length) console.log(`  ${key}: ${warnings.length} warnings`);
  }

  const manifest: SrdManifest = {
    schemaVersion: 1,
    fetchedAt: new Date().toISOString(),
    apiBase: API,
    importerVersion: IMPORTER_VERSION,
    documents,
    licenses: Object.fromEntries(
      Object.entries(licenses).filter(([k]) =>
        documents.some((d) => d.licenses.some((l) => l.key === k)),
      ),
    ),
  };
  // Records our schema refuses are dropped one by one, but many of them means the schema or the
  // API changed shape (audit light#16): nothing is kept, rather than a hollow compendium.
  for (const d of documents) {
    const kept = Object.values(d.counts).reduce((a, b) => a + b, 0);
    if (d.warnings.length > Math.max(20, kept * 0.02)) {
      console.error(
        `fetch-open5e: ${d.key}: ${d.warnings.length} records did not read (of ${kept + d.warnings.length}); the snapshot is left as it was`,
      );
      process.exit(1);
    }
  }
  for (const d of documents) renameSync(join(OUT, `${d.file}.tmp`), join(OUT, d.file));
  writeFileSync(join(OUT, 'srd-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(
    `wrote ${documents.map((d) => `${d.file} (${Object.values(d.counts).reduce((a, b) => a + b, 0)})`).join(', ')} and srd-manifest.json`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
