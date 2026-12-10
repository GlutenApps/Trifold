import { describe, expect, it } from 'vitest';
import {
  SRD_2024_MULTICLASS,
  multiclassGain,
  multiclassGainText,
  multiclassGainsFromRule,
  withMulticlassGain,
} from './multiclassProficiencies';

// The SRD 5.1's rule, as the snapshot holds it (rows trimmed to those tested).
const RULE = `When you gain your first level in a class other than your initial class, you gain only some of new class's starting proficiencies, as shown in the Multiclassing Proficiencies table.

**Multiclassing Proficiencies (table)**

| Class     | Proficiencies Gained |
|-----------|----------------------|
| Bard      | Light armor, one skill of your choice, one musical instrument of your choice |
| Druid     | Light armor, medium armor, shields (druids will not wear armor or use shields made of metal) |
| Monk      | Simple weapons, shortswords |
| Rogue     | Light armor, one skill from the class's skill list, thieves’ tools |
| Sorcerer  | - |`;

describe('multiclass proficiencies', () => {
  it('reads the SRD 5.1 table: armour, weapons, tools, a skill and a tool to pick', () => {
    const table = multiclassGainsFromRule(RULE);
    expect([...table.keys()]).toEqual(['bard', 'druid', 'monk', 'rogue', 'sorcerer']);
    expect(table.get('bard')).toEqual({
      armor: ['Light armor'],
      weapons: [],
      tools: [],
      toolChoice: 'Musical instrument',
      skill: 'any',
    });
    expect(table.get('druid')!.armor).toEqual(['Light armor', 'Medium armor', 'Shields']);
    expect(table.get('monk')!.weapons).toEqual(['Simple weapons', 'Shortswords']);
    expect(table.get('rogue')).toMatchObject({ tools: ["Thieves' tools"], skill: 'class' });
    expect(table.get('sorcerer')).toEqual({
      armor: [],
      weapons: [],
      tools: [],
      toolChoice: null,
      skill: null,
    });
  });

  it('reads no other rule, even one with a two-column table', () => {
    expect(multiclassGainsFromRule('| Level | Bonus |\n|---|---|\n| 1 | +2 |').size).toBe(0);
  });

  it('gives the 2024 classes from the SRD 5.2.1, and a book’s own class nothing', () => {
    expect(Object.keys(SRD_2024_MULTICLASS)).toHaveLength(12);
    expect(multiclassGain({ key: 'fighter', name: 'Fighter' }, '2024')).toMatchObject({
      armor: ['Light armor', 'Medium armor', 'Shields'],
      weapons: ['Martial weapons'],
    });
    expect(multiclassGain({ key: 'monk', name: 'Monk' }, '2024')).toMatchObject({
      armor: [],
      weapons: [],
      skill: null,
    });
    expect(multiclassGain({ key: 'lamplighter', name: 'Lamplighter' }, '2024')).toBeNull();
    // 2014 reads the table; without it, nothing is known.
    expect(multiclassGain({ key: 'monk', name: 'Monk' }, '2014')).toBeNull();
    const table = multiclassGainsFromRule(RULE);
    expect(multiclassGain({ key: 'monk', name: 'Monk' }, '2014', table)!.weapons).toEqual([
      'Simple weapons',
      'Shortswords',
    ]);
  });

  it('adds what the sheet lacks, the skill and the tool picked, and keeps an Expertise', () => {
    const sheet = {
      otherProficiencies:
        'Armor: Light, Medium, and Heavy armor and Shields\nWeapons: Simple weapons',
      skills: { stealth: 'expertise' as const },
    };
    const rogue = multiclassGain({ key: 'rogue', name: 'Rogue' }, '2024')!;
    const out = withMulticlassGain(sheet, rogue, { skill: 'acrobatics' });
    expect(out.skills).toEqual({ stealth: 'expertise', acrobatics: 'proficient' });
    expect(out.otherProficiencies).toBe(
      "Armor: Light, Medium, and Heavy armor and Shields. Weapons: Simple weapons. Tools: Thieves' Tools.",
    );
    // A skill already held stays as it is.
    expect(withMulticlassGain(sheet, rogue, { skill: 'stealth' }).skills.stealth).toBe('expertise');
  });

  it('leaves the text as written when nothing is new, and reads "All armor"', () => {
    const sheet = { otherProficiencies: 'Armor: All armor, shields', skills: {} };
    const cleric = multiclassGain({ key: 'cleric', name: 'Cleric' }, '2024')!;
    expect(withMulticlassGain(sheet, cleric).otherProficiencies).toBe('Armor: All armor, shields');
    const fighter = multiclassGain({ key: 'fighter', name: 'Fighter' }, '2024')!;
    expect(withMulticlassGain(sheet, fighter).otherProficiencies).toBe(
      'Armor: All armor, shields. Weapons: Martial weapons.',
    );
  });

  it('names the instrument only once the player gives one', () => {
    const bard = multiclassGain({ key: 'bard', name: 'Bard' }, '2024')!;
    const sheet = { otherProficiencies: '', skills: {} };
    expect(withMulticlassGain(sheet, bard).otherProficiencies).toBe('Armor: Light armor.');
    expect(withMulticlassGain(sheet, bard, { tool: 'Lute' }).otherProficiencies).toBe(
      'Armor: Light armor. Tools: Lute.',
    );
  });

  it('says the gain in words', () => {
    const bard = multiclassGain({ key: 'bard', name: 'Bard' }, '2024')!;
    expect(multiclassGainText(bard, 'Bard')).toBe(
      'Light armor, one musical instrument of your choice, one skill of your choice',
    );
    const rogue = multiclassGain({ key: 'rogue', name: 'Rogue' }, '2024')!;
    expect(multiclassGainText(rogue, 'Rogue')).toBe(
      "Light armor, Thieves' Tools, one skill from the Rogue's list",
    );
  });
});
