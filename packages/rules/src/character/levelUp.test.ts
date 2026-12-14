import { describe, expect, it } from 'vitest';
import { Sheet, type CharacterBuild, type ClassRecord } from '@trifold/schema';
import { readSubclass, spellSlots, type ClassOption, type SubclassOption } from './definitions';
import {
  currentLog,
  featIncrease,
  isChoiceFeature,
  levelsReplaced,
  levelUpBlocked,
  levelUpSheet,
  levelUpSlotsByHand,
  oneSwapPerFeature,
  logFromSheet,
  rebuildLog,
} from './levelUp';
import { shortRest } from './resources';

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
  casterType: 'FULL',
};

const champion = readSubclass({
  schemaVersion: 1,
  id: 'champ',
  kind: 'class',
  key: 'champion',
  name: 'Champion',
  displayName: 'Champion',
  sourceId: 'srd-2024',
  edition: '2024',
  tags: [],
  data: {
    levels: [
      {
        level: 3,
        scoreImprovement: false,
        features: [
          {
            name: 'Improved Critical',
            text: 'You score a Critical Hit on a 19 or 20.',
            optional: false,
            rolls: [],
            modifiers: [],
          },
        ],
        counters: [],
      },
    ],
    extra: { subclassOf: ['Fighter'] },
  },
} as unknown as ClassRecord)!;

const sheet = (level: number) =>
  Sheet.parse({
    classes: [{ name: 'Fighter', subclass: '', level }],
    abilities: { str: 17, dex: 13, con: 15, int: 8, wis: 12, cha: 10 },
    maxHp: 12,
  });
const build: CharacterBuild = {
  edition: '2024',
  class: { kind: 'class', key: 'fighter', name: 'Fighter' },
  background: { kind: 'background', key: 'soldier', name: 'Soldier' },
  species: { kind: 'species', key: 'human', name: 'Human' },
  size: 'Medium',
  abilityMethod: 'standard',
  baseScores: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
  increase: { plus2: 'str', plus1: 'con' },
  classSkills: [],
  hitPoints: [],
  improvements: [],
};

describe('Level up (docs/BUILDER.md)', () => {
  it('adds a level: hit points and the new features', () => {
    const out = levelUpSheet({ sheet: sheet(1), build, cls: fighter, hitPoints: 8 });
    expect(out.sheet.classes[0]?.level).toBe(2);
    expect(out.sheet.maxHp).toBe(20);
    expect(out.sheet.features.map((f) => `${f.name} (${f.from})`)).toEqual([
      'Action Surge (Fighter 2)',
    ]);
    expect(out.build.hitPoints).toEqual([8]);
  });

  it('takes the subclass at its level, without the class’s “Subclass” feature', () => {
    const out = levelUpSheet({
      sheet: sheet(2),
      build,
      cls: fighter,
      hitPoints: 8,
      subclass: { option: champion, ref: { kind: 'class', key: 'champion', name: 'Champion' } },
    });
    expect(out.sheet.classes[0]).toMatchObject({ level: 3, subclass: 'Champion' });
    expect(out.sheet.features.map((f) => f.name)).toEqual(['Improved Critical']);
    expect(out.build.subclass?.key).toBe('champion');
  });

  it('leaves out the SRD 5.1 heading that says to pick a subclass, as it does the 2024 one', () => {
    const old: ClassOption = {
      ...fighter,
      features: (level) =>
        level === 3
          ? [
              { name: 'Martial Archetype', text: 'You choose an archetype.' },
              { name: 'Second Wind', text: 'You draw on a well of stamina.' },
            ]
          : [],
    };
    const out = levelUpSheet({
      sheet: sheet(2),
      build: { ...build, edition: '2014' },
      cls: old,
      hitPoints: 8,
    });
    expect(out.sheet.features.map((f) => f.name)).toEqual(['Second Wind']);
    expect(isChoiceFeature(' Martial Archetype ')).toBe(true);
    expect(isChoiceFeature('Fighter Subclass')).toBe(true);
    expect(isChoiceFeature('Second Wind')).toBe(false);
  });

  it('raises abilities at an ASI level, capped at 20, or takes a feat', () => {
    const plus2 = levelUpSheet({
      sheet: sheet(3),
      build,
      cls: fighter,
      hitPoints: 8,
      improvement: { kind: 'plus2', ability: 'str' },
    });
    expect(plus2.sheet.abilities.str).toBe(19);
    expect(plus2.sheet.features).toEqual([]);
    expect(plus2.build.improvements).toEqual([{ level: 4, detail: '+2 str' }]);
    const high = Sheet.parse({
      ...sheet(3),
      abilities: { ...sheet(3).abilities, str: 20, con: 19 },
    });
    const plus1 = levelUpSheet({
      sheet: high,
      build,
      cls: fighter,
      hitPoints: 8,
      improvement: { kind: 'plus1', abilities: ['str', 'con'] },
    });
    expect(plus1.sheet.abilities).toMatchObject({ str: 20, con: 20 });
    const feat = levelUpSheet({
      sheet: sheet(3),
      build,
      cls: fighter,
      hitPoints: 8,
      improvement: {
        kind: 'feat',
        feat: { kind: 'feat', key: 'alert', name: 'Alert' },
        text: 'You gain a bonus to Initiative.',
      },
    });
    expect(feat.sheet.features.map((f) => [f.name, f.from, f.text])).toEqual([
      ['Alert', 'Fighter 4', 'You gain a bonus to Initiative.'],
    ]);
  });

  it('raises max HP for every level when Constitution’s modifier goes up (ADR 0085)', () => {
    // Con 15 (+2) to 16 (+3) at 4th level: the level's 8, and 1 more for each of the 4 levels.
    const out = levelUpSheet({
      sheet: sheet(3),
      build,
      cls: fighter,
      hitPoints: 8,
      improvement: { kind: 'plus1', abilities: ['con', 'str'] },
    });
    expect(out.sheet.abilities.con).toBe(16);
    expect(out.sheet.maxHp).toBe(12 + 8 + 4);
    expect(out.build.hitPoints).toEqual([8]);
    // A score that goes up without moving the modifier adds nothing.
    const even = levelUpSheet({
      sheet: Sheet.parse({ ...sheet(3), abilities: { ...sheet(3).abilities, con: 14 } }),
      build,
      cls: fighter,
      hitPoints: 8,
      improvement: { kind: 'plus1', abilities: ['con', 'str'] },
    });
    expect(even.sheet.maxHp).toBe(12 + 8);
  });

  it('applies a feat’s own +1, capped by its text, and notes it in the build (ADR 0085)', () => {
    const grappler =
      'You’ve trained in grappling. Ability Score Increase. Increase your Strength or Dexterity score by 1, to a maximum of 20.';
    const out = levelUpSheet({
      sheet: sheet(3),
      build,
      cls: fighter,
      hitPoints: 8,
      improvement: {
        kind: 'feat',
        feat: { kind: 'feat', key: 'grappler', name: 'Grappler' },
        text: grappler,
        ability: 'str',
        max: 20,
      },
    });
    expect(out.sheet.abilities.str).toBe(18);
    expect(out.build.improvements).toEqual([{ level: 4, detail: 'Grappler (+1 str)' }]);
    const conFeat = levelUpSheet({
      sheet: sheet(3),
      build,
      cls: fighter,
      hitPoints: 8,
      improvement: {
        kind: 'feat',
        feat: { kind: 'feat', key: 'hardy', name: 'Hardy' },
        text: 'Increase your Constitution score by 1.',
        ability: 'con',
      },
    });
    expect(conFeat.sheet.abilities.con).toBe(16);
    expect(conFeat.sheet.maxHp).toBe(12 + 8 + 4);
  });

  it('reads a feat’s increase from the SRD’s wording', () => {
    expect(
      featIncrease('Increase your Strength or Dexterity score by 1, to a maximum of 20.'),
    ).toEqual({ abilities: ['str', 'dex'], max: 20 });
    expect(
      featIncrease(
        'Increase your Intelligence, Wisdom, or Charisma score by 1, to a maximum of 20.',
      ),
    ).toEqual({ abilities: ['int', 'wis', 'cha'], max: 20 });
    expect(
      featIncrease('Increase one ability score of your choice by 1, to a maximum of 30.'),
    ).toEqual({ abilities: ['str', 'dex', 'con', 'int', 'wis', 'cha'], max: 30 });
    expect(featIncrease('Increase your Constitution score by 1.')).toEqual({
      abilities: ['con'],
      max: 20,
    });
    // The Ability Score Improvement feat's own +2 or +1/+1 is the improvement itself.
    expect(
      featIncrease(
        'Increase one ability score of your choice by 2, or increase two ability scores of your choice by 1.',
      ),
    ).toBeNull();
    expect(
      featIncrease('You gain a bonus to Initiative equal to your Proficiency Bonus.'),
    ).toBeNull();
  });

  it('adds spells and follows the class’s slots', () => {
    const out = levelUpSheet({
      sheet: Sheet.parse({ ...sheet(2), slots: [3] }),
      build,
      cls: wizard,
      hitPoints: 4,
      spells: [{ ref: { kind: 'spell', key: 'web', name: 'Web' }, level: 2 }],
    });
    expect(out.sheet.slots).toEqual([4, 2]);
    expect(out.sheet.spells.map((s) => [s.name, s.prepared])).toEqual([['Web', true]]);
  });

  it('leaves slots the rules do not give alone: typed by hand or read from a PDF', () => {
    const out = levelUpSheet({
      sheet: Sheet.parse({ ...sheet(3), slots: [2] }),
      build,
      cls: fighter,
      hitPoints: 8,
    });
    expect(out.sheet.classes[0]).toMatchObject({ level: 4 });
    expect(out.sheet.slots).toEqual([2]);
  });

  it('gives a casting subclass its own slots when the class has none', () => {
    const casting = { ...champion, slots: (level: number) => (level >= 4 ? [3] : [2]) };
    const out = levelUpSheet({
      sheet: Sheet.parse({
        ...sheet(3),
        classes: [{ name: 'Fighter', subclass: 'Champion', level: 3 }],
        slots: [2],
      }),
      build,
      cls: fighter,
      hitPoints: 8,
      subclass: { option: casting, ref: { kind: 'class', key: 'champion', name: 'Champion' } },
    });
    expect(out.sheet.slots).toEqual([3]);
  });

  it('keeps the sheet’s slots when one of several classes has no definition', () => {
    const out = levelUpSheet({
      sheet: Sheet.parse({
        ...sheet(3),
        classes: [
          { name: 'Fighter', subclass: '', level: 3 },
          { name: 'Lamplighter', subclass: '', level: 2 },
        ],
        slots: [3],
      }),
      build,
      cls: fighter,
      hitPoints: 8,
      definitions: { classes: [fighter] },
    });
    expect(out.sheet.slots).toEqual([3]);
  });
});

describe('Level up for every character (ADR 0085 §4)', () => {
  const imported = (level: number, over: Record<string, unknown> = {}) =>
    Sheet.parse({
      classes: [{ name: 'Fighter', subclass: '', level }],
      abilities: { str: 17, dex: 13, con: 15, int: 8, wis: 12, cha: 10 },
      maxHp: 28,
      features: [{ id: 'f1', name: 'Action Surge (one use)', from: 'Fighter 2' }],
      ...over,
    });
  const ref = { kind: 'class' as const, key: 'fighter', name: 'Fighter' };

  it('builds a log from the sheet, starting where the sheet is', () => {
    expect(logFromSheet(imported(2), '2024', ref)).toEqual({
      edition: '2024',
      class: ref,
      size: 'Medium',
      asImported: { level: 2, maxHp: 28 },
      classSkills: [],
      hitPoints: [],
      improvements: [],
    });
  });

  it('levels a sheet with no log, adding no feature the sheet already lists', () => {
    const out = levelUpSheet({
      sheet: imported(1),
      build: logFromSheet(imported(1), '2024', ref),
      cls: fighter,
      hitPoints: 8,
    });
    expect(out.sheet.classes[0]?.level).toBe(2);
    // "Action Surge (one use)" is Action Surge: its edition-tag-like bracket is left off the key.
    expect(out.sheet.features.map((f) => f.name)).toEqual(['Action Surge (one use)']);
    expect(out.build).toMatchObject({ asImported: { level: 1 }, hitPoints: [8] });
  });

  it('adds a feature the class gives again at a later level with other text', () => {
    const twice: ClassOption = {
      ...fighter,
      features: (level) =>
        ({
          2: [{ name: 'Action Surge', text: 'Take one additional action.' }],
          5: [{ name: 'Action Surge (two uses)', text: 'You can use it twice.' }],
          6: [{ name: 'Action Surge', text: 'Take one additional action.' }],
        })[level] ?? [],
    };
    const at = (level: number, features: unknown[]) =>
      levelUpSheet({
        sheet: Sheet.parse({ ...sheet(level), features }),
        build: { ...build, hitPoints: Array.from({ length: level - 1 }, () => 6) },
        cls: twice,
        hitPoints: 6,
      }).sheet.features.map((f) => `${f.name} | ${f.from}`);
    const first = {
      id: 'a',
      name: 'Action Surge',
      from: 'Fighter 2',
      text: 'Take one  additional action.',
    };
    // The second Action Surge is its own row, beside the first.
    expect(at(4, [first])).toEqual([
      'Action Surge | Fighter 2',
      'Action Surge (two uses) | Fighter 5',
    ]);
    // The same text again adds nothing, and nor does a level whose row is already there.
    const second = { id: 'b', name: 'Action Surge (two uses)', from: '', text: 'Twice.' };
    expect(at(5, [first, second])).toHaveLength(2);
    expect(at(4, [first, second])).toHaveLength(2);
    // A sheet from a PDF, with its own wording and nothing given before: not added twice.
    expect(
      at(1, [{ id: 'p', name: 'Action Surge', from: 'Fighter 2', text: 'Mine.' }]),
    ).toHaveLength(1);
  });

  it('adds the option picked for a choice feature, and sets limited uses from the book', () => {
    const counted: ClassOption = {
      ...fighter,
      uses: (level) => (level >= 2 ? [{ name: 'Action Surge', max: 1, reset: 'short' }] : []),
    };
    const out = levelUpSheet({
      sheet: sheet(1),
      build,
      cls: counted,
      hitPoints: 8,
      picks: [{ feature: 'Fighting Style', option: { name: 'Defense', text: '+1 AC in armour.' } }],
    });
    expect(out.sheet.features.map((f) => [f.name, f.uses])).toEqual([
      ['Action Surge', { max: 1, used: 0, reset: 'short' }],
      ['Fighting Style: Defense', undefined],
    ]);
    expect(out.build.picks).toEqual([{ level: 2, feature: 'Fighting Style', option: 'Defense' }]);
  });

  it('says why Level up cannot run, or nothing when it can', () => {
    expect(levelUpBlocked(imported(3), undefined, [fighter])).toBeNull();
    expect(levelUpBlocked(imported(3), undefined, [wizard])).toBe(
      "Level up needs the Fighter class, which isn't in this character's books. Add the level by hand.",
    );
    expect(
      levelUpBlocked(
        imported(3, {
          classes: [
            { name: 'Fighter', subclass: '', level: 3 },
            { name: 'Wizard', subclass: '', level: 1 },
          ],
        }),
        undefined,
        [wizard],
      ),
    ).toBeNull();
    // Several classes, none in its books (ADR 0085 item 6).
    expect(
      levelUpBlocked(
        imported(3, {
          classes: [
            { name: 'Fighter', subclass: '', level: 3 },
            { name: 'Wizard', subclass: '', level: 1 },
          ],
        }),
        undefined,
        [],
      ),
    ).toBe(
      "Level up needs the Fighter or Wizard class, none of which is in this character's books. Add the level by hand.",
    );
    expect(levelUpBlocked(imported(20), undefined, [fighter])).toMatch(/20th level/);
    expect(levelUpBlocked(imported(1, { classes: [] }), undefined, [fighter])).toMatch(
      /class first/,
    );
    // A log for a class the sheet no longer has is left aside: the sheet's class is used.
    expect(
      levelUpBlocked(imported(3), { ...build, class: { ...ref, key: 'wizard', name: 'Wizard' } }, [
        fighter,
      ]),
    ).toBeNull();
  });

  it('follows a log only while the sheet’s class is still its class', () => {
    expect(currentLog(imported(3), build)).toBe(build);
    const wizardLog = { ...build, class: { ...ref, key: 'wizard', name: 'Wizard' } };
    expect(currentLog(imported(3), wizardLog)).toBeUndefined();
  });

  describe('Update from PDF', () => {
    const log: CharacterBuild = {
      ...build,
      subclass: { kind: 'class', key: 'champion', name: 'Champion' },
      hitPoints: [8, 6, 7, 9],
      improvements: [{ level: 4, detail: '+2 str' }],
      picks: [{ level: 3, feature: 'Fighting Style', option: 'Defense' }],
    };
    const at = (level: number, subclass = 'Champion') =>
      imported(level, { classes: [{ name: 'Fighter', subclass, level }] });

    it('names the levels added in Trifold that the new sheet lacks', () => {
      expect(levelsReplaced(at(5), log, at(3))).toEqual([{ name: 'Fighter', levels: [4, 5] }]);
      expect(levelsReplaced(at(5), log, at(5))).toEqual([]);
      expect(levelsReplaced(at(5), log, at(7))).toEqual([]);
      // No log: nothing was added here. A log from a sheet starts where the sheet was.
      expect(levelsReplaced(at(5), undefined, at(1))).toEqual([]);
      const fromSheet = { ...logFromSheet(at(3), '2024', ref), hitPoints: [7, 7] };
      expect(levelsReplaced(at(5), fromSheet, at(1))).toEqual([
        { name: 'Fighter', levels: [4, 5] },
      ]);
      // Another class: every level added here goes.
      const wiz = imported(5, { classes: [{ name: 'Wizard', subclass: '', level: 5 }] });
      expect(levelsReplaced(at(5), log, wiz)).toEqual([{ name: 'Fighter', levels: [2, 3, 4, 5] }]);
    });

    it('keeps what the new sheet agrees with', () => {
      expect(rebuildLog(log, at(3), '2024')).toMatchObject({
        hitPoints: [8, 6],
        improvements: [],
        picks: [{ level: 3, feature: 'Fighting Style', option: 'Defense' }],
        subclass: { name: 'Champion' },
      });
      expect(rebuildLog(log, at(5), '2024')).toEqual(log);
      // Another subclass named: the log's goes, and Level up reads the sheet's.
      expect(rebuildLog(log, at(5, 'Lamplighter'), '2024')?.subclass).toBeUndefined();
    });

    it('starts again where the sheet is when it has levels gained elsewhere', () => {
      expect(rebuildLog(log, at(8), '2024')).toMatchObject({
        asImported: { level: 8, maxHp: 28 },
        hitPoints: [],
        improvements: [{ level: 4, detail: '+2 str' }],
      });
    });

    it('drops a log for another class or edition', () => {
      const wiz = imported(5, { classes: [{ name: 'Wizard', subclass: '', level: 5 }] });
      expect(rebuildLog(log, wiz, '2024')).toBeUndefined();
      expect(rebuildLog(log, at(5), '2014')).toBeUndefined();
      const multi = imported(5, {
        classes: [
          { name: 'Fighter', subclass: '', level: 4 },
          { name: 'Wizard', subclass: '', level: 1 },
        ],
      });
      // Several classes (ADR 0085 item 6): the starting class is kept, and it starts again here.
      expect(rebuildLog(log, multi, '2024')).toMatchObject({
        class: { key: 'fighter' },
        asImported: { level: 5 },
        hitPoints: [],
      });
      expect(rebuildLog(undefined, at(5), '2024')).toBeUndefined();
    });
  });
});

describe('Multiclassing (ADR 0085 item 6)', () => {
  const wizardRef = { kind: 'class' as const, key: 'wizard', name: 'Wizard' };
  const fighterRef = { kind: 'class' as const, key: 'fighter', name: 'Fighter' };
  const multi = (fighterLevel: number, wizardLevel: number) =>
    Sheet.parse({
      classes: [
        { name: 'Fighter', subclass: '', level: fighterLevel },
        { name: 'Wizard', subclass: '', level: wizardLevel },
      ],
      abilities: { str: 17, dex: 13, con: 15, int: 14, wis: 12, cha: 10 },
      maxHp: 30,
    });

  it('adds a first level in a new class: its row, its slots, and the log names it', () => {
    const start = { ...build, hitPoints: [8, 8] };
    const out = levelUpSheet({
      sheet: sheet(3),
      build: start,
      cls: wizard,
      classRef: wizardRef,
      hitPoints: 4,
      definitions: { classes: [fighter, wizard] },
    });
    expect(out.sheet.classes.map((c) => [c.name, c.level])).toEqual([
      ['Fighter', 3],
      ['Wizard', 1],
    ]);
    // The Wizard's own 1st-level slots: the only class that casts.
    expect(out.sheet.slots).toEqual([2]);
    expect(out.sheet.maxHp).toBe(16);
    // The first class that casts brings the ability it casts with; one already set stays.
    const sage = { ...wizard, primaryAbility: 'Intelligence' };
    const first = (over: Partial<Sheet> = {}) =>
      levelUpSheet({
        sheet: { ...sheet(3), ...over },
        build: start,
        cls: sage,
        classRef: wizardRef,
        hitPoints: 4,
        definitions: { classes: [fighter, sage] },
      }).sheet.spellcastingAbility;
    expect(first()).toBe('int');
    expect(first({ spellcastingAbility: 'wis' })).toBe('wis');
    expect(out.build).toMatchObject({
      class: fighterRef,
      classes: [{ class: wizardRef }],
      levelClasses: ['fighter', 'fighter', 'wizard'],
      hitPoints: [8, 8, 4],
    });
  });

  it('levels any of its classes, keeping picks at the character level', () => {
    const log: CharacterBuild = {
      ...build,
      hitPoints: [8, 8, 4],
      classes: [{ class: wizardRef }],
      levelClasses: ['fighter', 'fighter', 'wizard'],
    };
    const out = levelUpSheet({
      sheet: multi(3, 1),
      build: log,
      cls: fighter,
      classRef: fighterRef,
      hitPoints: 8,
      improvement: { kind: 'plus2', ability: 'int' },
      definitions: { classes: [fighter, wizard] },
    });
    expect(out.sheet.classes.map((c) => c.level)).toEqual([4, 1]);
    expect(out.sheet.features.map((f) => f.from)).toEqual([]);
    expect(out.build.improvements).toEqual([{ level: 5, detail: '+2 int' }]);
    expect(out.build.levelClasses).toEqual(['fighter', 'fighter', 'wizard', 'fighter']);
  });

  it('starts a log from a sheet with several classes, and follows it while they stay', () => {
    const log = logFromSheet(multi(3, 2), '2024', fighterRef, undefined, [{ class: wizardRef }]);
    expect(log).toMatchObject({
      class: fighterRef,
      classes: [{ class: wizardRef }],
      asImported: { level: 5, maxHp: 30 },
    });
    expect(currentLog(multi(3, 2), log)).toBe(log);
    // The Wizard taken off by hand: the log no longer fits.
    expect(currentLog(sheet(3), log)).toBeUndefined();
  });

  it('names the levels Update from PDF would replace, class by class', () => {
    const log: CharacterBuild = {
      ...logFromSheet(multi(3, 1), '2024', fighterRef, undefined, [{ class: wizardRef }]),
      hitPoints: [4, 8],
      levelClasses: ['wizard', 'fighter'],
    };
    expect(levelsReplaced(multi(4, 2), log, multi(3, 1))).toEqual([
      { name: 'Fighter', levels: [4] },
      { name: 'Wizard', levels: [2] },
    ]);
    expect(levelsReplaced(multi(4, 2), log, multi(4, 1))).toEqual([
      { name: 'Wizard', levels: [2] },
    ]);
  });
});

describe('what a short rest gives back after a level (Pact Magic)', () => {
  const warlock: ClassOption = {
    ...fighter,
    key: 'warlock',
    name: 'Warlock',
    hitDie: 8,
    casterType: 'PACT',
    // One slot at 1st level, two from 2nd; 2nd-level slots from 3rd.
    column: (name, level) =>
      name === 'Spell Slots'
        ? level >= 2
          ? '2'
          : '1'
        : name === 'Slot Level' && level >= 3
          ? '2nd'
          : '',
  };
  const paladin: ClassOption = { ...fighter, key: 'paladin', name: 'Paladin', casterType: 'HALF' };
  const ref = (c: ClassOption) => ({ kind: 'class' as const, key: c.key, name: c.name });
  const definitions = { classes: [fighter, wizard, warlock, paladin] };
  const startedAs = (c: ClassOption, edition: '2024' | '2014' = '2024'): CharacterBuild => ({
    ...build,
    edition,
    class: ref(c),
  });
  const of = (rows: Array<[ClassOption, number]>, extra: Record<string, unknown> = {}) =>
    Sheet.parse({
      classes: rows.map(([c, level]) => ({ name: c.name, subclass: '', level })),
      abilities: { str: 13, dex: 13, con: 13, int: 13, wis: 13, cha: 13 },
      maxHp: 20,
      ...extra,
    });
  const level = (
    sheet: Sheet,
    cls: ClassOption,
    log: CharacterBuild,
    more: Partial<Parameters<typeof levelUpSheet>[0]> = {},
  ) =>
    levelUpSheet({ sheet, build: log, cls, classRef: ref(cls), hitPoints: 5, definitions, ...more })
      .sheet;
  const rest = (s: Sheet) => [s.slots, s.slotsOnShortRest, s.pactSlots];

  it('started in a Pact Magic class, then another caster: only the pact slots', () => {
    for (const edition of ['2024', '2014'] as const) {
      const start = of([[warlock, 3]], { slots: [0, 2], slotsOnShortRest: true });
      const out = level(start, wizard, startedAs(warlock, edition));
      expect(rest(out)).toEqual([[2, 2], undefined, { level: 2, count: 2 }]);
      // A short rest after it: the Wizard's slots stay spent.
      expect(shortRest({ ...out, slotsUsed: [2, 1] }).sheet.slotsUsed).toEqual([2, 0]);
      // The next Wizard level keeps it so.
      expect(rest(level(out, wizard, startedAs(warlock, edition)))).toEqual([
        [3, 2],
        undefined,
        { level: 2, count: 2 },
      ]);
    }
  });

  it('started as another caster, then a Pact Magic class: the pact slots at their level', () => {
    for (const edition of ['2024', '2014'] as const) {
      const log = startedAs(wizard, edition);
      const one = level(of([[wizard, 3]], { slots: [4, 2] }), warlock, log);
      expect(rest(one)).toEqual([[5, 2], undefined, { level: 1, count: 1 }]);
      const two = level(one, warlock, log);
      expect(rest(two)).toEqual([[6, 2], undefined, { level: 1, count: 2 }]);
      const three = level(two, warlock, log);
      expect(rest(three)).toEqual([[4, 4], undefined, { level: 2, count: 2 }]);
      expect(shortRest({ ...three, slotsUsed: [4, 3] }).sheet.slotsUsed).toEqual([4, 1]);
    }
  });

  it('a Pact Magic class as the only caster: every slot, and no pact part', () => {
    for (const edition of ['2024', '2014'] as const) {
      // Alone, on a sheet made by hand that never had the switch set.
      const alone = level(of([[warlock, 2]], { slots: [2] }), warlock, startedAs(warlock, edition));
      expect(rest(alone)).toEqual([[0, 2], true, undefined]);
      // Beside a class that casts nothing, whichever came first.
      const added = level(of([[fighter, 3]]), warlock, startedAs(fighter, edition));
      expect(rest(added)).toEqual([[1], true, undefined]);
      const beside = level(
        of(
          [
            [warlock, 3],
            [fighter, 1],
          ],
          { slots: [0, 2], slotsOnShortRest: true },
        ),
        fighter,
        startedAs(warlock, edition),
      );
      expect(rest(beside)).toEqual([[0, 2], true, undefined]);
    }
    // The other caster has no slots yet (a 2014 half caster at 1st level): still every slot.
    const start = of([[warlock, 3]], { slots: [0, 2], slotsOnShortRest: true });
    expect(rest(level(start, paladin, startedAs(warlock, '2014')))).toEqual([
      [0, 2],
      true,
      undefined,
    ]);
    expect(rest(level(start, paladin, startedAs(warlock, '2024')))).toEqual([
      [2, 2],
      undefined,
      { level: 2, count: 2 },
    ]);
    // Once the other caster is gone from the slots' reckoning there is no pact part to keep.
    const stale = of([[warlock, 2]], { slots: [2], pactSlots: { level: 1, count: 2 } });
    expect(rest(level(stale, warlock, startedAs(warlock)))).toEqual([[0, 2], true, undefined]);
  });

  it('no Pact Magic class: no pact part, and the switch stays as the player set it', () => {
    for (const edition of ['2024', '2014'] as const) {
      const log = startedAs(wizard, edition);
      expect(rest(level(of([[wizard, 1]], { slots: [2] }), wizard, log))).toEqual([
        [3],
        undefined,
        undefined,
      ]);
      // Ticked by hand, and a pact part left from classes the sheet no longer has.
      const ticked = of([[wizard, 1]], {
        slots: [2],
        slotsOnShortRest: true,
        pactSlots: { level: 1, count: 1 },
      });
      expect(rest(level(ticked, wizard, log))).toEqual([[3], true, undefined]);
      const unticked = of(
        [
          [fighter, 2],
          [wizard, 1],
        ],
        { slots: [2], slotsOnShortRest: false },
      );
      expect(rest(level(unticked, wizard, startedAs(fighter, edition)))).toEqual([
        [3],
        false,
        undefined,
      ]);
    }
  });

  it('leaves both alone where it leaves the sheet’s slots alone', () => {
    const byHand = { slots: [3, 1], slotsOnShortRest: true, pactSlots: { level: 2, count: 1 } };
    // Slots the rules do not give: typed by hand on a Fighter.
    const typed = level(of([[fighter, 3]], byHand), fighter, startedAs(fighter));
    expect(rest(typed)).toEqual([[3, 1], true, { level: 2, count: 1 }]);
    // One of several classes has no definition, though another is a Pact Magic class.
    const unknown = Sheet.parse({
      ...of([[warlock, 3]], byHand),
      classes: [
        { name: 'Warlock', subclass: '', level: 3 },
        { name: 'Lamplighter', subclass: '', level: 2 },
      ],
    });
    expect(rest(level(unknown, warlock, startedAs(warlock)))).toEqual([
      [3, 1],
      true,
      { level: 2, count: 1 },
    ]);
  });
});

describe('classes that cast outside the multiclass rules', () => {
  const warlock: ClassOption = {
    ...fighter,
    key: 'warlock',
    name: 'Warlock',
    casterType: 'PACT',
    column: (name, level) =>
      name === 'Spell Slots'
        ? level >= 2
          ? '2'
          : '1'
        : name === 'Slot Level' && level >= 3
          ? '2nd'
          : '',
  };
  // A third caster's table from a book: nothing before 3rd level, then two 1st-level slots,
  // three from 4th and a 2nd-level pair from 7th.
  const third = (level: number) => (level < 3 ? [] : level < 4 ? [2] : level < 7 ? [3] : [4, 2]);
  const copperWard: SubclassOption = {
    key: 'copperward',
    name: 'Copper Ward',
    of: 'Fighter',
    features: () => [],
    slots: third,
  };
  // A book class whose own table casts at a third of the rate, read as a half caster.
  const lamplighter: ClassOption = {
    ...fighter,
    key: 'lamplighter',
    name: 'Lamplighter',
    casterType: 'HALF',
    slots: third,
  };
  // A book class whose own table is the SRD's full caster table.
  const scholar: ClassOption = {
    ...wizard,
    key: 'scholar',
    name: 'Scholar',
    slots: (level) => spellSlots({ casterType: 'FULL', column: () => '' }, level),
  };
  const ref = (c: ClassOption) => ({ kind: 'class' as const, key: c.key, name: c.name });
  const definitions = {
    classes: [fighter, wizard, warlock, lamplighter, scholar],
    subclasses: [copperWard],
  };
  const startedAs = (c: ClassOption, edition: '2024' | '2014'): CharacterBuild => ({
    ...build,
    edition,
    class: ref(c),
  });
  const of = (rows: Array<[ClassOption, number, string?]>, extra: Record<string, unknown> = {}) =>
    Sheet.parse({
      classes: rows.map(([c, level, subclass]) => ({
        name: c.name,
        subclass: subclass ?? '',
        level,
      })),
      abilities: { str: 13, dex: 13, con: 13, int: 13, wis: 13, cha: 13 },
      maxHp: 20,
      ...extra,
    });
  const choices = (sheet: Sheet, cls: ClassOption, log: CharacterBuild) => ({
    sheet,
    build: log,
    cls,
    classRef: ref(cls),
    hitPoints: 5,
    definitions,
  });
  const rest = (s: Sheet) => [s.slots, s.slotsOnShortRest, s.pactSlots];
  const byHand = { slots: [3, 1], slotsOnShortRest: false, pactSlots: { level: 2, count: 1 } };

  it('leaves the slots beside a subclass that casts from its own table, and says why', () => {
    for (const edition of ['2024', '2014'] as const) {
      const start = of(
        [
          [fighter, 3, 'Copper Ward'],
          [wizard, 2],
        ],
        byHand,
      );
      const log = startedAs(fighter, edition);
      expect(levelUpSlotsByHand(choices(start, wizard, log))).toEqual([
        { name: 'Fighter', by: 'subclass' },
      ]);
      expect(rest(levelUpSheet(choices(start, wizard, log)).sheet)).toEqual([
        [3, 1],
        false,
        { level: 2, count: 1 },
      ]);
      // Levelling the casting class itself, with its subclass passed in.
      const fighterUp = {
        ...choices(start, fighter, log),
        subclass: {
          option: copperWard,
          ref: { kind: 'class' as const, key: 'copperward', name: 'Copper Ward' },
        },
      };
      expect(levelUpSlotsByHand(fighterUp)).toEqual([{ name: 'Fighter', by: 'subclass' }]);
      expect(levelUpSheet(fighterUp).sheet.slots).toEqual([3, 1]);
    }
    // Before the subclass's table gives a slot, the Wizard's slots are worked out as usual.
    const early = of(
      [
        [fighter, 2, 'Copper Ward'],
        [wizard, 2],
      ],
      { slots: [3] },
    );
    expect(levelUpSlotsByHand(choices(early, wizard, startedAs(fighter, '2024')))).toEqual([]);
    expect(levelUpSheet(choices(early, wizard, startedAs(fighter, '2024'))).sheet.slots).toEqual([
      4, 2,
    ]);
  });

  it('leaves the slots beside a book class whose own table is not the SRD’s', () => {
    for (const edition of ['2024', '2014'] as const) {
      const start = of(
        [
          [lamplighter, 3],
          [wizard, 2],
        ],
        byHand,
      );
      const log = startedAs(lamplighter, edition);
      expect(levelUpSlotsByHand(choices(start, wizard, log))).toEqual([
        { name: 'Lamplighter', by: 'book' },
      ]);
      expect(rest(levelUpSheet(choices(start, wizard, log)).sheet)).toEqual([
        [3, 1],
        false,
        { level: 2, count: 1 },
      ]);
    }
  });

  it('counts a book class whose own table is the SRD’s as the SRD does', () => {
    for (const edition of ['2024', '2014'] as const) {
      // Scholar 2 / Wizard 1, then Wizard 2: four full caster levels.
      const start = of(
        [
          [scholar, 2],
          [wizard, 1],
        ],
        { slots: [4, 2] },
      );
      const log = startedAs(scholar, edition);
      expect(levelUpSlotsByHand(choices(start, wizard, log))).toEqual([]);
      expect(levelUpSheet(choices(start, wizard, log)).sheet.slots).toEqual([4, 3]);
    }
  });

  it('stands back beside a Pact Magic class too: slots, switch and pact part as they are', () => {
    for (const edition of ['2024', '2014'] as const) {
      const start = of(
        [
          [warlock, 3],
          [fighter, 3, 'Copper Ward'],
        ],
        { slots: [2, 2], pactSlots: { level: 2, count: 2 } },
      );
      const log = startedAs(warlock, edition);
      expect(levelUpSlotsByHand(choices(start, warlock, log))).toEqual([
        { name: 'Fighter', by: 'subclass' },
      ]);
      expect(rest(levelUpSheet(choices(start, warlock, log)).sheet)).toEqual([
        [2, 2],
        undefined,
        { level: 2, count: 2 },
      ]);
    }
  });

  it('works the slots out when that class is the only one that casts', () => {
    for (const edition of ['2024', '2014'] as const) {
      // Lamplighter 3 / Fighter 3, then Lamplighter 4: the Lamplighter's own table.
      const start = of(
        [
          [lamplighter, 3],
          [fighter, 3],
        ],
        { slots: [2] },
      );
      const log = startedAs(lamplighter, edition);
      expect(levelUpSlotsByHand(choices(start, lamplighter, log))).toEqual([]);
      expect(levelUpSheet(choices(start, lamplighter, log)).sheet.slots).toEqual([3]);
    }
  });

  it('says nothing for one class, or where a class has no definition', () => {
    const alone = of([[fighter, 3, 'Copper Ward']], { slots: [2] });
    const log = startedAs(fighter, '2024');
    expect(levelUpSlotsByHand(choices(alone, fighter, log))).toEqual([]);
    expect(
      levelUpSheet({
        ...choices(alone, fighter, log),
        subclass: {
          option: copperWard,
          ref: { kind: 'class', key: 'copperward', name: 'Copper Ward' },
        },
      }).sheet.slots,
    ).toEqual([3]);
    const unknown = Sheet.parse({
      ...of([[fighter, 3, 'Copper Ward']], { slots: [2] }),
      classes: [
        { name: 'Fighter', subclass: 'Copper Ward', level: 3 },
        { name: 'Tinkerer', subclass: '', level: 2 },
      ],
    });
    expect(levelUpSlotsByHand(choices(unknown, fighter, log))).toEqual([]);
  });
});

describe('max HP from the hit point log (ADR 0085 item 4c)', () => {
  it('starts a log from a typed sheet and adds the level’s die', () => {
    // Fighter 3 with max HP 12, Con 15 (+2): the log keeps 12 for levels 1 to 3, less 2 × 3.
    const out = levelUpSheet({ sheet: sheet(3), build, cls: fighter, hitPoints: 8, roll: 6 });
    expect(out.sheet.hpLog).toEqual({ base: { levels: 3, hp: 6 }, rolls: [6] });
    expect(out.sheet.maxHp).toBe(20);
  });

  it('works the die back from the hit points when no roll is given', () => {
    const out = levelUpSheet({ sheet: sheet(3), build, cls: fighter, hitPoints: 9 });
    expect(out.sheet.hpLog?.rolls).toEqual([7]);
    expect(out.sheet.maxHp).toBe(21);
  });

  it('adds to a log already there, and keeps a max HP set by hand', () => {
    const logged = Sheet.parse({ ...sheet(1), maxHp: 12, hpLog: { rolls: [10] } });
    const out = levelUpSheet({ sheet: logged, build, cls: fighter, hitPoints: 8, roll: 6 });
    expect(out.sheet.hpLog).toEqual({ rolls: [10, 6] });
    expect(out.sheet.maxHp).toBe(20);
    const byHand = Sheet.parse({ ...logged, overrides: { maxHp: 30 } });
    const kept = levelUpSheet({ sheet: byHand, build, cls: fighter, hitPoints: 8, roll: 6 });
    expect(kept.sheet.maxHp).toBe(30);
    expect(kept.sheet.overrides?.maxHp).toBe(30);
  });
});

describe('a feature two classes give (rules-character#3)', () => {
  const ref = (key: string, name: string) => ({ kind: 'class' as const, key, name });
  const steps = (level: number, table: [number, number][]) =>
    table.filter(([from]) => level >= from).at(-1)?.[1] ?? 0;
  const cleric: ClassOption = {
    ...wizard,
    key: 'cleric',
    name: 'Cleric',
    hitDie: 8,
    features: (level) =>
      ({
        1: [{ name: 'Spellcasting', text: 'You cast cleric spells.' }],
        2: [{ name: 'Channel Divinity', text: 'You can use this class’s Channel Divinity twice.' }],
      })[level] ?? [],
    uses: (level) =>
      level >= 2
        ? [
            {
              name: 'Channel Divinity',
              max: steps(level, [
                [2, 2],
                [6, 3],
              ]),
              reset: 'long',
            },
          ]
        : [],
  };
  const paladin: ClassOption = {
    ...fighter,
    key: 'paladin',
    name: 'Paladin',
    casterType: 'HALF',
    features: (level) =>
      ({
        1: [{ name: 'Spellcasting', text: 'You cast paladin spells.' }],
        3: [{ name: 'Channel Divinity', text: 'Divine Sense, and this class’s two uses.' }],
        5: [{ name: 'Extra Attack', text: 'You attack twice.' }],
      })[level] ?? [],
    uses: (level) => (level >= 3 ? [{ name: 'Channel Divinity', max: 2, reset: 'long' }] : []),
  };
  const clericPaladin = (clericLevel: number, paladinLevel: number) =>
    Sheet.parse({
      classes: [
        { name: 'Cleric', level: clericLevel },
        { name: 'Paladin', level: paladinLevel },
      ],
      abilities: { str: 15, dex: 10, con: 14, int: 8, wis: 15, cha: 13 },
      maxHp: 50,
      features: [
        { id: 's', name: 'Spellcasting', from: 'Cleric 1', text: 'You cast cleric spells.' },
        {
          id: 'cd',
          name: 'Channel Divinity',
          from: 'Cleric 2',
          text: 'You can use this class’s Channel Divinity twice.',
          uses: { max: 3, used: 1, reset: 'long' },
        },
        { id: 'ps', name: 'Spellcasting', from: 'Paladin 1', text: 'You cast paladin spells.' },
      ],
    });
  const levelPaladin = (edition: '2014' | '2024', sheet: Sheet) =>
    levelUpSheet({
      sheet,
      build: {
        ...build,
        edition,
        class: ref('cleric', 'Cleric'),
        classes: [{ class: ref('paladin', 'Paladin') }],
        hitPoints: Array(sheet.classes.reduce((n, c) => n + c.level, 0)).fill(6),
      },
      cls: paladin,
      classRef: ref('paladin', 'Paladin'),
      hitPoints: 6,
      definitions: { classes: [cleric, paladin] },
    }).sheet;
  const rows = (s: Sheet, name: string) =>
    s.features.filter((f) => f.name === name).map((f) => [f.from, f.uses?.max, f.uses?.used]);

  it('2024: each class has its own Channel Divinity row and uses', () => {
    const out = levelPaladin('2024', clericPaladin(6, 2));
    expect(rows(out, 'Channel Divinity')).toEqual([
      ['Cleric 2', 3, 1],
      ['Paladin 3', 2, 0],
    ]);
    // The next Cleric level leaves the Paladin's alone.
    const next = levelUpSheet({
      sheet: { ...out, classes: [{ ...out.classes[0]!, level: 6 }, out.classes[1]!] },
      build: { ...build, class: ref('cleric', 'Cleric'), hitPoints: Array(9).fill(6) },
      cls: cleric,
      classRef: ref('cleric', 'Cleric'),
      hitPoints: 6,
      definitions: { classes: [cleric, paladin] },
    }).sheet;
    expect(rows(next, 'Channel Divinity')).toEqual([
      ['Cleric 2', 3, 1],
      ['Paladin 3', 2, 0],
    ]);
  });

  it('2014: one shared row, at the larger count, never lowered by the other class', () => {
    const out = levelPaladin('2014', clericPaladin(6, 2));
    expect(rows(out, 'Channel Divinity')).toEqual([['Cleric 2', 3, 1]]);
  });

  it('adds a second class’s Spellcasting, but never a second Extra Attack', () => {
    const sheet = clericPaladin(6, 4);
    const withAttack = {
      ...sheet,
      features: [
        ...sheet.features,
        { id: 'ea', name: 'Extra Attack', from: 'Fighter 5', text: 'You attack twice.' },
      ],
      classes: [...sheet.classes, { name: 'Fighter', level: 5, subclass: '' }],
    } as Sheet;
    for (const edition of ['2014', '2024'] as const) {
      const out = levelPaladin(edition, withAttack);
      expect(rows(out, 'Extra Attack')).toHaveLength(1);
      expect(out.features.filter((f) => f.name === 'Spellcasting').map((f) => f.from)).toEqual([
        'Cleric 1',
        'Paladin 1',
      ]);
    }
    // A first Wizard level adds the Wizard's Spellcasting beside the Cleric's.
    const wizardCaster: ClassOption = {
      ...wizard,
      features: (level) =>
        level === 1 ? [{ name: 'Spellcasting', text: 'You cast wizard spells.' }] : [],
    };
    const out = levelUpSheet({
      sheet: clericPaladin(6, 2),
      build: { ...build, class: ref('cleric', 'Cleric'), hitPoints: Array(8).fill(6) },
      cls: wizardCaster,
      classRef: ref('wizard', 'Wizard'),
      hitPoints: 4,
      definitions: { classes: [cleric, paladin, wizardCaster] },
    }).sheet;
    expect(out.features.filter((f) => f.name === 'Spellcasting').map((f) => f.from)).toEqual([
      'Cleric 1',
      'Paladin 1',
      'Wizard 1',
    ]);
  });
});

describe('replacing picks at Level up (BUILDER.md)', () => {
  it('replaces one option of a feature at each level, the first given', () => {
    const option = (name: string) => ({ name, text: `${name}.` });
    const swaps = [
      { feature: 'Eldritch Invocations', from: 'Armor of Shadows', to: option('Agonizing Blast') },
      { feature: 'Eldritch Invocations', from: 'Mask of Many Faces', to: option('Misty Visions') },
      { feature: 'Metamagic', from: 'Careful Spell', to: option('Quickened Spell') },
    ];
    expect(oneSwapPerFeature(swaps).map((s) => s.from)).toEqual([
      'Armor of Shadows',
      'Careful Spell',
    ]);
  });
});
