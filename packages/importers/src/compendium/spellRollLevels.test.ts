import type { Roll } from '@trifold/schema';
import { describe, expect, it } from 'vitest';
import { parseCompendiumXml } from './index';
import { levelSpellRolls } from './spellRollLevels';

/** Rolls a compendium file lists with no level (DATA-FORMATS.md §2.14). Text quoted from the SRDs. */

const bare = (...dice: string[]): Roll[] => dice.map((d) => ({ dice: d }));
const shown = (rolls: Roll[]) =>
  rolls.map((r) => (r.level === undefined ? r.dice : `${r.level}:${r.dice}`));

const BURNING_HANDS =
  'A creature takes 3d6 fire damage on a failed save, or half as much damage on a successful one.\n' +
  'At Higher Levels: When you cast this spell using a spell slot of 2nd level or higher, the damage increases by 1d6 for each slot level above 1st.';
const FIRE_BOLT =
  'On a hit, the target takes 1d10 fire damage.\n' +
  "This spell's damage increases by 1d10 when you reach 5th level (2d10), 11th level (3d10), and 17th level (4d10).";

describe('levelSpellRolls', () => {
  it('gives a spell’s rolls one slot level each when its text adds dice for each slot level', () => {
    const rolls = bare('3d6', '4d6', '5d6', '6d6', '7d6', '8d6', '9d6', '10d6', '11d6');
    expect(shown(levelSpellRolls(1, rolls, BURNING_HANDS))).toEqual([
      '1:3d6',
      '2:4d6',
      '3:5d6',
      '4:6d6',
      '5:7d6',
      '6:8d6',
      '7:9d6',
      '8:10d6',
      '9:11d6',
    ]);
    // The 2024 wording, with the caster's modifier on each roll.
    const cure = bare(...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${n * 2}d8+SPELL`));
    const healing =
      'Using a Higher-Level Spell Slot: The healing increases by 2d8 for each spell slot level above 1.';
    expect(levelSpellRolls(1, cure, healing).map((r) => r.level)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
  });

  it('leaves the rolls as written when they do not match the text exactly', () => {
    const ladder = bare('3d6', '4d6', '5d6', '6d6', '7d6', '8d6', '9d6', '10d6', '11d6');
    // Every two slot levels: a slower spell is never read as one step a slot.
    const everyTwo = BURNING_HANDS.replace('for each slot level', 'for every two slot levels');
    expect(levelSpellRolls(1, ladder, everyTwo)).toEqual(ladder);
    // The spell's level is not the one the text counts from.
    expect(levelSpellRolls(2, ladder.slice(1), BURNING_HANDS)).toEqual(ladder.slice(1));
    // Too few rolls for every slot, a different step, a different die, no text.
    expect(levelSpellRolls(1, ladder.slice(0, 4), BURNING_HANDS)).toEqual(ladder.slice(0, 4));
    const twos = bare('3d6', '5d6', '7d6', '9d6', '11d6', '13d6', '15d6', '17d6', '19d6');
    expect(levelSpellRolls(1, twos, BURNING_HANDS)).toEqual(twos);
    const d8 = bare('3d8', '4d8', '5d8', '6d8', '7d8', '8d8', '9d8', '10d8', '11d8');
    expect(levelSpellRolls(1, d8, BURNING_HANDS)).toEqual(d8);
    expect(levelSpellRolls(1, ladder, 'A creature takes 3d6 fire damage.')).toEqual(ladder);
    // A roll that already has a level is never changed, and its die's rolls are left alone.
    const some: Roll[] = [{ dice: '3d6', level: 1 }, ...ladder.slice(1)];
    expect(levelSpellRolls(1, some, BURNING_HANDS)).toEqual(some);
  });

  it('keeps a roll of another die with no level beside the ladder', () => {
    const rolls = [
      ...bare('3d6', '4d6', '5d6', '6d6', '7d6', '8d6', '9d6', '10d6', '11d6'),
      { dice: '1d4' },
    ];
    const out = levelSpellRolls(1, rolls, BURNING_HANDS);
    expect(out[0]).toEqual({ dice: '3d6', level: 1 });
    expect(out[9]).toEqual({ dice: '1d4' });
  });

  it('gives a cantrip’s rolls the levels its text names, its smallest at level 0', () => {
    expect(shown(levelSpellRolls(0, bare('1d10', '2d10', '3d10', '4d10'), FIRE_BOLT))).toEqual([
      '0:1d10',
      '5:2d10',
      '11:3d10',
      '17:4d10',
    ]);
    // The 2024 wording; another roll with no level stays as it is.
    const upgrade =
      'Cantrip Upgrade: The damage increases by 1d10 when you reach levels 5 (2d10), 11 (3d10), and 17 (4d10).';
    expect(shown(levelSpellRolls(0, bare('1d10', '2d10', '3d10', '4d10', '1d4'), upgrade))).toEqual(
      ['0:1d10', '5:2d10', '11:3d10', '17:4d10', '1d4'],
    );
  });

  it('leaves a cantrip as written when its rolls are not the steps its text names', () => {
    const odd = bare('1d10', '2d10', '4d10');
    expect(levelSpellRolls(0, odd, FIRE_BOLT)).toEqual(odd);
    // No first step before them.
    const noBase = bare('2d10', '3d10', '4d10');
    expect(levelSpellRolls(0, noBase, FIRE_BOLT)).toEqual(noBase);
    // A text with no steps.
    const plain = bare('1d6', '2d6');
    expect(
      levelSpellRolls(0, plain, 'The target takes 1d6 fire damage, or 2d6 if it is prone.'),
    ).toEqual(plain);
  });

  it('is applied when a compendium file is read', () => {
    const rolls = [3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => `<roll>${n}d6</roll>`).join('');
    const xml =
      '<compendium version="5"><spell><name>Burning Hands</name><level>1</level><school>EV</school>' +
      `<text>${BURNING_HANDS.split('\n').join('</text><text>')}</text>${rolls}</spell>` +
      '<spell><name>Fire Bolt</name><level>0</level><school>EV</school>' +
      `<text>${FIRE_BOLT.split('\n').join('</text><text>')}</text>` +
      '<roll>1d10</roll><roll>2d10</roll><roll>3d10</roll><roll>4d10</roll></spell></compendium>';
    const { records } = parseCompendiumXml(xml, {
      sourceId: 'src-test',
      defaultEdition: '2014',
      newId: () => 'id',
    });
    const levels = records.map((r) => (r.kind === 'spell' ? r.data.rolls.map((x) => x.level) : []));
    expect(levels).toEqual([
      [1, 2, 3, 4, 5, 6, 7, 8, 9],
      [0, 5, 11, 17],
    ]);
  });
});
