import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CompendiumRecord, MonsterRecord } from '@trifold/schema';
import { vi } from 'vitest';
import type { Logger } from '../log';

/** What main-process tests share. Only `*.test.ts` files import this. */

/** A logger whose every method is a mock. */
export function testLogger(): Logger {
  return { log: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

/** The path of the SRD-only sample compendium, fixtures/compendium-sample.xml. */
export const SAMPLE_XML = join(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  '..',
  'fixtures',
  'compendium-sample.xml',
);

/** The text of the sample compendium. */
export function sampleXml(): string {
  return readFileSync(SAMPLE_XML, 'utf8');
}

/** The 2024 Goblin Warrior among the sample compendium's parsed records. */
export function goblinWarrior(records: CompendiumRecord[]): MonsterRecord {
  return records.find(
    (r): r is MonsterRecord => r.kind === 'monster' && r.name === 'Goblin Warrior [5.5e]',
  )!;
}
