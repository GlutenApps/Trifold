import { describe, expect, it } from 'vitest';
import { CompendiumRecord, RECORD_SCHEMA_VERSION } from '@trifold/schema';
import { paragraphs, recordSheet } from './recordSheet';

const header = (kind: string, name: string) => ({
  schemaVersion: RECORD_SCHEMA_VERSION,
  id: `${kind}-${name}`,
  key: name.toLowerCase(),
  name,
  displayName: name,
  sourceId: 'srd-2024',
  edition: '2024',
  kind,
});

const feature = (name: string, text: string, extra: object = {}) => ({
  name,
  displayName: name,
  text,
  ...extra,
});

describe('recordSheet (ADR 0103: a record sent in a message)', () => {
  it('lays a creature out as the stat block does', () => {
    const goblin = CompendiumRecord.parse({
      ...header('monster', 'Goblin Warrior'),
      data: {
        size: 'S',
        type: 'fey',
        subtype: 'goblinoid',
        alignment: 'chaotic neutral',
        ac: { value: 15, note: 'leather armor, shield' },
        hp: { average: 10, formula: '3d6' },
        speeds: { walk: 30, raw: '30 ft.' },
        abilities: { str: 8, dex: 15, con: 10, int: 10, wis: 8, cha: 8 },
        saves: { dex: 4 },
        skills: { stealth: 6 },
        senses: 'darkvision 60 ft.',
        passivePerception: 9,
        languages: 'Common, Goblin',
        cr: '1/4',
        xp: 50,
        damageVulnerabilities: [],
        damageResistances: [],
        damageImmunities: [],
        conditionImmunities: ['charmed'],
        environment: [],
        isNpc: false,
        traits: [],
        actions: [feature('Scimitar', 'Melee Attack Roll: +4.\n\nHit: 5 (1d6 + 2).')],
        bonusActions: [feature('Nimble Escape', 'Disengage or Hide.')],
        reactions: [],
        legendary: { actions: [] },
        lair: [],
        extra: {},
      },
    });
    const sheet = recordSheet(goblin);
    expect(sheet.kind).toBe('Small Fey (goblinoid), chaotic neutral');
    expect(sheet.facts).toEqual([
      { label: 'AC', value: '15 (leather armor, shield)' },
      { label: 'Initiative', value: '+2' },
      { label: 'HP', value: '10 (3d6)' },
      { label: 'Speed', value: '30 ft.' },
    ]);
    expect(sheet.abilities?.[1]).toEqual({ name: 'Dex', score: 15, mod: '+2', save: '+4' });
    expect(sheet.abilities?.[0]).toEqual({ name: 'Str', score: 8, mod: '-1', save: '-1' });
    expect(sheet.details).toEqual([
      { label: 'Skills', value: 'Stealth +6' },
      { label: 'Immunities', value: 'charmed' },
      { label: 'Senses', value: 'darkvision 60 ft.; Passive Perception 9' },
      { label: 'Languages', value: 'Common, Goblin' },
      { label: 'CR', value: '1/4 (XP 50; PB +2)' },
    ]);
    expect(sheet.sections).toEqual([
      {
        heading: 'Actions',
        entries: [{ name: 'Scimitar', text: ['Melee Attack Roll: +4.', 'Hit: 5 (1d6 + 2).'] }],
      },
      {
        heading: 'Bonus actions',
        entries: [{ name: 'Nimble Escape', text: ['Disengage or Hide.'] }],
      },
    ]);
  });

  it('lays a spell, an item and a feat out as the record page does', () => {
    const spell = recordSheet(
      CompendiumRecord.parse({
        ...header('spell', 'Detect Magic'),
        data: {
          level: 1,
          school: 'D',
          ritual: true,
          time: 'Action',
          range: 'Self',
          components: 'V, S',
          duration: 'Concentration, up to 10 minutes',
          classes: ['Wizard', 'Cleric'],
          text: 'You sense magic.\n\nUsing a Higher-Level Spell Slot: nothing more.',
          extra: {},
        },
      }),
    );
    expect(spell.kind).toBe('Level 1 Divination (ritual)');
    expect(spell.facts.map((f) => f.label)).toEqual([
      'Casting time',
      'Range',
      'Components',
      'Duration',
      'Classes',
    ]);
    expect(spell.text).toHaveLength(2);
    const cantrip = recordSheet(
      CompendiumRecord.parse({
        ...header('spell', 'Light'),
        data: {
          level: 0,
          school: 'EV',
          ritual: false,
          time: '',
          range: '',
          components: '',
          duration: '',
          classes: [],
          text: '',
          extra: {},
        },
      }),
    );
    expect(cantrip.kind).toBe('Cantrip Evocation');
    expect(cantrip.facts).toEqual([]);

    const item = recordSheet(
      CompendiumRecord.parse({
        ...header('item', 'Longsword'),
        data: {
          typeCode: 'M',
          magic: false,
          stealthDisadvantage: false,
          dmg1: '1d8',
          dmg2: '1d10',
          dmgType: 'S',
          properties: ['V'],
          weight: 3,
          text: 'A blade.',
          extra: {},
        },
      }),
    );
    expect(item.kind).toBe('Melee weapon');
    expect(item.facts).toEqual([
      { label: 'Damage', value: '1d8 / 1d10 S' },
      { label: 'Properties', value: 'V' },
      { label: 'Weight', value: '3 lb.' },
    ]);
    const ring = recordSheet(
      CompendiumRecord.parse({
        ...header('item', 'Ring of Warmth'),
        data: {
          typeCode: 'RG',
          magic: true,
          rarity: 'uncommon',
          requiresAttunement: true,
          stealthDisadvantage: false,
          properties: [],
          text: '',
          extra: {},
        },
      }),
    );
    expect(ring.kind).toBe('Ring · uncommon · requires attunement · magic');

    const feat = recordSheet(
      CompendiumRecord.parse({
        ...header('feat', 'Alert'),
        data: { prerequisite: 'Level 4+', text: 'Always ready.', extra: {} },
      }),
    );
    expect(feat).toMatchObject({
      kind: 'Feat',
      facts: [{ label: 'Prerequisite', value: 'Level 4+' }],
      text: ['Always ready.'],
    });
  });

  it('keeps a rule’s markdown, and a class’s features by level', () => {
    const rule = recordSheet(
      CompendiumRecord.parse({
        ...header('rule', 'Cover'),
        data: { text: '**Half cover** gives +2.', section: 'Combat', extra: {} },
      }),
    );
    expect(rule).toMatchObject({ kind: 'Rule · Combat', markdown: '**Half cover** gives +2.' });
    const fighter = recordSheet(
      CompendiumRecord.parse({
        ...header('class', 'Fighter'),
        data: {
          hd: 10,
          levels: [
            {
              level: 1,
              scoreImprovement: false,
              features: [{ name: 'Second Wind', text: 'Heal.', optional: false }],
              counters: [],
            },
            { level: 2, scoreImprovement: false, features: [], counters: [] },
            {
              level: 4,
              scoreImprovement: true,
              features: [{ name: 'Ability Score Improvement', text: 'Grow.', optional: false }],
              counters: [],
            },
          ],
          extra: {},
        },
      }),
    );
    expect(fighter.facts).toEqual([{ label: 'Hit die', value: 'd10' }]);
    expect(fighter.sections.map((s) => s.heading)).toEqual([
      'Level 1',
      'Level 4 · ability score improvement',
    ]);
  });

  it('reads an imported class’s several entries for one level under one heading', () => {
    const entry = (level: number, name: string, asi = false) => ({
      level,
      scoreImprovement: asi,
      features: [{ name, text: `${name}.`, optional: false }],
      counters: [],
    });
    const warden = recordSheet(
      CompendiumRecord.parse({
        ...header('class', 'Warden'),
        data: {
          hd: 10,
          levels: [
            entry(3, 'Oath'),
            entry(1, 'Watch'),
            entry(3, 'Lantern'),
            entry(4, 'Ability Score Improvement', true),
            entry(3, 'Ward'),
          ],
          extra: {},
        },
      }),
    );
    expect(warden.sections.map((s) => s.heading)).toEqual([
      'Level 1',
      'Level 3',
      'Level 4 · ability score improvement',
    ]);
    expect(warden.sections[1]!.entries.map((e) => e.name)).toEqual(['Oath', 'Lantern', 'Ward']);
  });

  it('splits text into paragraphs at blank lines', () => {
    expect(paragraphs('One\r\nline two\n\n\nThree  ')).toEqual(['One\nline two', 'Three']);
    expect(paragraphs(undefined)).toEqual([]);
  });
});
