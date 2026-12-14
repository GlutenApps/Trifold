import { describe, expect, it } from 'vitest';
import { Sheet, type CharacterBuild, type SheetRef, type SpellRecord } from '@trifold/schema';
import type { ClassOption, SubclassOption } from './definitions';
import {
  chosenImprovement,
  featAbilityChoice,
  levelUpClasses,
  levelUpFeats,
  levelUpHitPoints,
  levelUpSpells,
  levelUpSubclass,
  newFeaturesAt,
} from './levelUpPlan';

/** What Level up decides before it writes (ADR 0085). Every text here is made up. */

const fighter: ClassOption = {
  key: 'fighter',
  name: 'Fighter',
  hitDie: 10,
  saves: ['str', 'con'],
  skills: { choose: 2, from: ['Athletics'] },
  armor: '',
  weapons: '',
  tools: '',
  equipment: [],
  primaryAbility: 'Strength',
  casterType: 'NONE',
  subclassLevel: 3,
  asiLevels: [4],
  column: () => '',
  features: (level) =>
    ({
      2: [{ name: 'Action Surge', text: 'Take one additional action.' }],
      3: [{ name: 'Fighter Subclass', text: 'You gain a Fighter subclass.' }],
      4: [{ name: 'Ability Score Improvement', text: 'You gain the ASI feat.' }],
    })[level] ?? [],
};
const wizard: ClassOption = {
  ...fighter,
  key: 'wizard',
  name: 'Wizard',
  hitDie: 6,
  primaryAbility: 'Intelligence',
  casterType: 'FULL',
  subclassLevel: null,
  column: (name, level) =>
    name === 'Cantrips' ? '3' : name === 'Prepared Spells' ? String(level + 3) : '',
  features: () => [],
};
const rogue: ClassOption = {
  ...fighter,
  key: 'rogue',
  name: 'Rogue',
  hitDie: 8,
  primaryAbility: 'Dexterity',
  features: () => [],
};
const ref = (o: { key: string; name: string }): SheetRef => ({
  kind: 'class',
  key: o.key,
  name: o.name,
});
const offered = <T extends { key: string; name: string }>(option: T) => ({
  option,
  ref: ref(option),
});
const classes = [fighter, rogue, wizard].map(offered);

const champion: SubclassOption = {
  key: 'champion',
  name: 'Champion',
  of: 'Fighter',
  features: (level) =>
    level === 3 ? [{ name: 'Improved Critical', text: 'A Critical Hit on a 19 or 20.' }] : [],
};
const evoker: SubclassOption = { key: 'evoker', name: 'Evoker', of: 'Wizard', features: () => [] };
const subclasses = [champion, evoker].map(offered);

const abilities = { str: 17, dex: 13, con: 15, int: 8, wis: 12, cha: 10 };
const sheet = (rows: Array<{ name: string; level: number; subclass?: string }>) =>
  Sheet.parse({ classes: rows, abilities, maxHp: 19 });
const build: CharacterBuild = {
  edition: '2024',
  class: ref(fighter),
  size: 'Medium',
  classSkills: [],
  hitPoints: [],
  improvements: [],
};
const plan = (
  s: Sheet,
  over: Partial<Parameters<typeof levelUpClasses>[0]> = {},
): ReturnType<typeof levelUpClasses<(typeof classes)[number]>> =>
  levelUpClasses({ sheet: s, build: undefined, classes, startAnswer: null, into: '', ...over });

describe('levelUpClasses', () => {
  it('levels the only class, to its next level', () => {
    const s = sheet([{ name: 'Fighter', level: 2 }]);
    const p = plan(s);
    expect(p.startRow).toBe(s.classes[0]);
    expect(p.target).toBe('row:0');
    expect(p.row).toBe(s.classes[0]);
    expect(p.cls?.option).toBe(fighter);
    expect(p).toMatchObject({ isStart: true, level: 3, total: 3 });
  });

  it('starts in the log’s class, wherever its row is', () => {
    const s = sheet([
      { name: 'Rogue', level: 1 },
      { name: 'Fighter', level: 4 },
    ]);
    const p = plan(s, { build });
    expect(p.startRow).toBe(s.classes[1]);
    expect(p.target).toBe('row:1');
    expect(p).toMatchObject({ isStart: true, level: 5, total: 6 });
  });

  it('starts in the log’s class by its name when the books do not offer it', () => {
    const s = sheet([
      { name: 'Tinker', level: 2 },
      { name: 'Stargazer', level: 3 },
      { name: 'Fighter', level: 1 },
    ]);
    const stargazer = { kind: 'class', key: 'stargazer', name: 'Stargazer' } as const;
    const p = plan(s, { build: { ...build, class: stargazer } });
    expect(p.startRow).toBe(s.classes[1]);
    expect(p.target).toBe('row:1');
    expect(p.cls).toBeUndefined();
    expect(p).toMatchObject({ isStart: true, level: 4, total: 7 });
  });

  it('has no starting row when the log’s class is neither offered nor on the sheet', () => {
    const s = sheet([
      { name: 'Tinker', level: 2 },
      { name: 'Fighter', level: 1 },
    ]);
    const stargazer = { kind: 'class', key: 'stargazer', name: 'Stargazer' } as const;
    const p = plan(s, { build: { ...build, class: stargazer } });
    expect(p.startRow).toBeUndefined();
    expect(p.target).toBe('');
  });

  it('starts in the row the books offer as the log’s class, whatever the row is called', () => {
    const s = sheet([
      { name: 'Rogue', level: 1 },
      { name: 'fighter', level: 4 },
    ]);
    expect(plan(s, { build }).startRow).toBe(s.classes[1]);
  });

  it('waits for the answer on a sheet with several classes and no log', () => {
    const s = sheet([
      { name: 'Rogue', level: 1 },
      { name: 'Fighter', level: 4 },
    ]);
    const asked = plan(s);
    expect(asked.named).toHaveLength(2);
    expect(asked.startRow).toBeUndefined();
    expect(asked.target).toBe('');
    expect(asked.cls).toBeUndefined();
    const answered = plan(s, { startAnswer: 1 });
    expect(answered.startRow).toBe(s.classes[1]);
    expect(answered.cls?.option).toBe(fighter);
  });

  it('levels another of its classes, or a new one, when one is picked', () => {
    const s = sheet([
      { name: 'Fighter', level: 4 },
      { name: 'Rogue', level: 1 },
    ]);
    const other = plan(s, { build, into: 'row:1' });
    expect(other.cls?.option).toBe(rogue);
    expect(other).toMatchObject({ isStart: false, level: 2, total: 6 });
    const fresh = plan(s, { build, into: 'new:wizard' });
    expect(fresh.row).toBeUndefined();
    expect(fresh.cls?.option).toBe(wizard);
    expect(fresh).toMatchObject({ isStart: false, level: 1, total: 6 });
  });

  it('offers the classes it does not have, with what it lacks for each', () => {
    const p = plan(sheet([{ name: 'Fighter', level: 2 }]));
    expect(p.newClasses.map(({ c, unmet }) => [c.option.name, unmet.length > 0])).toEqual([
      ['Rogue', false],
      // Intelligence 8.
      ['Wizard', true],
    ]);
  });

  it('gives no class for a row its books do not define, and a ref made from its name', () => {
    const s = sheet([{ name: 'Tinker', level: 2 }]);
    const p = plan(s);
    expect(p.row).toBe(s.classes[0]);
    expect(p.cls).toBeUndefined();
    expect(p.offeredFor(s.classes[0]!)).toBeUndefined();
    expect(p.rowRef(s.classes[0]!)).toEqual({ kind: 'class', key: 'tinker', name: 'Tinker' });
    expect(p.rowRef(sheet([{ name: 'fighter', level: 1 }]).classes[0]!)).toEqual(ref(fighter));
  });

  it('skips rows that name no class', () => {
    const s = sheet([
      { name: '', level: 1 },
      { name: 'Fighter', level: 2 },
    ]);
    const p = plan(s);
    expect(p.named).toEqual([s.classes[1]]);
    expect(p.target).toBe('row:1');
  });
});

describe('levelUpSubclass', () => {
  const cls = offered(fighter);
  const at = (over: Partial<Parameters<typeof levelUpSubclass>[0]>) =>
    levelUpSubclass({
      build: undefined,
      cls,
      row: { subclass: '' },
      isStart: true,
      level: 3,
      subclasses,
      ...over,
    });

  it('offers the class’s own subclasses at its subclass level', () => {
    const out = at({});
    expect(out.atSubclass).toBe(true);
    expect(out.subclasses.map((s) => s.option.name)).toEqual(['Champion']);
    expect(out.currentSub).toBeUndefined();
    expect(at({ level: 4 }).atSubclass).toBe(false);
  });

  it('finds the subclass the sheet names, and the log’s before it', () => {
    expect(at({ row: { subclass: ' champion ' }, level: 5 }).currentSub?.option).toBe(champion);
    expect(at({ row: { subclass: 'Nobody' }, level: 5 }).currentSub).toBeUndefined();
    const logged = { ...build, subclass: ref(champion) };
    expect(at({ build: logged, level: 5 }).currentSub?.option).toBe(champion);
    // The log's subclass of a later class is kept with that class.
    expect(at({ build: logged, isStart: false, level: 5 }).currentSub).toBeUndefined();
    const later = {
      ...build,
      class: ref(rogue),
      classes: [{ class: ref(fighter), subclass: ref(champion) }],
    };
    expect(at({ build: later, isStart: false, level: 5 }).currentSub?.option).toBe(champion);
  });
});

describe('feats at an ASI level', () => {
  const feat = (displayName: string, text: string, prerequisite?: string) => ({
    displayName,
    data: { text, ...(prerequisite ? { prerequisite } : {}), rolls: [], modifiers: [], extra: {} },
  });
  const grappler = feat(
    'Grappler',
    'Increase your Strength or Dexterity score by 1, to a maximum of 20.',
    'Level 4+, Strength or Dexterity 13+',
  );

  it('offers origin and general feats only', () => {
    const list = [
      feat('Alert', 'A bonus to Initiative.'),
      grappler,
      feat('Ability Score Improvement', 'Increase one ability score by 2.', 'Level 4+'),
      feat('Archery', 'A bonus to ranged attacks.', 'Fighting Style Feature'),
      feat('Boon of Truesight', 'You see what is there.', 'Level 19+'),
    ];
    expect(levelUpFeats(list).map((f) => f.displayName)).toEqual(['Alert', 'Grappler']);
  });

  it('asks which ability a feat’s own +1 raises, among those below its cap', () => {
    expect(featAbilityChoice(undefined, abilities, '')).toEqual({
      increase: null,
      choices: [],
      pick: '',
    });
    expect(featAbilityChoice(grappler, abilities, '')).toMatchObject({
      choices: ['str', 'dex'],
      pick: '',
    });
    expect(featAbilityChoice(grappler, abilities, 'dex').pick).toBe('dex');
    // An ability the feat does not raise is not a pick.
    expect(featAbilityChoice(grappler, abilities, 'wis').pick).toBe('');
    // Only one is below the cap: it is the pick without asking.
    expect(featAbilityChoice(grappler, { ...abilities, str: 20 }, '')).toMatchObject({
      choices: ['dex'],
      pick: 'dex',
    });
  });

  it('gives the improvement once enough is picked', () => {
    const none = featAbilityChoice(undefined, abilities, '');
    const base = {
      atAsi: true,
      first: '',
      second: '',
      feat: undefined,
      featAbility: none,
    } as const;
    expect(chosenImprovement({ ...base, kind: 'plus2' })).toBeNull();
    expect(chosenImprovement({ ...base, kind: 'plus2', first: 'str' })).toEqual({
      kind: 'plus2',
      ability: 'str',
    });
    expect(chosenImprovement({ ...base, atAsi: false, kind: 'plus2', first: 'str' })).toBeNull();
    expect(chosenImprovement({ ...base, kind: 'plus1', first: 'str' })).toBeNull();
    expect(chosenImprovement({ ...base, kind: 'plus1', first: 'str', second: 'str' })).toBeNull();
    expect(chosenImprovement({ ...base, kind: 'plus1', first: 'str', second: 'con' })).toEqual({
      kind: 'plus1',
      abilities: ['str', 'con'],
    });
    expect(chosenImprovement({ ...base, kind: 'feat' })).toBeNull();
    const alert = { ref: { kind: 'feat' as const, key: 'alert', name: 'Alert' }, text: 'A bonus.' };
    expect(chosenImprovement({ ...base, kind: 'feat', feat: alert })).toEqual({
      kind: 'feat',
      feat: alert.ref,
      text: 'A bonus.',
    });
    // A feat with a choice of +1 waits for it.
    const picked = { ref: { kind: 'feat' as const, key: 'grappler', name: 'Grappler' }, text: '' };
    expect(
      chosenImprovement({
        ...base,
        kind: 'feat',
        feat: picked,
        featAbility: featAbilityChoice(grappler, abilities, ''),
      }),
    ).toBeNull();
    expect(
      chosenImprovement({
        ...base,
        kind: 'feat',
        feat: picked,
        featAbility: featAbilityChoice(grappler, abilities, 'dex'),
      }),
    ).toMatchObject({ kind: 'feat', ability: 'dex', max: 20 });
  });
});

describe('levelUpHitPoints', () => {
  const s = sheet([{ name: 'Fighter', level: 2 }]);

  it('gives the fixed value, or the roll with Constitution, at least 1', () => {
    // d10 fixed is 6, plus Con +2.
    expect(
      levelUpHitPoints({ sheet: s, cls: fighter, mode: 'fixed', rolled: null, improvement: null }),
    ).toEqual({ con: 2, fixed: 8, hitPoints: 8, conHp: 0, featureHp: 0, gain: 8, maxHp: 27 });
    expect(
      levelUpHitPoints({ sheet: s, cls: fighter, mode: 'roll', rolled: null, improvement: null }),
    ).toMatchObject({ hitPoints: null, gain: null, maxHp: null });
    expect(
      levelUpHitPoints({ sheet: s, cls: fighter, mode: 'roll', rolled: 3, improvement: null }),
    ).toMatchObject({ hitPoints: 5, gain: 5, maxHp: 24 });
    const frail = { ...s, abilities: { ...abilities, con: 3 } };
    expect(
      levelUpHitPoints({ sheet: frail, cls: fighter, mode: 'roll', rolled: 2, improvement: null }),
    ).toMatchObject({ con: -4, hitPoints: 1 });
  });

  it('counts a higher Constitution for every level, and a feature that adds hit points', () => {
    const improved = levelUpHitPoints({
      sheet: s,
      cls: fighter,
      mode: 'fixed',
      rolled: null,
      improvement: { kind: 'plus1', abilities: ['con', 'str'] },
    });
    // Con 15 to 16 is +1 for each of three levels.
    expect(improved).toMatchObject({ hitPoints: 8, conHp: 3, gain: 11, maxHp: 30 });
    const tough = Sheet.parse({
      ...s,
      features: [{ id: 'f1', name: 'Dwarven Toughness', text: '' }],
    });
    expect(
      levelUpHitPoints({
        sheet: tough,
        cls: fighter,
        mode: 'fixed',
        rolled: null,
        improvement: null,
      }),
    ).toMatchObject({ featureHp: 1, gain: 9, maxHp: 28 });
  });

  it('counts a feat taken as this level’s improvement that adds hit points', () => {
    const out = levelUpHitPoints({
      sheet: s,
      cls: fighter,
      mode: 'fixed',
      rolled: null,
      improvement: {
        kind: 'feat',
        feat: { kind: 'feat', key: 'greyford hardiness', name: 'Greyford Hardiness' },
        text: 'Your Hit Point maximum increases by twice your character level.',
      },
    });
    // Twice the new character level, 3.
    expect(out).toMatchObject({ featureHp: 6, gain: 14, maxHp: 33 });
  });
});

describe('levelUpSpells', () => {
  const spell = (key: string, level: number, of = 'Wizard') => ({
    key,
    data: { level, classes: [of] },
  });
  const spells = [
    spell('light', 0),
    spell('mage hand', 0),
    spell('shield', 1),
    spell('sleep', 1),
    spell('fireball', 3),
    spell('bless', 1, 'Cleric'),
  ] as unknown as Array<Pick<SpellRecord, 'key' | 'data'>>;
  const withSpells = (list: Array<{ key: string; level: number }>) =>
    Sheet.parse({
      classes: [{ name: 'Wizard', level: 1 }],
      abilities,
      spells: list.map((s, i) => ({
        id: `s${i}`,
        name: s.key,
        level: s.level,
        ref: { kind: 'spell', key: s.key, name: s.key },
      })),
    });

  it('offers what the class table leaves room for, from its list, up to its top slot', () => {
    const s = withSpells([
      { key: 'light', level: 0 },
      { key: 'shield', level: 1 },
    ]);
    const out = levelUpSpells({
      sheet: s,
      cls: wizard,
      level: 2,
      edition: '2024',
      spells,
      byList: false,
    });
    // Three cantrips and five prepared at 2nd level; one of each on the sheet.
    expect(out.more).toEqual({ cantrips: 2, prepared: 4 });
    // Not the ones it has, not another class's, and not a 3rd-level spell at 2nd level.
    expect(out.classSpells.map((x) => x.key)).toEqual(['mage hand', 'sleep']);
  });

  it('knows a spell typed with punctuation by its record’s key', () => {
    const typed = Sheet.parse({
      classes: [{ name: 'Wizard', level: 1 }],
      abilities,
      spells: [{ id: 's0', name: 'Sleep!', level: 1 }],
    });
    const out = levelUpSpells({
      sheet: typed,
      cls: wizard,
      level: 2,
      edition: '2024',
      spells,
      byList: false,
    });
    expect(out.classSpells.map((x) => x.key)).not.toContain('sleep');
  });

  it('offers no cantrips once it has them all', () => {
    const s = withSpells([
      { key: 'light', level: 0 },
      { key: 'mage hand', level: 0 },
      { key: 'a made-up cantrip', level: 0 },
    ]);
    const out = levelUpSpells({
      sheet: s,
      cls: wizard,
      level: 2,
      edition: '2024',
      spells,
      byList: false,
    });
    expect(out.more).toEqual({ cantrips: 0, prepared: 5 });
    expect(out.classSpells.map((x) => x.key)).toEqual(['shield', 'sleep']);
  });

  it('counts only the class’s own spells with several classes', () => {
    const s = withSpells([
      { key: 'bless', level: 1 },
      { key: 'shield', level: 1 },
    ]);
    const all = levelUpSpells({
      sheet: s,
      cls: wizard,
      level: 2,
      edition: '2024',
      spells,
      byList: false,
    });
    expect(all.more.prepared).toBe(3);
    const mine = levelUpSpells({
      sheet: s,
      cls: wizard,
      level: 2,
      edition: '2024',
      spells,
      byList: true,
    });
    expect(mine.more.prepared).toBe(4);
  });

  it('leaves a new class the spells another class learned, though their lists overlap', () => {
    const both = (key: string, level: number) => ({
      key,
      data: { level, classes: ['Sorcerer', 'Wizard'] },
    });
    const shared = [
      both('fire bolt', 0),
      both('light', 0),
      both('shield', 1),
      both('sleep', 1),
    ] as unknown as Array<Pick<SpellRecord, 'key' | 'data'>>;
    const sorcerer = Sheet.parse({
      classes: [{ name: 'Sorcerer', level: 5 }],
      abilities,
      spellcastingAbility: 'cha',
      spells: ['fire bolt', 'shield'].map((key, i) => ({
        id: `s${i}`,
        name: key,
        level: key === 'shield' ? 1 : 0,
        ref: { kind: 'spell', key, name: key },
      })),
    });
    const fresh = levelUpSpells({
      sheet: { ...sorcerer, spells: [] },
      cls: wizard,
      level: 1,
      edition: '2024',
      spells: shared,
      byList: true,
    });
    // The Sorcerer's untagged spells are the Sorcerer's: the Wizard has none yet.
    const out = levelUpSpells({
      sheet: sorcerer,
      cls: wizard,
      level: 1,
      edition: '2024',
      spells: shared,
      byList: true,
      home: 'Sorcerer',
    });
    expect(out.more).toEqual(fresh.more);
    expect(out.more.cantrips).toBeGreaterThan(0);
    // A spell learned as the Wizard counts for it, and one learned as the Sorcerer does not.
    const tagged = Sheet.parse({
      ...sorcerer,
      classes: [...sorcerer.classes, { name: 'Wizard', level: 1 }],
      spells: [
        { ...sorcerer.spells[0]!, class: 'Wizard' },
        { ...sorcerer.spells[1]!, class: 'Sorcerer' },
      ],
    });
    const next = levelUpSpells({
      sheet: tagged,
      cls: wizard,
      level: 2,
      edition: '2024',
      spells: shared,
      byList: true,
      home: 'Sorcerer',
    });
    const none = levelUpSpells({
      sheet: { ...tagged, spells: [] },
      cls: wizard,
      level: 2,
      edition: '2024',
      spells: shared,
      byList: true,
    });
    expect(next.more).toEqual({
      cantrips: none.more.cantrips - 1,
      prepared: none.more.prepared,
    });
  });

  it('reads a 2014 class’s table: cantrips known, and spells by its casting score', () => {
    const old: ClassOption = {
      ...wizard,
      key: 'cleric',
      name: 'Cleric',
      column: (name) => (name === 'Cantrips Known' ? '3' : ''),
    };
    const s = Sheet.parse({ classes: [{ name: 'Cleric', level: 1 }], abilities });
    const out = levelUpSpells({
      sheet: s,
      cls: old,
      level: 2,
      edition: '2014',
      spells: [spell('bless', 1, 'Cleric'), spell('light', 0, 'Cleric')] as never,
      byList: false,
    });
    // Wisdom 12 (+1) and 2nd level: three prepared.
    expect(out.more).toEqual({ cantrips: 3, prepared: 3 });
    expect(out.classSpells.map((x) => x.key)).toEqual(['bless', 'light']);
  });
});

describe('newFeaturesAt', () => {
  it('lists the level’s features, without its choices', () => {
    expect(newFeaturesAt([], fighter, undefined, 2).map((f) => f.name)).toEqual(['Action Surge']);
    expect(newFeaturesAt([], fighter, undefined, 3)).toEqual([]);
    expect(newFeaturesAt([], fighter, undefined, 4)).toEqual([]);
  });

  it('adds the subclass’s, and leaves out what the sheet lists already', () => {
    expect(newFeaturesAt([], fighter, champion, 3).map((f) => f.name)).toEqual([
      'Improved Critical',
    ]);
    const listed = [
      { name: 'Action Surge', text: 'Take one additional action.' },
      { name: 'improved critical', text: 'A Critical Hit on a 19 or 20.' },
    ];
    expect(newFeaturesAt(listed, fighter, undefined, 2)).toEqual([]);
    expect(newFeaturesAt(listed, fighter, champion, 3)).toEqual([]);
  });
});
