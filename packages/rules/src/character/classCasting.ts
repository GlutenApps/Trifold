import type { Ability, Sheet, SheetSpell } from '@trifold/schema';
import { normalizeKey } from '../normalizeKey';
import type { Derived, SheetNumbers } from './derive';

/**
 * A spellcasting ability per casting class (ADR 0085 item 6): each class casts
 * with its own ability, so a Wizard and Cleric has a save DC and spell attack for each, and each
 * spell is cast with its class's. A class row keeps its own ability (`SheetClass.spellcastingAbility`)
 * and a spell its class (`SheetSpell.class`, by the row's name); absent, the sheet's
 * `spellcastingAbility` holds, as on a character with one casting class. Pure.
 */

/** One casting class's numbers: its ability, spell attack and save DC. */
export interface ClassCasting {
  /** The class row's name, as a spell names its class. */
  name: string;
  ability: Ability;
  spellAttack: Derived;
  spellSaveDc: Derived;
}

const sameClass = (a: string, b: string) => normalizeKey(a) === normalizeKey(b);

/**
 * Each class that casts with its own ability, in the sheet's order, once at least two do; empty
 * otherwise, and the sheet's one spell attack and save DC hold. A class casting with the sheet's
 * ability shows the sheet's numbers, set by hand or not; another works its own out.
 */
export function castingByClass(
  sheet: Pick<Sheet, 'classes' | 'spellcastingAbility'>,
  n: Pick<SheetNumbers, 'proficiencyBonus' | 'modifiers' | 'spellAttack' | 'spellSaveDc'>,
): ClassCasting[] {
  const rows = sheet.classes.filter((c) => c.name.trim() && c.spellcastingAbility);
  if (rows.length < 2) return [];
  const pb = n.proficiencyBonus.value;
  const worked = (base: number): Derived => ({ value: base, base, overridden: false });
  return rows.map((c) => {
    const ability = c.spellcastingAbility!;
    const mod = n.modifiers[ability];
    const main = ability === sheet.spellcastingAbility;
    return {
      name: c.name.trim(),
      ability,
      spellAttack: main && n.spellAttack ? n.spellAttack : worked(pb + mod),
      spellSaveDc: main && n.spellSaveDc ? n.spellSaveDc : worked(8 + pb + mod),
    };
  });
}

/** The ability a spell is cast with: its class's own, or the sheet's. */
export function spellAbility(
  sheet: Pick<Sheet, 'classes' | 'spellcastingAbility'>,
  spell?: Pick<SheetSpell, 'class'>,
): Ability | null {
  const cls = spell?.class ? sheet.classes.find((c) => sameClass(c.name, spell.class!)) : undefined;
  return cls?.spellcastingAbility ?? sheet.spellcastingAbility;
}

/**
 * The class a spell that names none belongs to on a sheet with several classes: the casting class
 * that casts with the sheet's own ability, else the first that casts (as `preparedCounts`
 * counts them). `abilityOf` gives a row's ability from its class when the row has none. Null
 * when no class on the sheet casts.
 */
export function homeCastingClass(
  sheet: Pick<Sheet, 'classes' | 'spellcastingAbility'>,
  abilityOf: (row: Sheet['classes'][number]) => Ability | null,
): string | null {
  const casters = sheet.classes
    .filter((r) => r.name.trim() && r.level >= 1)
    .map((r) => ({ name: r.name.trim(), ability: r.spellcastingAbility ?? abilityOf(r) }))
    .filter((r) => r.ability);
  const home = casters.find((r) => r.ability === sheet.spellcastingAbility) ?? casters[0];
  return home?.name ?? null;
}

/**
 * The class rows with their casting abilities set, for a sheet that now casts from more than one
 * class (Level up's new class, ADR 0085 item 6): each row whose class casts gets the ability
 * `abilityOf` gives it, keeping one already set; a sheet with fewer than two casting classes is
 * left as it is, its one ability being the sheet's.
 */
export function withClassAbilities(
  classes: Sheet['classes'],
  abilityOf: (row: Sheet['classes'][number], index: number) => Ability | null,
): Sheet['classes'] {
  const abilities = classes.map((c, i) => c.spellcastingAbility ?? abilityOf(c, i));
  if (abilities.filter(Boolean).length < 2) return classes;
  return classes.map((c, i) =>
    c.spellcastingAbility || !abilities[i] ? c : { ...c, spellcastingAbility: abilities[i]! },
  );
}
