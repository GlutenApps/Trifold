import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SRD_ATTRIBUTION } from './attribution';
import type { SrdManifest } from './index';

const manifest = JSON.parse(
  readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '../../../../resources/srd-manifest.json'),
    'utf8',
  ),
) as SrdManifest;

describe('SRD attribution', () => {
  it('ships each SRD with its own statement, word for word', () => {
    const shipped = Object.fromEntries(manifest.documents.map((d) => [d.key, d.attribution]));
    expect(shipped).toEqual({ ...SRD_ATTRIBUTION });
  });

  it('names the document, its publisher as the document does, and the licence with its address', () => {
    for (const [key, document] of [
      ['srd-2024', 'System Reference Document 5.2.1 (“SRD 5.2.1”)'],
      ['srd-2014', 'System Reference Document 5.1 (“SRD 5.1”)'],
    ] as const) {
      const statement = SRD_ATTRIBUTION[key]!;
      expect(statement).toContain(document);
      expect(statement).toContain('by Wizards of the Coast LLC');
      expect(statement).toContain('Creative Commons Attribution 4.0 International License');
      expect(statement).toContain('https://creativecommons.org/licenses/by/4.0/legalcode');
    }
  });
});
