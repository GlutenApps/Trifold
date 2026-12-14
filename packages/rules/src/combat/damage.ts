/** Damage math (DESIGN.md §6.4): temp HP first, resist/immune/vulnerable by type. */

export interface DamageProfile {
  vulnerabilities: readonly string[];
  resistances: readonly string[];
  immunities: readonly string[];
}

export interface DamageMultiplier {
  multiplier: 0 | 0.5 | 1 | 2;
  /** Resistant and vulnerable both: halved, then doubled (an odd amount loses one). */
  reason: 'immune' | 'resistant' | 'vulnerable' | 'resistant and vulnerable' | 'normal';
  /** The matching list entry carried a qualifier (e.g. "from nonmagical attacks"); the DM decides. */
  qualified: boolean;
  entry?: string;
}

function matches(entry: string, type: string): { hit: boolean; qualified: boolean } {
  const e = entry.toLowerCase();
  const t = type.toLowerCase();
  const words = e.split(/[^a-z]+/).filter(Boolean);
  const hit = words.includes(t) || (t === 'nonmagical' && e.includes('nonmagical'));
  const qualified = /\b(from|that|while|except|unless|nonmagical|silvered|adamantine)\b/.test(e);
  return { hit, qualified };
}

/**
 * Immunity wins; resistance and vulnerability to one type both apply, resistance first, so they
 * come to about normal damage (see `damageAfter`). No type → normal damage.
 */
export function damageMultiplier(
  type: string | undefined,
  profile: DamageProfile,
): DamageMultiplier {
  if (!type) return { multiplier: 1, reason: 'normal', qualified: false };
  const find = (list: readonly string[]) => {
    for (const entry of list) {
      const m = matches(entry, type);
      if (m.hit) return { entry, qualified: m.qualified };
    }
    return null;
  };
  const immune = find(profile.immunities);
  if (immune)
    return { multiplier: 0, reason: 'immune', qualified: immune.qualified, entry: immune.entry };
  const vulnerable = find(profile.vulnerabilities);
  const resistant = find(profile.resistances);
  if (vulnerable && resistant)
    return {
      multiplier: 1,
      reason: 'resistant and vulnerable',
      qualified: vulnerable.qualified || resistant.qualified,
      entry: `${resistant.entry}; ${vulnerable.entry}`,
    };
  if (vulnerable)
    return {
      multiplier: 2,
      reason: 'vulnerable',
      qualified: vulnerable.qualified,
      entry: vulnerable.entry,
    };
  if (resistant)
    return {
      multiplier: 0.5,
      reason: 'resistant',
      qualified: resistant.qualified,
      entry: resistant.entry,
    };
  return { multiplier: 1, reason: 'normal', qualified: false };
}

/** `amount` after a type's multiplier, rounded down: halved first, then doubled, for both. */
export function damageAfter(amount: number, m: DamageMultiplier): number {
  const whole = Math.max(0, Math.floor(amount));
  if (m.reason === 'resistant and vulnerable') return Math.floor(whole / 2) * 2;
  return Math.floor(whole * m.multiplier);
}

export interface HitPoints {
  current: number;
  max: number;
  temp: number;
}

export interface DamageOutcome {
  hp: HitPoints;
  /** Damage after the multiplier, before temp HP. */
  adjusted: number;
  absorbedByTemp: number;
  dealt: number;
  /** Damage remaining after reaching 0 equals or exceeds max HP (instant death rule hint). */
  massive: boolean;
}

/**
 * Applies `amount` times `multiplier` (0 immune, 0.5 resistant, 2 vulnerable, from
 * `damageMultiplier`), rounded down after multiplying, temp HP first. `adjusted` is the damage
 * after the multiplier, `absorbedByTemp` what temp HP took, `dealt` what came off current HP
 * (which never goes below 0), and `massive` whether the excess past 0 reached max HP.
 */
export function applyDamage(hp: HitPoints, amount: number, multiplier: number = 1): DamageOutcome {
  const adjusted = Math.max(0, Math.floor(Math.max(0, amount) * multiplier));
  const absorbedByTemp = Math.min(hp.temp, adjusted);
  const remaining = adjusted - absorbedByTemp;
  const dealt = Math.min(Math.max(hp.current, 0), remaining);
  const overflow = remaining - dealt;
  return {
    hp: {
      current: Math.max(0, hp.current - remaining),
      max: hp.max,
      temp: hp.temp - absorbedByTemp,
    },
    adjusted,
    absorbedByTemp,
    dealt,
    massive: hp.current > 0 && hp.current - remaining <= 0 && overflow >= hp.max,
  };
}

export function applyHealing(hp: HitPoints, amount: number): HitPoints {
  return { ...hp, current: Math.min(hp.max, Math.max(0, hp.current) + Math.max(0, amount)) };
}

/**
 * Hit points after a change sent as one number, as a player sends it outside a fight: a negative
 * `delta` is damage, temp HP first; any other is healing, up to the maximum. Current HP is held
 * under the maximum either way, which `applyDamage` alone does not do.
 */
export function applyHpDelta<T extends HitPoints>(hp: T, delta: number): T {
  const next = delta < 0 ? applyDamage(hp, -delta).hp : applyHealing(hp, delta);
  return { ...hp, current: hpUnderMax(next.current, hp.max), temp: next.temp };
}

/**
 * Current HP under a maximum: a lower maximum takes current HP down with it, and a higher one
 * leaves the wound as it is.
 */
export function hpUnderMax(current: number, max: number): number {
  return Math.min(current, max);
}

/** Hit points with a new maximum, current HP held under it. */
export function withMaxHp<T extends HitPoints>(hp: T, max: number): T {
  return { ...hp, max, current: hpUnderMax(hp.current, max) };
}

/** Temp HP does not stack: keep the higher value. */
export function grantTempHp(hp: HitPoints, amount: number): HitPoints {
  return { ...hp, temp: Math.max(hp.temp, Math.max(0, amount)) };
}

/**
 * DC 10 or half the damage taken, whichever is higher; the 2024 rules cap it at 30. One hit is one
 * save, so `damage` is the whole hit, all its parts.
 */
export function concentrationDc(damage: number, edition: '2014' | '2024' = '2024'): number {
  const dc = Math.max(10, Math.floor(damage / 2));
  return edition === '2024' ? Math.min(30, dc) : dc;
}
