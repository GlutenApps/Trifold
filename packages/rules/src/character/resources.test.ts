import { describe, expect, it } from 'vitest';
import type { Sheet } from '@trifold/schema';
import { blankSheet } from './derive';
import {
  spellRollsFor,
  spellUpcasts,
  hitDice,
  castSpell,
  endConcentration,
  hitDieOf,
  longRest,
  pactPool,
  pactSlotsText,
  setPoolUsed,
  setSlotsUsed,
  slotPools,
  slotChoices,
  shortRest,
  slotsAt,
  spendHitDie,
  spendSlot,
} from './resources';

/** Resources and rests (ADR 0074). */

const sheet = (extra: Partial<Sheet> = {}): Sheet => ({
  ...blankSheet(),
  classes: [
    { name: 'Cleric', subclass: '', level: 4 },
    { name: 'Fighter', subclass: '', level: 2 },
  ],
  abilities: { str: 10, dex: 10, con: 14, int: 10, wis: 16, cha: 10 },
  slots: [4, 3],
  features: [
    {
      id: 'f1',
      name: 'Channel Divinity',
      from: 'Cleric',
      text: '',
      uses: { max: 2, used: 2, reset: 'short' },
    },
    {
      id: 'f2',
      name: 'Second Wind',
      from: 'Fighter',
      text: '',
      uses: { max: 2, used: 1, reset: 'long' },
    },
    { id: 'f3', name: 'Spellcasting', from: 'Cleric', text: '' },
  ],
  ...extra,
});

describe('hit dice', () => {
  it('counts one per class level by die size, largest first, less those spent', () => {
    expect(hitDieOf('Fighter')).toBe('10');
    expect(hitDieOf('Unknown class')).toBe('8');
    expect(hitDice(sheet({ hitDiceUsed: { '8': 3 } }))).toEqual([
      { die: '10', total: 2, left: 2 },
      { die: '8', total: 4, left: 1 },
    ]);
  });

  it('takes a class’s die from its definition when one is given: a book’s class by any name', () => {
    const s = sheet({
      classes: [
        { name: 'Lamplighter (HB)', subclass: '', level: 3 },
        { name: 'Mystery class', subclass: '', level: 2 },
      ],
      hitDiceUsed: { '12': 1 },
    });
    // No definitions: both fall back to d8.
    expect(hitDice(s)).toEqual([{ die: '8', total: 5, left: 5 }]);
    const dieOf = (row: { name: string }) => (row.name.startsWith('Lamplighter') ? 12 : undefined);
    expect(hitDice(s, dieOf)).toEqual([
      { die: '12', total: 3, left: 2 },
      { die: '8', total: 2, left: 2 },
    ]);
    expect(spendHitDie(s, '12', (sides) => sides, dieOf)?.rolled).toBe(12);
    expect(spendHitDie(s, '12', () => 5)).toBeNull();
    expect(longRest(s, '2024', dieOf).restored).toContain('hit dice');
    // A name with a tag still finds its SRD die.
    expect(hitDieOf('Fighter [2024]')).toBe('10');
  });

  it('spends one: the roll plus Constitution, at least 1, and marks it', () => {
    const out = spendHitDie(sheet(), '8', () => 5)!;
    expect(out.healed).toBe(7);
    expect(out.rolled).toBe(5);
    expect(out.sheet.hitDiceUsed).toEqual({ '8': 1 });
    const weak = { ...sheet(), abilities: { ...sheet().abilities, con: 3 } };
    expect(spendHitDie(weak, '8', () => 1)!.healed).toBe(1);
    expect(spendHitDie(sheet({ hitDiceUsed: { '10': 2 } }), '10', () => 5)).toBeNull();
  });
});

describe('rests', () => {
  it('a short rest brings back short-rest features, and slots only with Pact Magic', () => {
    const spent = sheet({ slotsUsed: [2, 1] });
    const { sheet: after, restored } = shortRest(spent);
    expect(after.features.map((f) => f.uses?.used ?? null)).toEqual([0, 1, null]);
    expect(after.slotsUsed).toEqual([2, 1]);
    expect(restored).toEqual(['Channel Divinity']);
    const pact = shortRest({ ...spent, slotsOnShortRest: true });
    expect(pact.sheet.slotsUsed).toEqual([]);
    expect(pact.restored).toEqual(['Channel Divinity', 'spell slots']);
  });

  describe('a short rest on a sheet that says which slots are Pact Magic’s', () => {
    // Wizard 3 / Warlock 3: [4, 2] from the Wizard and two 2nd-level pact slots, in one list.
    const both = (slotsUsed: number[], extra: Partial<Sheet> = {}): Sheet => ({
      ...blankSheet(),
      classes: [
        { name: 'Wizard', subclass: '', level: 3 },
        { name: 'Warlock', subclass: '', level: 3 },
      ],
      slots: [4, 4],
      slotsUsed,
      pactSlots: { level: 2, count: 2 },
      ...extra,
    });

    it('gives back only the pact slots, and leaves the other levels spent', () => {
      // Every 2nd-level slot spent: the two pact slots come back, the Wizard's two do not.
      const all = shortRest(both([3, 4]));
      expect(all.sheet.slotsUsed).toEqual([3, 2]);
      expect(all.sheet.slots).toEqual([4, 4]);
      expect(all.restored).toEqual(['spell slots']);
      // One spent: one comes back.
      const some = shortRest(both([4, 1]));
      expect(some.sheet.slotsUsed).toEqual([4, 0]);
      expect(some.restored).toEqual(['spell slots']);
      // As many spent as there are pact slots.
      expect(shortRest(both([0, 2])).sheet.slotsUsed).toEqual([0, 0]);
    });

    it('gives back nothing, and says nothing, when no slot of the pact level is spent', () => {
      const none = shortRest(both([3, 0]));
      expect(none.sheet.slotsUsed).toEqual([3, 0]);
      expect(none.restored).toEqual([]);
      expect(shortRest(both([])).restored).toEqual([]);
      // A pact level past what has been spent so far.
      const short = shortRest(both([2], { pactSlots: { level: 3, count: 2 } }));
      expect(short.sheet.slotsUsed).toEqual([2]);
      expect(short.restored).toEqual([]);
    });

    it('goes by `pactSlots` whatever the short rest switch says', () => {
      expect(shortRest(both([3, 4], { slotsOnShortRest: true })).sheet.slotsUsed).toEqual([3, 2]);
      expect(shortRest(both([3, 4], { slotsOnShortRest: false })).sheet.slotsUsed).toEqual([3, 2]);
    });

    it('never counts below none spent on a sheet whose slots were changed by hand', () => {
      // The slots were cut to one 2nd-level slot by hand; `pactSlots` still says two.
      const cut = shortRest(both([1, 1], { slots: [4, 1] }));
      expect(cut.sheet.slotsUsed).toEqual([1, 0]);
      // A count far over what is there or spent.
      const over = shortRest(both([0, 3], { slots: [], pactSlots: { level: 2, count: 9 } }));
      expect(over.sheet.slotsUsed).toEqual([0, 0]);
      expect(over.sheet.slotsUsed!.every((n) => n >= 0)).toBe(true);
    });

    it('keeps the Pact Magic slots as their own pool: spent first, and back on a short rest', () => {
      // Two pact slots and two of the Wizard's at 2nd level, none spent.
      const fresh = both([0, 0]);
      expect(slotPools(fresh, 2)).toEqual({
        other: { max: 2, left: 2 },
        pact: { max: 2, left: 2 },
      });
      expect(slotPools(fresh, 1)).toEqual({ other: { max: 4, left: 4 }, pact: null });
      // Casting at 2nd level spends a pact slot first, then the Wizard's.
      const once = spendSlot(fresh, 2)!;
      expect(once.slotsUsed).toEqual([0, 1]);
      expect(once.pactSlots).toEqual({ level: 2, count: 2, used: 1 });
      const thrice = spendSlot(spendSlot(once, 2)!, 2)!;
      expect(slotPools(thrice, 2)).toEqual({
        other: { max: 2, left: 1 },
        pact: { max: 2, left: 0 },
      });
      // A Wizard slot marked by its pips stays the Wizard's: the short rest gives back the pact
      // slots only.
      const wizardSpent = setPoolUsed(fresh, 2, 'other', 2);
      expect(wizardSpent.slotsUsed).toEqual([0, 2]);
      expect(pactPool(wizardSpent)).toMatchObject({ used: 0, left: 2 });
      expect(shortRest(wizardSpent).sheet.slotsUsed).toEqual([0, 2]);
      expect(shortRest(wizardSpent).restored).toEqual([]);
      const rested = shortRest(thrice);
      expect(rested.sheet.slotsUsed).toEqual([0, 1]);
      expect(rested.sheet.pactSlots).toEqual({ level: 2, count: 2, used: 0 });
      // The pact pips mark only the pact pool.
      const pips = setPoolUsed(wizardSpent, 2, 'pact', 1);
      expect(pips.slotsUsed).toEqual([0, 3]);
      expect(slotPools(pips, 2)).toEqual({
        other: { max: 2, left: 0 },
        pact: { max: 2, left: 1 },
      });
      expect(longRest(pips, '2024').sheet.pactSlots).toEqual({ level: 2, count: 2, used: 0 });
    });

    it('reads a sheet from before the pool was kept as the first spent being Pact Magic’s', () => {
      expect(pactPool(both([0, 3]))).toEqual({ level: 2, max: 2, left: 0, used: 2 });
      expect(slotPools(both([0, 1]), 2)).toEqual({
        other: { max: 2, left: 2 },
        pact: { max: 2, left: 1 },
      });
      // Every slot at the level Pact Magic's: one pool, no other.
      expect(slotPools(both([0, 0], { slots: [4, 2] }), 2)).toEqual({
        other: null,
        pact: { max: 2, left: 2 },
      });
    });

    it('still gets every slot back on a long rest', () => {
      const { sheet: after, restored } = longRest(both([3, 4]), '2024');
      expect(after.slotsUsed).toEqual([]);
      expect(after.pactSlots).toEqual({ level: 2, count: 2 });
      expect(restored).toContain('spell slots');
      expect(longRest(both([3, 4]), '2014').sheet.slotsUsed).toEqual([]);
    });

    it('says what comes back, in words', () => {
      expect(pactSlotsText({ level: 3, count: 2 })).toBe(
        'On a short rest, 2 level 3 slots come back (Pact Magic).',
      );
      expect(pactSlotsText({ level: 1, count: 1 })).toBe(
        'On a short rest, 1 level 1 slot comes back (Pact Magic).',
      );
    });
  });

  it('a long rest brings back every use and slot, and every hit die under the 2024 rules', () => {
    const spent = sheet({ slotsUsed: [2], hitDiceUsed: { '8': 4, '10': 2 } });
    const { sheet: after, restored } = longRest(spent, '2024');
    expect(after.features.map((f) => f.uses?.used ?? null)).toEqual([0, 0, null]);
    expect(after.slotsUsed).toEqual([]);
    expect(after.hitDiceUsed).toEqual({});
    expect(restored).toEqual(['Channel Divinity', 'Second Wind', 'spell slots', 'hit dice']);
  });

  it('under the 2014 rules gives back half the hit dice, largest first', () => {
    // Six levels: three dice come back, the two d10s first, then one d8.
    const after = longRest(sheet({ hitDiceUsed: { '8': 4, '10': 2 } }), '2014').sheet;
    expect(after.hitDiceUsed).toEqual({ '10': 0, '8': 3 });
  });
});

describe('spell slots', () => {
  const caster = (): Sheet => ({ ...blankSheet(), slots: [4, 3, 2], slotsUsed: [1] });

  it('says how many of a level there are and how many are left', () => {
    expect(slotsAt(caster(), 1)).toEqual({ max: 4, left: 3 });
    expect(slotsAt(caster(), 2)).toEqual({ max: 3, left: 3 });
    expect(slotsAt(caster(), 4)).toEqual({ max: 0, left: 0 });
  });

  it('casting spends one of that level, and nothing when none is left', () => {
    const once = spendSlot(caster(), 3)!;
    expect(once.slotsUsed).toEqual([1, 0, 1]);
    const twice = spendSlot(once, 3)!;
    expect(spendSlot(twice, 3)).toBeNull();
    expect(spendSlot(caster(), 5)).toBeNull();
  });

  it('marks slots used within what the level has', () => {
    expect(setSlotsUsed(caster(), 2, 5).slotsUsed).toEqual([1, 3]);
    expect(setSlotsUsed(caster(), 1, -1).slotsUsed).toEqual([0]);
  });
});

describe('item charges', () => {
  const wand = (reset: 'short' | 'long' | 'dawn', used = 2) => ({
    id: `w-${reset}`,
    name: `Wand (${reset})`,
    quantity: 1,
    uses: { max: 7, used, reset },
  });
  const sheet = (): Sheet => ({
    ...blankSheet(),
    equipment: [wand('short'), wand('dawn'), wand('long', 0)],
  });

  it('a short rest refills only short-rest charges', () => {
    const out = shortRest(sheet());
    expect(out.sheet.equipment.map((i) => i.uses?.used)).toEqual([0, 2, 0]);
    expect(out.restored).toEqual(['Wand (short)']);
  });

  it('a long rest refills every charge, dawn ones too', () => {
    const out = longRest(sheet(), '2024');
    expect(out.sheet.equipment.map((i) => i.uses?.used)).toEqual([0, 0, 0]);
    expect(out.restored).toEqual(['Wand (short)', 'Wand (dawn)']);
  });
});

describe('casting (docs/CHARACTER-SHEET.md, items 13 and 14)', () => {
  const caster = (): Sheet => ({ ...blankSheet(), slots: [4, 3, 2], slotsUsed: [0, 3] });
  const bless = { id: 's1', name: 'Bless', level: 1 };
  const guidance = { id: 's0', name: 'Guidance', level: 0 };

  it('offers the spell’s own slot level and every higher one there is', () => {
    expect(slotChoices(caster(), 1)).toEqual([
      { level: 1, max: 4, left: 4 },
      { level: 2, max: 3, left: 0 },
      { level: 3, max: 2, left: 2 },
    ]);
    expect(slotChoices(caster(), 3).map((c) => c.level)).toEqual([3]);
    expect(slotChoices(caster(), 0).map((c) => c.level)).toEqual([1, 2, 3]);
  });

  it('spends a slot of the level chosen, higher to upcast, and refuses a spent or lower one', () => {
    expect(castSpell(caster(), bless, 3, false)!.sheet.slotsUsed).toEqual([0, 3, 1]);
    expect(castSpell(caster(), bless, 2, false)).toBeNull();
    expect(castSpell(caster(), { ...bless, level: 2 }, 1, false)).toBeNull();
  });

  it('a cantrip spends nothing', () => {
    const out = castSpell(caster(), guidance, 0, false)!;
    expect(out.sheet.slotsUsed).toEqual([0, 3]);
  });

  it('a concentration spell is concentrated on, ending the one before', () => {
    const first = castSpell(caster(), bless, 1, true)!;
    expect(first.ended).toBeNull();
    expect(first.sheet.concentrating).toEqual({ name: 'Bless', spellId: 's1' });
    const second = castSpell(first.sheet, guidance, 0, true)!;
    expect(second.ended).toBe('Bless');
    expect(second.sheet.concentrating?.name).toBe('Guidance');
    // A spell without concentration leaves it as it was.
    expect(castSpell(second.sheet, bless, 1, false)!.sheet.concentrating?.name).toBe('Guidance');
  });

  it('ends by hand or with a long rest, not a short one', () => {
    const on = castSpell(caster(), bless, 1, true)!.sheet;
    expect(endConcentration(on).concentrating).toBeUndefined();
    expect(shortRest(on).sheet.concentrating?.name).toBe('Bless');
    expect(longRest(on, '2024').sheet.concentrating).toBeUndefined();
  });
});

describe('spellRollsFor', () => {
  const upcast = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((level) => ({ dice: `${level * 2}d8`, level }));
  const wizard = (level: number, slots: number[]): Sheet => ({
    ...blankSheet(),
    classes: [{ name: 'Wizard', subclass: '', level }],
    slots,
  });

  it('keeps a spell’s rolls from its own level to the highest slot the sheet has', () => {
    const dice = (s: Sheet) => spellRollsFor(upcast, 1, s).map((r) => r.dice);
    expect(dice(wizard(5, [4, 3, 2]))).toEqual(['2d8', '4d8', '6d8']);
    // A level with no slots between counts by the highest one.
    expect(dice(wizard(5, [4, 0, 2]))).toEqual(['2d8', '4d8', '6d8']);
    // No slots at all: the spell's own level only.
    expect(dice(wizard(1, []))).toEqual(['2d8']);
    expect(spellRollsFor(upcast, 2, wizard(5, [4, 3, 2])).map((r) => r.dice)).toEqual([
      '4d8',
      '6d8',
    ]);
  });

  it('keeps a cantrip’s roll for the character’s level', () => {
    const tiers = [1, 5, 11, 17].map((level, i) => ({ dice: `${i + 1}d10`, level }));
    const dice = (level: number) => spellRollsFor(tiers, 0, wizard(level, [])).map((r) => r.dice);
    expect(dice(1)).toEqual(['1d10']);
    expect(dice(4)).toEqual(['1d10']);
    expect(dice(5)).toEqual(['2d10']);
    expect(dice(17)).toEqual(['4d10']);
    // The bundled SRD and compendium XML start at level 0: that roll is the first step.
    const fromZero = [0, 5, 11, 17].map((level, i) => ({ dice: `${i + 1}d10`, level }));
    const atLevel = (level: number) =>
      spellRollsFor(fromZero, 0, wizard(level, [])).map((r) => r.dice);
    expect(atLevel(3)).toEqual(['1d10']);
    expect(atLevel(5)).toEqual(['2d10']);
    expect(atLevel(20)).toEqual(['4d10']);
  });

  it('keeps a roll that does not scale', () => {
    const flat: { dice: string; level?: number }[] = [{ dice: '1d10', level: 0 }];
    const plain: { dice: string; level?: number }[] = [{ dice: '1d6' }];
    expect(spellRollsFor(flat, 0, wizard(3, []))).toHaveLength(1);
    expect(spellRollsFor(plain, 3, wizard(3, [4, 2]))).toHaveLength(1);
  });
});

describe('spellUpcasts', () => {
  const spell = (level: number, text: string, rolls: { level?: number }[] = []) => ({
    level,
    text,
    rolls,
  });

  it('says a spell does more with a higher slot when its text or its rolls say so', () => {
    // The SRDs' heading, compendium XML's, and a sentence with no heading.
    expect(
      spellUpcasts(
        spell(1, 'Using a Higher-Level Spell Slot. You can target one additional creature.'),
      ),
    ).toBe(true);
    expect(spellUpcasts(spell(1, 'At Higher Levels: The duration increases.'))).toBe(true);
    expect(
      spellUpcasts(
        spell(
          3,
          'If you cast this spell using a spell slot of 4th level or higher, it lasts longer.',
        ),
      ),
    ).toBe(true);
    expect(spellUpcasts(spell(1, '', [{ level: 1 }, { level: 2 }]))).toBe(true);
  });

  it('says it does not when nothing changes, and never for a cantrip', () => {
    expect(spellUpcasts(spell(1, 'You set an alarm against intrusion.', [{ level: 1 }]))).toBe(
      false,
    );
    expect(spellUpcasts(spell(1, '', [{}]))).toBe(false);
    expect(spellUpcasts(spell(0, 'At Higher Levels: more damage.', [{ level: 5 }]))).toBe(false);
  });
});
