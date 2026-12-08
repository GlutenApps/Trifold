import { describe, expect, it } from 'vitest';
import {
  applySynonyms,
  creatureTypeText,
  glyphForCreature,
  iconNamesIn,
  type IconTableSet,
} from './glyph';

const tables: IconTableSet = {
  creatureType: {
    undead: 'skull',
    humanoid: 'cowled',
    beast: 'beast-eye',
    dragon: 'dragon-head',
    fiend: 'devil-mask',
  },
  typeTags: { goblinoid: 'goblin-head', Demon: 'daemon-skull', shapechanger: 'double-face-mask' },
  nameKeywords: {
    goblin: 'goblin-head',
    hobgoblin: 'goblin-head',
    wolf: 'wolf-head',
    zombie: 'shambling-zombie',
    ghost: 'ghost',
    hag: 'witch-face',
    'sea hag': 'witch-face',
    skeleton: 'skeleton-inside',
    warhorse: 'horse-head',
    shark: 'shark-jaws',
    bat: 'bat-wing',
    insect: 'insect-jaws',
  },
  roleKeywords: {
    warrior: 'swordman',
    hunter: 'bow-arrow',
    captain: 'captain-hat-profile',
    swarm: 'insect-jaws',
  },
  synonyms: { ghoul: 'zombie', wraith: 'ghost', dire: '', wight: 'skeleton', 'swarm of': 'swarm' },
};

describe('glyph selection', () => {
  it('prefers name keywords, then synonyms, then the type tag, then roles, then the type', () => {
    expect(glyphForCreature({ name: 'Goblin Boss', type: 'humanoid' }, tables)).toEqual({
      icon: 'goblin-head',
      via: 'keyword',
    });
    expect(glyphForCreature({ name: 'Ghoul', type: 'undead' }, tables)).toEqual({
      icon: 'shambling-zombie',
      via: 'synonym',
    });
    expect(
      glyphForCreature({ name: 'Mossback Raider', type: 'humanoid (goblinoid)' }, tables),
    ).toEqual({ icon: 'goblin-head', via: 'tag' });
    expect(glyphForCreature({ name: 'Harbour Captain', type: 'humanoid' }, tables)).toEqual({
      icon: 'captain-hat-profile',
      via: 'role',
    });
    expect(glyphForCreature({ name: 'Banshee', type: 'Undead' }, tables)).toEqual({
      icon: 'skull',
      via: 'type',
    });
    expect(glyphForCreature({ name: 'Tarrasque', type: 'monstrosity' }, tables)).toBeNull();
  });

  it('lets a creature word beat a role word, whatever their lengths', () => {
    expect(glyphForCreature({ name: 'Goblin Warrior', type: 'fey' }, tables)?.icon).toBe(
      'goblin-head',
    );
    expect(glyphForCreature({ name: 'Hunter Shark', type: 'beast' }, tables)?.icon).toBe(
      'shark-jaws',
    );
    expect(glyphForCreature({ name: 'Swarm of Bats', type: 'beast' }, tables)).toEqual({
      icon: 'bat-wing',
      via: 'keyword',
    });
    expect(glyphForCreature({ name: 'Swarm of Insects', type: 'beast' }, tables)?.icon).toBe(
      'insect-jaws',
    );
    // A swarm of something the tables do not know is still a swarm.
    expect(glyphForCreature({ name: 'Swarm of Glimmerkin', type: 'beast' }, tables)).toEqual({
      icon: 'insect-jaws',
      via: 'role',
    });
  });

  it('prefers the longer keyword in a tier, then the word further right', () => {
    expect(glyphForCreature({ name: 'Hobgoblin Quartermaster' }, tables)?.icon).toBe('goblin-head');
    expect(glyphForCreature({ name: 'Sea Hag' }, tables)?.icon).toBe('witch-face');
    expect(glyphForCreature({ name: 'Warhorse Skeleton', type: 'undead' }, tables)?.icon).toBe(
      'skeleton-inside',
    );
  });

  it('reads the type tag before the brackets are dropped, in any case', () => {
    expect(glyphForCreature({ name: 'Cinder Tithe', type: 'Fiend (demon)' }, tables)).toEqual({
      icon: 'daemon-skull',
      via: 'tag',
    });
    expect(
      glyphForCreature({ name: 'Mirrorwick', type: 'monstrosity (Shapechanger)' }, tables)?.via,
    ).toBe('tag');
    // Several tags: any one the table knows; the type alone when none is.
    expect(
      glyphForCreature({ name: 'Ashen Stranger', type: 'humanoid (human, shapechanger)' }, tables)
        ?.icon,
    ).toBe('double-face-mask');
    expect(glyphForCreature({ name: 'Ashen Stranger', type: 'humanoid (human)' }, tables)).toEqual({
      icon: 'cowled',
      via: 'type',
    });
    // A creature word in the name still comes first, and a tag beats a role.
    expect(
      glyphForCreature({ name: 'Wolf Herder', type: 'humanoid (goblinoid)' }, tables)?.icon,
    ).toBe('wolf-head');
    expect(
      glyphForCreature({ name: 'Raid Captain', type: 'humanoid (goblinoid)' }, tables)?.via,
    ).toBe('tag');
  });

  it('matches whole words, plurals and edition tags', () => {
    expect(glyphForCreature({ name: 'Dire Wolf [5.5e]' }, tables)?.icon).toBe('wolf-head');
    expect(glyphForCreature({ name: 'Goblins' }, tables)?.icon).toBe('goblin-head');
    expect(glyphForCreature({ name: 'Werewolf' }, tables)).toBeNull();
    expect(glyphForCreature({ name: 'Swarm of Ghosts' }, tables)?.icon).toBe('ghost');
  });

  it('applies synonyms, dropping blanked words', () => {
    expect(applySynonyms('Dire Wight (Elite)', tables.synonyms)).toBe('skeleton');
    expect(applySynonyms('Wraith Lord', tables.synonyms)).toBe('ghost lord');
  });

  it('writes a type with its tag the way a stat block does', () => {
    expect(creatureTypeText('humanoid', 'goblinoid')).toBe('humanoid (goblinoid)');
    expect(creatureTypeText('beast', undefined)).toBe('beast');
    expect(creatureTypeText('beast', ' ')).toBe('beast');
    expect(creatureTypeText(null, null)).toBe('');
  });

  it('lists every icon a table set refers to', () => {
    expect([...iconNamesIn(tables)].sort()).toEqual([
      'bat-wing',
      'beast-eye',
      'bow-arrow',
      'captain-hat-profile',
      'cowled',
      'daemon-skull',
      'devil-mask',
      'double-face-mask',
      'dragon-head',
      'ghost',
      'goblin-head',
      'horse-head',
      'insect-jaws',
      'shambling-zombie',
      'shark-jaws',
      'skeleton-inside',
      'skull',
      'swordman',
      'witch-face',
      'wolf-head',
    ]);
  });
});
