import { describe, expect, it } from 'vitest';
import { Character, CHARACTER_SCHEMA_VERSION, Sheet, TableNumbers } from '@trifold/schema';
import {
  armourWorn,
  attackBonus,
  attunedCount,
  blankSheet,
  characterLevel,
  classLine,
  deriveSheet,
  featureHitPoints,
  hpLogFromSheet,
  parseClassLine,
  proficiencyForLevel,
  scoreModifier,
  sheetFromNumbers,
  tableNumbers,
  characterLine,
  withWorkedOutMaxHp,
  workedOutHitPoints,
} from './derive';

/** A 5th-level fighter, written as a player would fill the sheet in. */
const fighter = Sheet.parse({
  classes: [
    { name: 'Fighter', subclass: 'Champion', level: 3 },
    { name: 'Rogue', level: 2 },
  ],
  abilities: { str: 16, dex: 14, con: 15, int: 8, wis: 12, cha: 10 },
  saves: ['str', 'con'],
  skills: { athletics: 'proficient', perception: 'proficient', stealth: 'expertise' },
  maxHp: 44,
  armor: { kind: 'medium', base: 14, shield: true },
  attacks: [{ id: 'a1', name: 'Longsword', ability: 'str', damage: '1d8 slashing' }],
});

describe('character numbers (ADR 0068)', () => {
  it('works out modifiers, level and proficiency', () => {
    expect([1, 8, 9, 10, 11, 20, 30].map(scoreModifier)).toEqual([-5, -1, -1, 0, 0, 5, 10]);
    expect(characterLevel(fighter)).toBe(5);
    expect(characterLevel({ classes: [] })).toBe(1);
    expect([1, 4, 5, 9, 13, 17, 20].map(proficiencyForLevel)).toEqual([2, 2, 3, 4, 5, 6, 6]);
    expect(classLine(fighter)).toBe('Fighter (Champion) 3 / Rogue 2');
  });

  it('works out saves, skills, passives, AC and initiative', () => {
    const n = deriveSheet(fighter);
    expect(n.proficiencyBonus.value).toBe(3);
    expect(n.saves.str.value).toBe(6);
    expect(n.saves.dex.value).toBe(2);
    expect(n.skills.athletics.value).toBe(6);
    // Expertise doubles proficiency.
    expect(n.skills.stealth.value).toBe(8);
    expect(n.passivePerception.value).toBe(14);
    expect(n.passiveInsight.value).toBe(11);
    // Medium armour adds at most +2 Dex; a shield adds 2.
    expect(n.ac.value).toBe(18);
    expect(n.initiative.value).toBe(2);
    expect(n.spellSaveDc).toBeNull();
    expect(attackBonus(fighter.attacks[0]!, n)).toBe(6);
  });

  it('covers each kind of armour', () => {
    const ac = (armor: Partial<Sheet['armor']>) =>
      deriveSheet(Sheet.parse({ ...fighter, armor: { ...fighter.armor, shield: false, ...armor } }))
        .ac.value;
    expect(ac({ kind: 'none' })).toBe(12);
    expect(ac({ kind: 'light', base: 11 })).toBe(13);
    expect(ac({ kind: 'heavy', base: 18, bonus: 1 })).toBe(19);
  });

  it('works out spellcasting from its ability', () => {
    const n = deriveSheet(Sheet.parse({ ...fighter, spellcastingAbility: 'wis' }));
    expect(n.spellSaveDc?.value).toBe(12);
    expect(n.spellAttack?.value).toBe(4);
  });

  it('shows an override and keeps what the sheet works out', () => {
    const n = deriveSheet(Sheet.parse({ ...fighter, overrides: { ac: 20, 'skill.stealth': 9 } }));
    expect(n.ac).toEqual({ value: 20, base: 18, overridden: true });
    expect(n.skills.stealth).toEqual({ value: 9, base: 8, overridden: true });
    // A proficiency override flows into what uses it.
    expect(
      deriveSheet(Sheet.parse({ ...fighter, overrides: { proficiencyBonus: 4 } })).saves.str.value,
    ).toBe(7);
  });
});

describe('table numbers', () => {
  const now = '2026-11-23T00:00:00.000Z';
  const base = {
    schemaVersion: CHARACTER_SCHEMA_VERSION,
    id: 'c1',
    name: 'Aria',
    createdAt: now,
    updatedAt: now,
  };

  it('are an External character’s numbers as entered', () => {
    const c = Character.parse({
      ...base,
      kind: 'external',
      numbers: { classText: 'Bard 4', level: 4, ac: 15 },
    });
    expect(tableNumbers(c)).toMatchObject({ classText: 'Bard 4', level: 4, ac: 15, maxHp: 10 });
  });

  it('are written in one line, with the level when no class is named', () => {
    const c = Character.parse({
      ...base,
      kind: 'external',
      numbers: { classText: 'Bard 4', level: 4, ac: 15 },
    });
    expect(characterLine(c)).toBe('Bard 4 · AC 15 · 10 HP');
    expect(characterLine({ ...c, numbers: { ...c.numbers, classText: '' } })).toBe(
      'Level 4 · AC 15 · 10 HP',
    );
  });

  it('are worked out from a Trifold sheet', () => {
    const c = Character.parse({ ...base, kind: 'trifold', sheet: fighter });
    const t = tableNumbers(c);
    expect(t).toMatchObject({
      classText: 'Fighter (Champion) 3 / Rogue 2',
      level: 5,
      maxHp: 44,
      ac: 18,
    });
    expect(t.passives).toEqual({ perception: 14, insight: 11, investigation: 9 });
    expect(t.saves).toEqual({ str: 6, dex: 2, con: 5, int: -1, wis: 1, cha: 0 });
    expect(t.spellSaveDc).toBeUndefined();
    expect(TableNumbers.parse(t)).toEqual(t);
  });

  it('keep an External character’s numbers when it becomes a Trifold one', () => {
    const numbers = TableNumbers.parse({
      classText: 'Wizard 6',
      level: 6,
      maxHp: 32,
      ac: 13,
      initiativeBonus: 3,
      passives: { perception: 13, insight: 12, investigation: 16 },
      saves: { int: 7, wis: 5 },
      spellSaveDc: 15,
    });
    const c = Character.parse({ ...base, kind: 'trifold', sheet: sheetFromNumbers(numbers) });
    const t = tableNumbers(c);
    expect(t).toMatchObject({
      classText: 'Wizard 6',
      level: 6,
      maxHp: 32,
      ac: 13,
      initiativeBonus: 3,
      spellSaveDc: 15,
    });
    expect(t.passives).toEqual(numbers.passives);
    expect(t.saves).toMatchObject({ int: 7, wis: 5 });
  });

  it('read a class line back into classes', () => {
    expect(parseClassLine('Fighter (Champion) 3 / Rogue 2', 5)).toEqual([
      { name: 'Fighter', subclass: 'Champion', level: 3 },
      { name: 'Rogue', subclass: '', level: 2 },
    ]);
    // A subclass name with brackets of its own comes back whole.
    expect(parseClassLine('Cleric (Hearth Domain (HB)) 3', 3)).toEqual([
      { name: 'Cleric', subclass: 'Hearth Domain (HB)', level: 3 },
    ]);
    // Levels that do not add up, or a line without them, stay one class.
    expect(parseClassLine('Fighter 3 / Rogue 2', 6)).toEqual([
      { name: 'Fighter 3 / Rogue 2', subclass: '', level: 6 },
    ]);
    expect(parseClassLine('Paladin', 4)).toEqual([{ name: 'Paladin', subclass: '', level: 4 }]);
  });

  it('start a blank sheet at 1st level with nothing overridden', () => {
    expect(blankSheet().overrides).toEqual({});
    expect(Sheet.parse(blankSheet())).toEqual(blankSheet());
  });
});

describe('AC from what is worn (docs/CHARACTER-SHEET.md, item 1)', () => {
  // Dex 14 (+2), and the fighter's armour setting: medium base 14 with a shield, AC 18.
  const withGear = (equipment: unknown[]) => Sheet.parse({ ...fighter, equipment });
  const chain = { id: 'i1', name: 'Chain Mail', armor: { kind: 'heavy', base: 16 } };
  const shield = { id: 'i2', name: 'Shield', armor: { kind: 'shield', base: 2 } };

  it('keeps the armour setting until the sheet knows the armour items', () => {
    expect(deriveSheet(withGear([{ id: 'i0', name: 'Rope' }])).ac.value).toBe(18);
    expect(armourWorn(withGear([])).body?.item).toBeNull();
  });

  it('counts equipped body armour and shield, and nothing worn when they come off', () => {
    expect(
      deriveSheet(
        withGear([
          { ...chain, equipped: true },
          { ...shield, equipped: true },
        ]),
      ).ac.value,
    ).toBe(18);
    // Chain mail off: unarmoured (10 + Dex 2) plus the shield.
    expect(deriveSheet(withGear([chain, { ...shield, equipped: true }])).ac.value).toBe(14);
    expect(armourWorn(withGear([{ ...chain, equipped: true }, shield]))).toEqual({
      body: { armor: { kind: 'heavy', base: 16 }, item: 'Chain Mail' },
      shield: null,
    });
  });

  it('works each piece out on its own: a known shield beside the armour setting', () => {
    // Only the shield is known; the body is still the setting's medium 14 + Dex 2 = 16.
    expect(deriveSheet(withGear([{ ...shield, equipped: false }])).ac.value).toBe(16);
  });

  it('adds the other AC bonus, and an override still wins', () => {
    const bonus = Sheet.parse({
      ...fighter,
      armor: { ...fighter.armor, bonus: 1 },
      equipment: [{ ...chain, equipped: true }],
    });
    expect(deriveSheet(bonus).ac.value).toBe(19);
    expect(deriveSheet({ ...bonus, overrides: { ac: 12 } }).ac.value).toBe(12);
  });

  it('counts attuned items', () => {
    expect(
      attunedCount(withGear([{ id: 'a', attuned: true }, { id: 'b' }, { id: 'c', attuned: true }])),
    ).toBe(2);
  });
});

describe('max HP worked out (ADR 0085 item 4c)', () => {
  // A 3rd-level fighter with Con 14 (+2): 10 at 1st level, then 6 and 4.
  const logged = (over: Record<string, unknown> = {}) =>
    Sheet.parse({
      classes: [{ name: 'Fighter', level: 3 }],
      abilities: { str: 16, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
      maxHp: 10,
      hpLog: { rolls: [10, 6, 4] },
      ...over,
    });

  it('adds each level’s die and Constitution, and follows Constitution', () => {
    const hp = workedOutHitPoints(logged())!;
    expect(hp).toMatchObject({ fromDiceAndCon: 26, uncounted: 0, total: 26 });
    expect(deriveSheet(logged()).maxHp).toEqual({ value: 26, base: 26, overridden: false });
    const tougher = logged({ abilities: { ...logged().abilities, con: 16 } });
    expect(deriveSheet(tougher).maxHp.value).toBe(29);
    // A level never gives less than 1, whatever Constitution takes away.
    const frail = logged({
      abilities: { ...logged().abilities, con: 3 },
      hpLog: { rolls: [10, 1, 2] },
    });
    expect(workedOutHitPoints(frail)!.total).toBe(6 + 1 + 1);
  });

  it('adds what Dwarven Toughness, Draconic Resilience and a feature that says twice the level give', () => {
    const features = [
      { id: 'a', name: 'Hardy', text: 'Your hit point maximum increases by twice your level.' },
      { id: 'b', name: 'Dwarven Toughness' },
    ];
    expect(
      featureHitPoints({
        classes: [{ name: 'Fighter', subclass: '', level: 3 }],
        features,
      } as Sheet),
    ).toEqual([
      { name: 'Hardy', hp: 6 },
      { name: 'Dwarven Toughness', hp: 3 },
    ]);
    expect(deriveSheet(logged({ features })).maxHp.value).toBe(26 + 9);
    const sorcerer = featureHitPoints({
      classes: [
        { name: 'Fighter', subclass: '', level: 2 },
        { name: 'Sorcerer', subclass: '', level: 3 },
      ],
      features: [{ id: 'c', name: 'Draconic Resilience' }],
    } as Sheet);
    expect(sorcerer).toEqual([{ name: 'Draconic Resilience', hp: 3 }]);
  });

  it('counts the levels it knows, and says how many it does not', () => {
    const more = logged({ classes: [{ name: 'Fighter', level: 5 }] });
    expect(workedOutHitPoints(more)).toMatchObject({ uncounted: 2, total: 26 });
  });

  it('is set by hand over the worked-out number, and is typed without a log', () => {
    const byHand = logged({ overrides: { maxHp: 40 } });
    expect(deriveSheet(byHand).maxHp).toEqual({ value: 40, base: 26, overridden: true });
    const now = '2026-11-23T00:00:00.000Z';
    const c = Character.parse({
      schemaVersion: CHARACTER_SCHEMA_VERSION,
      id: 'c1',
      name: 'Aria',
      createdAt: now,
      updatedAt: now,
      kind: 'trifold',
      sheet: byHand,
    });
    expect(tableNumbers(c).maxHp).toBe(40);
    const typed = logged({ hpLog: undefined, maxHp: 31 });
    expect(workedOutHitPoints(typed)).toBeNull();
    expect(deriveSheet(typed).maxHp).toEqual({ value: 31, base: 31, overridden: false });
  });

  it('starts a log where a typed sheet is, and keeps maxHp as the worked-out number', () => {
    const typed = logged({
      hpLog: undefined,
      maxHp: 31,
      features: [
        { id: 'a', name: 'Hardy', text: 'Your hit point maximum increases by twice your level.' },
      ],
    });
    // 31 less Constitution (2 × 3) and the feature (6).
    const log = hpLogFromSheet(typed);
    expect(log).toEqual({ base: { levels: 3, hp: 19 }, rolls: [] });
    const withLog = Sheet.parse({ ...typed, hpLog: log });
    expect(deriveSheet(withLog).maxHp.value).toBe(31);
    // Constitution goes up by one modifier: 3 more, kept in maxHp.
    const raised = withWorkedOutMaxHp(
      Sheet.parse({ ...withLog, abilities: { ...withLog.abilities, con: 16 } }),
    );
    expect(raised.maxHp).toBe(34);
    expect(withWorkedOutMaxHp(typed)).toBe(typed);
  });
});
