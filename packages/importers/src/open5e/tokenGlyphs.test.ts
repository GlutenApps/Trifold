import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CompendiumRecord, MonsterRecord } from '@trifold/schema';
import { IconTables } from '@trifold/schema';
import { creatureTypeText, glyphForCreature } from '@trifold/rules';

/**
 * The token glyph tables (resources/icons/mapping.json, DATA-FORMATS.md §6) against every monster
 * in the bundled SRD snapshots, when they have been fetched (`pnpm fetch:content`, which CI runs
 * before the tests). Each suite skips when its snapshot is missing.
 */
const resources = join(__dirname, '..', '..', '..', '..', 'resources');

function readMonsters(file: string): MonsterRecord[] {
  const path = join(resources, file);
  return existsSync(path)
    ? readFileSync(path, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as CompendiumRecord)
        .filter((r): r is MonsterRecord => r.kind === 'monster')
    : [];
}

const tables = IconTables.parse(
  JSON.parse(readFileSync(join(resources, 'icons', 'mapping.json'), 'utf8')),
);

/**
 * Types whose generic icon is the creature itself: a dragon's head, a giant. Any other monster
 * left on its type's icon (a beast's paw, a monstrosity's tentacle) needs a keyword.
 */
const GENERIC_IS_FINE = new Set(['dragon', 'giant']);

const glyphOf = (m: MonsterRecord) =>
  glyphForCreature({ name: m.name, type: creatureTypeText(m.data.type, m.data.subtype) }, tables);

for (const [file, label] of [
  ['srd-2024.jsonl', 'SRD 5.2.1'],
  ['srd-2014.jsonl', 'SRD 5.1'],
] as const) {
  const monsters = readMonsters(file);
  const byName = new Map(monsters.map((m) => [m.name, m]));

  describe.skipIf(monsters.length === 0)(`token glyphs for every ${label} monster`, () => {
    it('gives every monster a glyph, and the generic one only where it fits', () => {
      const unmatched = monsters.filter((m) => !glyphOf(m)).map((m) => m.name);
      expect(unmatched).toEqual([]);
      const generic = monsters
        .filter((m) => glyphOf(m)?.via === 'type' && !GENERIC_IS_FINE.has(m.data.type))
        .map((m) => `${m.name} (${m.data.type})`);
      expect(generic).toEqual([]);
    });

    it('picks the creature over its role, and the fitting icon for the odd ones out', () => {
      const icon = (name: string) => {
        const m = byName.get(name);
        expect(m, name).toBeDefined();
        return glyphOf(m!)?.icon;
      };
      expect(icon('Hunter Shark')).toBe('shark-jaws');
      expect(icon('Swarm of Bats')).toBe('bat');
      expect(icon('Swarm of Rats')).toBe('rat');
      expect(icon('Swarm of Insects')).toBe('insect-jaws');
      expect(icon('Warhorse Skeleton')).toBe('skeleton-inside');
      expect(icon("Will-o'-Wisp")).toBe('spark-spirit');
      expect(icon('Worg')).toBe('direwolf');
      expect(icon('Sea Hag')).toBe('witch-face');
      expect(icon('Tyrannosaurus Rex')).toBe('dinosaur-rex');
      expect(icon('Wight')).toBe('dread-skull');
      expect(icon('Wraith')).toBe('grim-reaper');
      expect(icon('Gelatinous Cube')).toBe('transparent-slime');
      expect(icon('Polar Bear')).toBe('polar-bear');
      expect(icon('Panther')).toBe('feline');
      expect(icon('Pit Fiend')).toBe('diablo-skull');
    });

    it.skipIf(!byName.has('Goblin Warrior'))('reads goblin, gnoll and kobold warriors', () => {
      for (const [name, icon] of [
        ['Goblin Warrior', 'goblin-head'],
        ['Hobgoblin Warrior', 'orc-head'],
        ['Gnoll Warrior', 'hyena-head'],
        ['Kobold Warrior', 'lizardman'],
        ['Merfolk Skirmisher', 'mermaid'],
        ['Tough', 'brute'],
      ]) {
        expect(glyphOf(byName.get(name!)!)?.icon, name).toBe(icon);
      }
    });
  });
}
