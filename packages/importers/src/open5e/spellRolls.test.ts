import { describe, expect, it } from 'vitest';
import { spellRolls } from './spellRolls';
import type { O5eSpell } from './types';

/** Spell rolls from the SRD snapshot (DATA-FORMATS.md §4). Text quoted from the SRDs. */

const spell = (raw: Partial<O5eSpell>): O5eSpell => ({ key: 'x', name: 'X', ...raw }) as O5eSpell;
const shown = (rolls: ReturnType<typeof spellRolls>) => rolls.map((r) => `${r.level}:${r.dice}`);

describe('spellRolls', () => {
  it('keeps a cantrip’s steps by character level, its own roll at level 0', () => {
    const fireBolt = spell({
      level: 0,
      damage_roll: '1d10',
      damage_types: ['fire'],
      casting_options: [
        { type: 'player_level_5', damage_roll: '2d10' },
        { type: 'player_level_11', damage_roll: '3d10' },
        { type: 'player_level_17', damage_roll: '4d10' },
      ],
    });
    const rolls = spellRolls(fireBolt, 'On a hit, the target takes 1d10 Fire damage.', '');
    expect(shown(rolls)).toEqual(['0:1d10', '5:2d10', '11:3d10', '17:4d10']);
    expect(rolls[0]!.description).toBe('fire damage');
  });

  it('keeps only the levels where the dice change when every level is listed', () => {
    const options = Array.from({ length: 16 }, (_, i) => i + 5).map((level) => ({
      type: `player_level_${level}`,
      damage_roll: `${level >= 17 ? 4 : level >= 11 ? 3 : 2}d10`,
    }));
    const rolls = spellRolls(
      spell({ level: 0, damage_roll: '1d10', casting_options: options }),
      '',
      '',
    );
    expect(shown(rolls)).toEqual(['0:1d10', '5:2d10', '11:3d10', '17:4d10']);
  });

  it('adds the caster’s modifier and calls a roll that heals Healing', () => {
    const cureWounds = spell({
      level: 1,
      damage_roll: '2d8',
      damage_types: [],
      casting_options: [{ type: 'slot_level_2', damage_roll: '4d8' }],
    });
    const rolls = spellRolls(
      cureWounds,
      'A creature you touch regains a number of Hit Points equal to 2d8 plus your spellcasting ability modifier.',
      'The healing increases by 2d8 for each spell slot level above 1.',
    );
    expect(rolls).toEqual([
      { dice: '2d8+SPELL', description: 'Healing', level: 1 },
      { dice: '4d8+SPELL', description: 'Healing', level: 2 },
    ]);
  });

  it('reads a healing spell with no roll from its text, slot by slot', () => {
    const rolls = spellRolls(
      spell({ level: 1, damage_roll: '' }),
      'A creature you touch regains a number of hit points equal to 1d8 + your spellcasting ability modifier.',
      'When you cast this spell using a spell slot of 2nd level or higher, the healing increases by 1d8 for each slot level above 1st.',
    );
    expect(shown(rolls)).toEqual([
      '1:1d8+SPELL',
      '2:2d8+SPELL',
      '3:3d8+SPELL',
      '4:4d8+SPELL',
      '5:5d8+SPELL',
      '6:6d8+SPELL',
      '7:7d8+SPELL',
      '8:8d8+SPELL',
      '9:9d8+SPELL',
    ]);
    expect(rolls[0]!.description).toBe('Healing');
  });

  it('reads damage with the modifier, every two slot levels', () => {
    const rolls = spellRolls(
      spell({ level: 2, damage_roll: '' }),
      'On a hit, the target takes force damage equal to 1d8 + your spellcasting ability modifier.',
      'When you cast this spell using a spell slot of 3rd level or higher, the damage increases by 1d8 for every two slot levels above the 2nd.',
    );
    expect(shown(rolls).slice(0, 4)).toEqual([
      '2:1d8+SPELL',
      '3:1d8+SPELL',
      '4:2d8+SPELL',
      '5:2d8+SPELL',
    ]);
    expect(rolls[0]!.description).toBe('force damage');
  });

  it('reads a cantrip with no roll from its text', () => {
    const rolls = spellRolls(
      spell({ level: 0, damage_roll: '' }),
      'The target must succeed on a dexterity saving throw or take 1d8 radiant damage.',
      "The spell's damage increases by 1d8 when you reach 5th level (2d8), 11th level (3d8), and 17th level (4d8).",
    );
    expect(shown(rolls)).toEqual(['0:1d8', '5:2d8', '11:3d8', '17:4d8']);
    expect(rolls[0]!.description).toBe('radiant damage');
  });

  it('reads nothing from a text that names several dice, and keeps rolls at higher slots alone', () => {
    const options = spell({ level: 5, damage_roll: '' });
    expect(
      spellRolls(
        options,
        'The target takes 5d8 Force damage. Or the target takes Bludgeoning damage equal to 4d6 plus your spellcasting ability modifier.',
        '',
      ),
    ).toEqual([]);
    const later = spell({
      level: 3,
      damage_roll: '',
      casting_options: [{ type: 'slot_level_4', damage_roll: '6d8' }],
    });
    expect(shown(spellRolls(later, '', ''))).toEqual(['4:6d8']);
  });
});
