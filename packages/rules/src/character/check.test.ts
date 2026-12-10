import { describe, expect, it } from 'vitest';
import { Sheet, type CharacterBuild } from '@trifold/schema';
import {
  autoApprove,
  checkSheet,
  reviewFindings,
  withAnswer,
  MAX_APPROVALS,
  type Finding,
} from './check';
import {
  spellSlots,
  type ClassDefinitions,
  type ClassOption,
  type SubclassOption,
} from './definitions';
import { deriveSheet } from './derive';

/** Class definitions as the SRD 5.2.1 writes them (feature names only; one SRD typo kept). */
const byLevel =
  (table: Record<number, string[]>) =>
  (level: number): Array<{ name: string; text: string }> =>
    (table[level] ?? []).map((name) => ({ name, text: '' }));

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
  features: byLevel({
    1: ['Fighting Style', 'Second Wind', 'Weapon Mastery'],
    2: ['Action Surge', 'Tactical Mind'],
    3: ['Fighter Subclass'],
    4: ['Ability Score Improvement'],
    5: ['Extra Attack', 'Tactical Shift'],
    13: ['Studdied Attacks'],
  }),
};
const wizard: ClassOption = {
  ...fighter,
  key: 'wizard',
  name: 'Wizard',
  hitDie: 6,
  saves: ['int', 'wis'],
  casterType: 'FULL',
  features: byLevel({ 1: ['Arcane Recovery', 'Ritual Adept', 'Spellcasting'], 2: ['Scholar'] }),
};
const paladin: ClassOption = {
  ...fighter,
  key: 'paladin',
  name: 'Paladin',
  saves: ['wis', 'cha'],
  casterType: 'HALF',
  features: byLevel({ 1: ['Lay on Hands'], 2: ['Divine Smite'] }),
};
const champion: SubclassOption = {
  key: 'champion',
  name: 'Champion',
  of: 'Fighter',
  features: byLevel({ 3: ['Improved Critical', 'Remarkable Athlete'] }),
};
const defs: ClassDefinitions = { classes: [fighter, wizard, paladin], subclasses: [champion] };

const feature = (name: string, text = '') => ({ name, text });
const FIGHTER_3 = [
  feature('Fighting Style: Defense'),
  feature('Second Wind (1/Short Rest)'),
  feature('Weapon Mastery'),
  feature('Action Surge'),
  feature('Tactical Mind'),
  feature('Improved Critical'),
  feature('Remarkable Athlete'),
];

const sheet = (over: Record<string, unknown>) =>
  Sheet.parse({
    classes: [{ name: 'Fighter', subclass: 'Champion', level: 3 }],
    abilities: { str: 16, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
    maxHp: 28,
    saves: ['str', 'con'],
    ...over,
    features: ((over['features'] as Array<{ name: string; text: string }>) ?? FIGHTER_3).map(
      (f, i) => ({ id: `f${i}`, ...f }),
    ),
  });

const kinds = (s: Sheet, edition: '2024' | '2014' = '2024') =>
  checkSheet(s, defs, edition).map((f) => f.kind);

describe('the rules check (ADR 0085)', () => {
  it('finds nothing on a sheet its class rules give', () => {
    expect(checkSheet(sheet({}), defs, '2024')).toEqual([]);
  });

  it('checks max HP against every level’s die, with Constitution', () => {
    // Fighter 3, Con +2: at most 3 × 12 = 36; at least 12 + 2 × 3 = 18.
    expect(kinds(sheet({ maxHp: 36 }))).toEqual([]);
    const high = checkSheet(sheet({ maxHp: 40 }), defs, '2024');
    expect(high).toEqual([
      expect.objectContaining({
        kind: 'hitPoints',
        about: 'Max HP 40',
        rules: 'A Fighter 3 with Constitution +2 has at most 36.',
        outside: true,
        target: { type: 'maxHp' },
      }),
    ]);
    expect(checkSheet(sheet({ maxHp: 17 }), defs, '2024')[0]?.rules).toBe(
      'A Fighter 3 with Constitution +2 has at least 18.',
    );
    // A feature whose text adds twice the level allows two more a level.
    const hardy = sheet({
      maxHp: 42,
      features: [
        ...FIGHTER_3,
        feature('Hardy', 'Your hit point maximum increases by twice your level.'),
      ],
    });
    expect(kinds(hardy)).toEqual([]);
    const dwarf = sheet({
      maxHp: 39,
      features: [
        ...FIGHTER_3,
        feature(
          'Dwarven Toughness',
          'Your Hit Point maximum increases by 1, and it increases by 1 again whenever you gain a level.',
        ),
      ],
    });
    expect(kinds(dwarf)).toEqual([]);
  });

  it('allows the hit points Trifold works out from features itself', () => {
    // Every die at its maximum, and each feature max HP is worked out from, in a hit point log.
    const worked = sheet({
      hpLog: { rolls: [10, 10, 10] },
      features: [
        ...FIGHTER_3,
        feature('Hardy', 'Your hit point maximum increases by twice your level.'),
        feature('Dwarven Toughness'),
        feature('Draconic Resilience'),
      ],
    });
    // 3 × 12 from the dice and Constitution, then 6, 3 and 3 from the features.
    expect(deriveSheet(worked).maxHp.value).toBe(48);
    expect(kinds(worked)).toEqual([]);
  });

  it('checks saves against the first class, allowing ones a feature gives', () => {
    const wis = checkSheet(sheet({ saves: ['str', 'con', 'wis'] }), defs, '2024');
    expect(wis).toEqual([
      expect.objectContaining({
        id: 'save.wis',
        about: 'Wisdom save',
        rules: 'Proficiency a Fighter does not give: its saves are Strength and Constitution.',
        target: { type: 'save', ability: 'wis' },
      }),
    ]);
    const noCon = checkSheet(sheet({ saves: ['str'] }), defs, '2024');
    expect(noCon.map((f) => f.id)).toEqual(['save-missing.con']);
    expect(noCon[0]?.rules).toBe(
      'Not proficient, though every Fighter is: its saves are Strength and Constitution.',
    );
    // A feature that names the saves, or lets the player pick one.
    const slippery = sheet({
      saves: ['str', 'con', 'wis', 'cha'],
      features: [
        ...FIGHTER_3,
        feature('Slippery Mind', 'You gain proficiency in Wisdom and Charisma saving throws.'),
      ],
    });
    expect(kinds(slippery)).toEqual([]);
    const steady = sheet({
      saves: ['str', 'con', 'dex'],
      features: [
        ...FIGHTER_3,
        feature('Steady', 'You gain proficiency in one saving throw of your choice.'),
      ],
    });
    expect(kinds(steady)).toEqual([]);
  });

  it('takes saves and 1st-level hit points from the class the build log started in', () => {
    // A Wizard 1 / Fighter 3 sheet that lists the Wizard first, started as a Fighter.
    const multi = sheet({
      classes: [
        { name: 'Wizard', level: 1 },
        { name: 'Fighter', subclass: 'Champion', level: 3 },
      ],
      maxHp: 20,
      saves: ['str', 'con'],
      features: [
        ...FIGHTER_3,
        feature('Arcane Recovery'),
        feature('Ritual Adept'),
        feature('Spellcasting'),
      ],
    });
    const build: CharacterBuild = {
      edition: '2024',
      class: { kind: 'class', key: 'fighter', name: 'Fighter' },
      classes: [{ class: { kind: 'class', key: 'wizard', name: 'Wizard' } }],
      size: 'Medium',
      classSkills: [],
      hitPoints: [10, 6, 6, 4],
      improvements: [],
    };
    const found = (b?: CharacterBuild) =>
      checkSheet(multi, defs, '2024', b).filter((f) => f.kind === 'save' || f.kind === 'hitPoints');
    // Started as a Fighter: its saves, and at least 12 at 1st level then 1 + 2 a level, so 21.
    expect(found(build)).toEqual([
      expect.objectContaining({ id: 'hp.20.21', rules: expect.stringContaining('at least 21') }),
    ]);
    // With no log the first row is the starting class: Wizard saves, and at least 8 + 3 × 3 = 17.
    expect(found().map((f) => f.id)).toEqual([
      'save.str',
      'save.con',
      'save-missing.int',
      'save-missing.wis',
    ]);
  });

  it('checks a single caster’s slots, by edition, and leaves others alone', () => {
    const wiz = (level: number, slots: number[]) =>
      sheet({
        classes: [{ name: 'Wizard', level }],
        saves: ['int', 'wis'],
        maxHp: 6 + (level - 1) * 4,
        slots,
        features: [feature('Arcane Recovery'), feature('Ritual Adept'), feature('Scholar')],
      });
    expect(kinds(wiz(3, [4, 2]))).toEqual([]);
    const off = checkSheet(wiz(3, [4, 3]), defs, '2024');
    expect(off).toEqual([
      expect.objectContaining({
        kind: 'slots',
        rules: 'A Wizard 3 has 4 1st, 2 2nd; the sheet has 4 1st, 3 2nd.',
        target: { type: 'slots' },
      }),
    ]);
    // A Fighter with slots (a subclass or an item gives them) is not checked.
    expect(kinds(sheet({ slots: [2] }))).toEqual([]);
    // 2014 half casters have no slots at 1st level; 2024 ones have two.
    const pal = (slots: number[]) =>
      sheet({
        classes: [{ name: 'Paladin', level: 1 }],
        saves: ['wis', 'cha'],
        maxHp: 12,
        slots,
        features: [feature('Lay on Hands')],
      });
    expect(kinds(pal([]), '2014')).toEqual([]);
    expect(kinds(pal([2]), '2024')).toEqual([]);
    expect(kinds(pal([]), '2024')).toEqual(['slots']);
  });

  it('checks several classes’ slots by the multiclass rules (ADR 0085 item 6)', () => {
    const multi = (slots: number[]) =>
      sheet({
        classes: [
          { name: 'Wizard', level: 3 },
          { name: 'Paladin', level: 3 },
        ],
        saves: ['int', 'wis'],
        slots,
      });
    const slotFindings = (s: Sheet, edition: '2024' | '2014') =>
      checkSheet(s, defs, edition).filter((f) => f.kind === 'slots');
    // Wizard 3 + half of Paladin 3: 5th level in 2024 (rounded up), 4th in 2014.
    expect(slotFindings(multi([4, 3, 2]), '2024')).toEqual([]);
    expect(slotFindings(multi([4, 3]), '2014')).toEqual([]);
    expect(slotFindings(multi([4, 3]), '2024')).toEqual([
      expect.objectContaining({
        rules: 'A Wizard 3 / Paladin 3 has 4 1st, 3 2nd, 2 3rd; the sheet has 4 1st, 3 2nd.',
      }),
    ]);
  });

  it('does not check several classes’ slots when one casts outside the multiclass rules', () => {
    const third = (level: number) => (level < 3 ? [] : level < 4 ? [2] : level < 7 ? [3] : [4, 2]);
    const copperWard: SubclassOption = {
      key: 'copperward',
      name: 'Copper Ward',
      of: 'Fighter',
      features: byLevel({}),
      slots: third,
    };
    const lamplighter: ClassOption = {
      ...fighter,
      key: 'lamplighter',
      name: 'Lamplighter',
      casterType: 'HALF',
      slots: third,
    };
    const scholar: ClassOption = {
      ...wizard,
      key: 'scholar',
      name: 'Scholar',
      slots: (level) => spellSlots({ casterType: 'FULL', column: () => '' }, level),
    };
    const more: ClassDefinitions = {
      classes: [fighter, wizard, paladin, lamplighter, scholar],
      subclasses: [champion, copperWard],
    };
    const slotFindings = (classes: unknown[], slots: number[], edition: '2024' | '2014') =>
      checkSheet(sheet({ classes, slots }), more, edition).filter((f) => f.kind === 'slots');
    const note = (rules: string) => [
      { id: 'slots.byHand', kind: 'slots', about: 'Spell slots', rules, outside: false },
    ];
    for (const edition of ['2024', '2014'] as const) {
      expect(
        slotFindings(
          [
            { name: 'Fighter', subclass: 'Copper Ward', level: 3 },
            { name: 'Wizard', level: 3 },
          ],
          [1],
          edition,
        ),
      ).toEqual(
        note(
          'Not checked: Fighter’s spells come from its subclass’s own table, which the multiclass rules don’t cover. Set them from your book.',
        ),
      );
      expect(
        slotFindings(
          [
            { name: 'Lamplighter', level: 3 },
            { name: 'Wizard', level: 3 },
          ],
          [9],
          edition,
        ),
      ).toEqual(
        note(
          'Not checked: Lamplighter’s spells follow its book’s own table, which the multiclass rules don’t cover. Set them from your book.',
        ),
      );
      // A book's table that is the SRD's is checked as the SRD's: Scholar 2 + Wizard 2 is [4, 3].
      const scholarRows = [
        { name: 'Scholar', level: 2 },
        { name: 'Wizard', level: 2 },
      ];
      expect(slotFindings(scholarRows, [4, 3], edition)).toEqual([]);
      expect(slotFindings(scholarRows, [4], edition)).toEqual([
        expect.objectContaining({ outside: true, rules: expect.stringContaining('4 1st, 3 2nd') }),
      ]);
      // Beside a class that casts nothing yet, its table is checked by the rules.
      const besideRows = [
        { name: 'Fighter', subclass: 'Copper Ward', level: 4 },
        { name: 'Lamplighter', level: 2 },
      ];
      expect(slotFindings(besideRows, [3], edition)).toEqual([]);
      expect(slotFindings(besideRows, [2], edition)).toEqual([
        expect.objectContaining({ outside: true, rules: expect.stringContaining('3 1st') }),
      ]);
      // One class: its subclass's own table, checked as before.
      expect(
        slotFindings([{ name: 'Fighter', subclass: 'Copper Ward', level: 4 }], [2], edition),
      ).toEqual([
        expect.objectContaining({ outside: true, rules: expect.stringContaining('Copper Ward') }),
      ]);
    }
  });

  it('finds a subclass taken before its level', () => {
    const early = checkSheet(
      sheet({
        classes: [{ name: 'Fighter', subclass: 'Champion', level: 2 }],
        maxHp: 20,
        features: FIGHTER_3.slice(0, 5),
      }),
      defs,
      '2024',
    );
    expect(early).toEqual([
      expect.objectContaining({
        kind: 'subclassLevel',
        about: 'Champion',
        rules: 'A Fighter chooses a subclass at level 3; this one is level 2.',
      }),
    ]);
  });

  it('finds features the levels give that the sheet does not list, allowing near misses', () => {
    const missing = checkSheet(
      sheet({ features: FIGHTER_3.filter((f) => f.name !== 'Action Surge') }),
      defs,
      '2024',
    );
    expect(missing).toEqual([
      expect.objectContaining({
        kind: 'missingFeatures',
        about: 'Fighter features',
        rules: 'Not on the sheet: Action Surge. A Fighter 3 has it.',
      }),
    ]);
    // The SRD's "Studdied Attacks" is the sheet's "Studied Attacks".
    const thirteen = sheet({
      classes: [{ name: 'Fighter', subclass: 'Champion', level: 13 }],
      maxHp: 120,
      features: [
        ...FIGHTER_3,
        feature('Extra Attack'),
        feature('Tactical Shift'),
        feature('Studied Attacks'),
      ],
    });
    expect(kinds(thirteen)).toEqual([]);
  });

  it('finds a class feature from a later level', () => {
    const one = checkSheet(
      sheet({
        classes: [{ name: 'Fighter', level: 1 }],
        maxHp: 12,
        features: [...FIGHTER_3.slice(0, 3), feature('Action Surge')],
      }),
      defs,
      '2024',
    );
    expect(one).toEqual([
      expect.objectContaining({
        kind: 'laterFeature',
        about: 'Action Surge',
        rules: 'A Fighter feature from level 2; this Fighter is level 1.',
      }),
    ]);
  });

  it('does not call an SRD 5.1 subclass heading a feature from a later level', () => {
    // The 2014 Fighter names its 3rd-level heading Martial Archetype; a sheet may list it early.
    const fighter2014: ClassOption = {
      ...fighter,
      features: byLevel({ 1: ['Fighting Style', 'Second Wind'], 3: ['Martial Archetype'] }),
    };
    const found = checkSheet(
      sheet({
        classes: [{ name: 'Fighter', level: 1 }],
        maxHp: 12,
        features: [
          feature('Fighting Style: Defense'),
          feature('Second Wind'),
          feature('Martial Archetype'),
        ],
      }),
      { classes: [fighter2014], subclasses: [] },
      '2014',
    );
    expect(found.map((f) => f.kind)).not.toContain('laterFeature');
  });

  it('notes a class it has no definition for, and checks nothing without definitions', () => {
    const tinkerer = sheet({ classes: [{ name: 'Tinkerer', level: 3 }], saves: ['con', 'int'] });
    const found = checkSheet(tinkerer, defs, '2024');
    expect(found).toEqual([
      expect.objectContaining({ id: 'unknown.tinkerer', kind: 'unknownClass', outside: false }),
    ]);
    expect(checkSheet(sheet({ maxHp: 300 }), { classes: [], subclasses: [] }, '2024')).toEqual([]);
  });
});

describe('the GM’s answers to findings (ADR 0086)', () => {
  const f = (id: string, outside = true): Finding => ({
    id,
    kind: 'hitPoints',
    about: id,
    rules: '',
    outside,
  });
  const findings = [f('hp'), f('save.wis'), f('slots'), f('unknown.x', false)];
  const at = '2026-12-04T00:00:00.000Z';

  it('sorts a campaign character’s findings by its GM’s answers, ignoring Keep as is', () => {
    const approvals = [
      { id: 'hp', answer: 'approved' as const, auto: true },
      { id: 'save.wis', answer: 'declined' as const },
    ];
    const r = reviewFindings(findings, { kept: ['slots'], approvals, inCampaign: true });
    expect(r.approved.map((x) => [x.id, x.auto])).toEqual([['hp', true]]);
    expect(r.declined.map((x) => x.id)).toEqual(['save.wis']);
    expect(r.pending.map((x) => x.id)).toEqual(['slots']);
    expect(r.kept).toEqual([]);
    expect(r.notes.map((x) => x.id)).toEqual(['unknown.x']);
  });

  it('lets the player keep findings as they are with no campaign, and ignores answers there', () => {
    const r = reviewFindings(findings, {
      kept: ['slots'],
      approvals: [{ id: 'hp', answer: 'approved' }],
      inCampaign: false,
    });
    expect(r.kept.map((x) => x.id)).toEqual(['slots']);
    expect(r.pending.map((x) => x.id)).toEqual(['hp', 'save.wis']);
    expect(r.approved).toEqual([]);
  });

  it('replaces an answer, and approves automatically only what has none', () => {
    const one = withAnswer(undefined, 'hp', 'approved', at, true);
    expect(withAnswer(one, 'hp', 'declined', at)).toEqual([{ id: 'hp', answer: 'declined', at }]);
    const declined = [{ id: 'hp', answer: 'declined' as const, at }];
    expect(autoApprove(findings, declined, at)).toEqual([
      ...declined,
      { id: 'save.wis', answer: 'approved', auto: true, at },
      { id: 'slots', answer: 'approved', auto: true, at },
    ]);
    expect(autoApprove([f('hp')], declined, at)).toBeNull();
  });

  it('keeps no more than the schema allows, dropping the oldest', () => {
    const full = Array.from({ length: MAX_APPROVALS }, (_, i) => ({
      id: `old.${i}`,
      answer: 'approved' as const,
      at,
    }));
    const next = withAnswer(full, 'hp', 'declined', at);
    expect(next).toHaveLength(MAX_APPROVALS);
    expect(next[0]!.id).toBe('old.1');
    expect(next.at(-1)!.id).toBe('hp');
  });
});

describe('ability score improvements against the build log (ADR 0085 item 4c)', () => {
  const FIGHTER_5 = [
    ...FIGHTER_3,
    feature('Ability Score Improvement'),
    feature('Extra Attack'),
    feature('Tactical Shift'),
  ];
  const fifth = sheet({
    classes: [{ name: 'Fighter', subclass: 'Champion', level: 5 }],
    maxHp: 44,
    features: FIGHTER_5,
  });
  const log = (over: Partial<CharacterBuild>): CharacterBuild => ({
    edition: '2024',
    class: { kind: 'class', key: 'fighter', name: 'Fighter' },
    size: 'Medium',
    classSkills: [],
    hitPoints: [10, 6, 6, 6, 6],
    improvements: [],
    ...over,
  });
  const asi = (b: CharacterBuild) =>
    checkSheet(fifth, defs, '2024', b).filter((f) => f.kind === 'improvements');

  it('finds nothing while the log takes no more than its levels give', () => {
    expect(asi(log({ improvements: [{ level: 4, detail: 'Strength +2' }] }))).toEqual([]);
    expect(asi(log({}))).toEqual([]);
  });

  it('finds one taken at a level that gives none', () => {
    const found = asi(
      log({
        improvements: [
          { level: 4, detail: 'Strength +2' },
          { level: 5, detail: 'Alert' },
        ],
      }),
    );
    expect(found).toEqual([
      expect.objectContaining({
        id: 'asi.2.1',
        about: '2 ability score improvements or feats taken',
        rules: 'The levels in the build log give 1 ability score improvement or feat (Fighter 4).',
        outside: true,
      }),
    ]);
  });

  it('counts only the levels the log adds to an imported sheet', () => {
    // Levels 1 to 3 were the sheet's; the log added 4 and 5.
    const imported = { asImported: { level: 3, maxHp: 28 }, hitPoints: [6, 6] };
    expect(asi(log({ ...imported, improvements: [{ level: 4, detail: 'Strength +2' }] }))).toEqual(
      [],
    );
    expect(
      asi(
        log({
          ...imported,
          improvements: [
            { level: 4, detail: 'Strength +2' },
            { level: 5, detail: 'Alert' },
          ],
        }),
      ).map((f) => f.id),
    ).toEqual(['asi.2.1']);
    // Without the build the check cannot count, so it says nothing.
    expect(checkSheet(fifth, defs, '2024').some((f) => f.kind === 'improvements')).toBe(false);
  });

  it('gives its findings’ ids in a fixed order, since kept findings and answers name them', () => {
    const mixed = sheet({
      classes: [
        { name: 'Fighter', subclass: 'Champion', level: 2 },
        { name: 'Wizard', subclass: '', level: 1 },
      ],
      maxHp: 99,
      saves: ['str', 'dex'],
      slots: [4, 2],
      features: [
        feature('Fighting Style'),
        feature('Second Wind'),
        feature('Weapon Mastery'),
        feature('Action Surge'),
        feature('Arcane Recovery'),
        feature('Extra Attack'),
        feature('Improved Critical'),
      ],
    });
    const build = log({
      hitPoints: [10, 6, 6],
      levelClasses: ['fighter', 'fighter', 'wizard'],
      improvements: [{ level: 2, detail: 'Alert' }],
    });
    expect(checkSheet(mixed, defs, '2024', build).map((f) => f.id)).toEqual([
      'hp.99.32',
      'save.dex',
      'save-missing.con',
      'slots.4-2',
      'subclass.fighter.champion.2',
      'missing.fighter.tactical mind',
      'missing.wizard.ritual adept',
      'later.extra attack.2',
      'later.improved critical.2',
      'asi.1.0',
    ]);
    // A class with no definition comes first, and turns off what needs every class known.
    const unknown = {
      ...mixed,
      classes: [...mixed.classes, { name: 'Mystic', subclass: '', level: 1 }],
    };
    expect(checkSheet(unknown, defs, '2024', build).map((f) => f.id)).toEqual([
      'unknown.mystic',
      'save.dex',
      'save-missing.con',
      'subclass.fighter.champion.2',
      'missing.fighter.tactical mind',
      'missing.wizard.ritual adept',
      'later.extra attack.2',
      'later.improved critical.2',
    ]);
  });
});
