// Build guard: refuses to package Trifold without the fetched content (CLAUDE.md ground rule 3,
// ADR 0006). `pnpm fetch:content` writes the SRD snapshot and the game-icons set into resources/;
// only the manifests are committed, so a clean clone can build a silently content-less installer.
// This runs as `prebuild` in apps/desktop and in the release workflow.
//
// `--against <git ref>` (the release workflow passes HEAD) also compares what was just fetched
// with the manifests committed at that ref: the fetch rewrites them, so on its own the hash
// check only compares a file with the manifest written seconds before it. A document or kind
// with fewer records than committed (an API answering a short or empty list that day), or icons
// from another commit or fewer of them, fails the build. Hashes and fetch times are not
// compared: a harmless upstream text fix would otherwise block every release.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const resources = join(root, 'resources');
const problems = [];

// SRD documents: every file named in srd-manifest.json must exist with the recorded hash.
const manifestPath = join(resources, 'srd-manifest.json');
if (!existsSync(manifestPath)) {
  problems.push('resources/srd-manifest.json is missing');
} else {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  for (const doc of manifest.documents ?? []) {
    const file = join(resources, doc.file);
    if (!existsSync(file)) {
      problems.push(`resources/${doc.file} (${doc.key}) is missing`);
      continue;
    }
    const sha256 = createHash('sha256').update(readFileSync(file)).digest('hex');
    if (doc.sha256 && sha256 !== doc.sha256) {
      problems.push(`resources/${doc.file} does not match the hash in srd-manifest.json`);
    }
  }
}

// Icons: the glyph bundle, its credits and licence, and the count the manifest recorded.
const iconsDir = join(resources, 'icons');
const iconManifestPath = join(iconsDir, 'manifest.json');
if (!existsSync(iconManifestPath)) {
  problems.push('resources/icons/manifest.json is missing');
} else {
  const iconManifest = JSON.parse(readFileSync(iconManifestPath, 'utf8'));
  const glyphsPath = join(iconsDir, 'glyphs.json');
  const count = existsSync(glyphsPath)
    ? Object.keys(JSON.parse(readFileSync(glyphsPath, 'utf8'))).length
    : 0;
  if (count === 0) problems.push('resources/icons/glyphs.json is missing or empty');
  else if (iconManifest.icons && count !== iconManifest.icons) {
    problems.push(
      `resources/icons/glyphs.json has ${count} icons; manifest.json recorded ${iconManifest.icons}`,
    );
  }
  // One file per icon made installs and updates take minutes; only the bundle ships.
  if (existsSync(join(iconsDir, 'svg'))) {
    problems.push(
      'resources/icons/svg/ is left from an older fetch; delete it or run fetch:content',
    );
  }
  for (const name of ['credits.json', 'license.txt']) {
    if (!existsSync(join(iconsDir, name))) problems.push(`resources/icons/${name} is missing`);
  }
}

// The sample campaign every Library is given once (ADR 0016), built from samples/ by
// scripts/build-sample.ts (part of fetch:content, and run again by prebuild).
if (!existsSync(join(resources, 'sample', 'greyford.trifold-campaign'))) {
  problems.push('resources/sample/greyford.trifold-campaign is missing (run `pnpm build:sample`)');
}

const againstAt = process.argv.indexOf('--against');
const against = againstAt === -1 ? null : process.argv[againstAt + 1];
if (againstAt !== -1 && !against) problems.push('--against needs a git ref, such as HEAD');
/** A committed manifest at `against`, or null (with a problem noted) when git cannot give it. */
function committed(path) {
  const shown = spawnSync('git', ['show', `${against}:${path}`], { cwd: root, encoding: 'utf8' });
  if (shown.status !== 0) {
    problems.push(`${path} could not be read at ${against}: ${shown.stderr.trim()}`);
    return null;
  }
  return JSON.parse(shown.stdout);
}
if (against) {
  const before = committed('resources/srd-manifest.json');
  const now = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : null;
  for (const doc of before?.documents ?? []) {
    const fetched = now?.documents?.find((d) => d.key === doc.key);
    if (!fetched) {
      problems.push(`${doc.key} was not fetched (committed at ${against})`);
      continue;
    }
    for (const [kind, count] of Object.entries(doc.counts ?? {})) {
      const got = fetched.counts?.[kind] ?? 0;
      if (got < count) {
        problems.push(
          `${doc.key} has ${got} ${kind} records; ${count} are committed at ${against}`,
        );
      } else if (got > count) {
        console.log(`check-content: ${doc.key} has ${got} ${kind} records, ${count} committed`);
      }
    }
  }
  const iconsBefore = committed('resources/icons/manifest.json');
  const iconsNow = existsSync(iconManifestPath)
    ? JSON.parse(readFileSync(iconManifestPath, 'utf8'))
    : null;
  if (iconsBefore && iconsNow) {
    if (iconsNow.commit !== iconsBefore.commit) {
      problems.push(
        `the icons came from ${iconsNow.commit}; ${iconsBefore.commit} is committed at ${against}`,
      );
    }
    if ((iconsNow.icons ?? 0) < (iconsBefore.icons ?? 0)) {
      problems.push(`${iconsNow.icons} icons were fetched; ${iconsBefore.icons} are committed`);
    }
  }
}

if (problems.length) {
  console.error('check-content: the build would ship without bundled content:');
  for (const p of problems) console.error(`  - ${p}`);
  console.error(
    against
      ? 'Run `pnpm fetch:content` again later if the API answered short; to take changed content on purpose, run it with -- --update and commit the manifests.'
      : 'Run `pnpm fetch:content` (needs network) and build again.',
  );
  process.exit(1);
}
console.log('check-content: SRD snapshot, icon set and sample campaign present');
