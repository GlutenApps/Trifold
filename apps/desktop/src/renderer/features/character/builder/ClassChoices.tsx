import {
  choiceWeapon,
  featCategory,
  normalizeKey,
  SKILL_NAMES,
  toolsWithoutExpertise,
  heldOptions,
  qualifies,
  type ChoiceContext,
  type ChoiceFeature,
  type ChoicePick,
  type ChoiceSwap,
  type SwapPick,
  type ClassOption,
  type SubclassOption,
} from '@trifold/rules';
import type { CharacterBuild, FeatRecord, ItemRecord, Sheet } from '@trifold/schema';
import { refOf } from './options';

/**
 * A class's choice features (ADR 0085): a select for each option to pick, in the builder's
 * Features step and in Level up. A feature that asks for two has two selects, and an option
 * picked in one is not offered in the other.
 */

/** The options picked, by feature: one name per select, '' while unpicked. */
export type PicksByFeature = Record<string, string[]>;

/**
 * What the SRD's choices pick from: the content set's feats and weapons, the character's skills,
 * and the class's own features (an additional Fighting Style picks from the class's).
 */
export function choiceContext(
  feats: readonly FeatRecord[],
  items: ReadonlyMap<string, ItemRecord>,
  skills: Sheet['skills'],
  build?: Pick<CharacterBuild, 'picks'> | null,
  cls?: Pick<ClassOption, 'features'>,
  /** The sheet's other proficiencies so far, for the tools Expertise may take. */
  otherProficiencies = '',
): ChoiceContext {
  return {
    feats: feats.map((f) => ({
      name: f.displayName,
      text: f.data.text,
      ref: refOf(f),
      fightingStyle: featCategory(f) === 'fightingStyle',
    })),
    weapons: [...items.values()].flatMap((r) => {
      const w = choiceWeapon({ name: r.displayName, ...r.data });
      return w ? [w] : [];
    }),
    skills: (Object.keys(skills) as Array<keyof typeof SKILL_NAMES>)
      .filter((k) => skills[k] === 'proficient' && SKILL_NAMES[k])
      .map((k) => SKILL_NAMES[k]),
    newSkills: (Object.keys(SKILL_NAMES) as Array<keyof typeof SKILL_NAMES>)
      .filter((k) => !skills[k])
      .map((k) => SKILL_NAMES[k]),
    tools: toolsWithoutExpertise(otherProficiencies),
    taken: build?.picks ?? [],
    ...(cls ? { classFeature: (name: string) => classFeatureText(cls, name) } : {}),
  };
}

/** A class feature's text by name, from the first level that lists it; '' when none does. */
function classFeatureText(cls: Pick<ClassOption, 'features'>, name: string): string {
  const key = normalizeKey(name);
  for (let level = 1; level <= 20; level += 1) {
    const f = cls.features(level).find((x) => normalizeKey(x.name) === key);
    if (f) return f.text;
  }
  return '';
}

/** A level's choice features: the class's, then its subclass's (ADR 0085). */
export function levelChoices(
  cls: Pick<ClassOption, 'choices'>,
  subclass: Pick<SubclassOption, 'choices'> | undefined,
  level: number,
  context: ChoiceContext,
): ChoiceFeature[] {
  return [...(cls.choices?.(level, context) ?? []), ...(subclass?.choices?.(level, context) ?? [])];
}

/** The picks as Level up and the builder take them; null until every select has an option. */
export function picksOf(
  choices: readonly ChoiceFeature[],
  picks: PicksByFeature,
): ChoicePick[] | null {
  const out: ChoicePick[] = [];
  for (const c of choices) {
    const names = picks[c.feature] ?? [];
    for (let i = 0; i < (c.choose ?? 1); i += 1) {
      const option = c.options.find((o) => o.name === names[i]);
      if (!option) return null;
      out.push({ feature: c.feature, option, ...(c.of ? { of: c.of } : {}) });
    }
  }
  return out;
}

export function ClassChoices({
  choices,
  picks,
  onChange,
}: {
  choices: readonly ChoiceFeature[];
  picks: PicksByFeature;
  onChange(picks: PicksByFeature): void;
}) {
  return (
    <>
      {choices.map((c) => {
        const n = c.choose ?? 1;
        const names = picks[c.feature] ?? [];
        return Array.from({ length: n }, (_, i) => {
          const label = n > 1 ? `${c.feature} ${i + 1}` : c.feature;
          const value = names[i] ?? '';
          const others = new Set(names.filter((_, j) => j !== i));
          const text = c.options.find((o) => o.name === value)?.text;
          return (
            <div key={label} className="class-choice">
              <label className="field">
                {label}
                <select
                  aria-label={label}
                  value={value}
                  onChange={(e) => {
                    const next = [...names];
                    next[i] = e.target.value;
                    onChange({ ...picks, [c.feature]: next });
                  }}
                >
                  <option value="">
                    {c.of === 'expertise' || c.of === 'skill'
                      ? 'Choose a skill…'
                      : c.of === 'weapon'
                        ? 'Choose a weapon…'
                        : 'Choose one…'}
                  </option>
                  {c.options
                    .filter((o) => !others.has(o.name))
                    .map((o) => (
                      <option key={o.name} value={o.name}>
                        {o.name}
                      </option>
                    ))}
                </select>
              </label>
              {text && <p className="small muted class-choice-text">{text}</p>}
            </div>
          );
        });
      })}
    </>
  );
}

/**
 * The picks a new level in the class may change (ADR 0085): a 2024 Fighter's Fighting Style.
 * Each held pick is one row; an option held under this or another feature of the same name
 * (an Additional Fighting Style) is not offered.
 */
export function levelSwaps(
  cls: Pick<ClassOption, 'swaps'>,
  context: ChoiceContext,
  features: Sheet['features'],
  /** The class level being gained: an option's prerequisite is checked against it. */
  level: number,
): Array<{ swap: ChoiceSwap; from: string; options: ChoiceSwap['options'] }> {
  // Every option the sheet holds, from any feature's "<Feature>: <Option>" row.
  const all = features
    .filter((f) => f.name.includes(':'))
    .map((f) => normalizeKey(f.name.slice(f.name.indexOf(':') + 1)));
  return (cls.swaps?.(context) ?? [])
    .filter((s) => s.when === 'level')
    .flatMap((swap) => {
      const held = new Set(
        features
          .filter((f) => normalizeKey(f.name).includes(normalizeKey(swap.feature)))
          .map((f) => normalizeKey(f.name.slice(f.name.indexOf(':') + 1))),
      );
      const from = heldOptions(features, swap);
      // An option another held one needs (Pact of the Blade, for Thirsting Blade) stays.
      const needed = new Set(
        from.flatMap(
          (h) =>
            swap.options
              .find((o) => normalizeKey(o.name) === normalizeKey(h))
              ?.prerequisite?.options?.map(normalizeKey) ?? [],
        ),
      );
      return from
        .filter((h) => !needed.has(normalizeKey(h)))
        .map((h) => {
          // What the character holds once this one is gone.
          const rest = new Set(all);
          rest.delete(normalizeKey(h));
          const options = swap.options.filter(
            (o) => (o.repeatable || !held.has(normalizeKey(o.name))) && qualifies(o, level, rest),
          );
          return { swap, from: h, options };
        });
    });
}

/**
 * Each swap row's key in `chosen`: `<feature>: <held>`, with `#2`, `#3`… for a repeatable
 * option held more than once, so each row has its own.
 */
function swapKeys(swaps: ReturnType<typeof levelSwaps>): string[] {
  const seen = new Map<string, number>();
  return swaps.map(({ swap, from }) => {
    const key = `${swap.feature}: ${from}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return n === 1 ? key : `${key}#${n}`;
  });
}

/**
 * The row of each feature whose held option is being replaced: one per feature at each level
 * (BUILDER.md, a Warlock's invocation or a Sorcerer's Metamagic option), the first changed.
 */
function changedRows(swaps: ReturnType<typeof levelSwaps>, chosen: Record<string, string>) {
  const keys = swapKeys(swaps);
  const byFeature = new Map<string, string>();
  swaps.forEach(({ swap }, i) => {
    const key = keys[i]!;
    if (chosen[key] && !byFeature.has(swap.feature)) byFeature.set(swap.feature, key);
  });
  return { keys, byFeature };
}

/**
 * A held pick to replace at Level up: "Keep <it>" or another option. One option of a feature can
 * be replaced at each level, so once one row is changed the feature's others wait; an option
 * picked for the feature at this level (a new invocation) is not offered as a replacement.
 */
export function LevelSwaps({
  swaps,
  chosen,
  taken = {},
  onChange,
}: {
  swaps: ReturnType<typeof levelSwaps>;
  /** The new option by row (`<feature>: <held>`), '' to keep it. */
  chosen: Record<string, string>;
  /** What the level's own choices picked, by feature. */
  taken?: PicksByFeature;
  onChange(chosen: Record<string, string>): void;
}) {
  const { keys, byFeature } = changedRows(swaps, chosen);
  return (
    <>
      {swaps.map(({ swap, from, options }, i) => {
        const key = keys[i]!;
        const label = `Replace ${from}`;
        const changed = byFeature.get(swap.feature);
        const waiting = changed !== undefined && changed !== key;
        const value = waiting ? '' : (chosen[key] ?? '');
        const offered = options.filter((o) => !(taken[swap.feature] ?? []).includes(o.name));
        const text = offered.find((o) => o.name === value)?.text;
        return (
          <div key={key} className="class-choice">
            <label className="field">
              {label}
              <select
                aria-label={label}
                value={value}
                disabled={waiting}
                title={
                  waiting ? `One ${swap.feature} option can be replaced at each level` : undefined
                }
                onChange={(e) => onChange({ ...chosen, [key]: e.target.value })}
              >
                <option value="">Keep {from}</option>
                {offered.map((o) => (
                  <option key={o.name} value={o.name}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>
            {text && <p className="small muted class-choice-text">{text}</p>}
          </div>
        );
      })}
    </>
  );
}

/**
 * The replacements chosen in `LevelSwaps`, as Level up takes them: one per feature, and not an
 * option the level's own choices picked.
 */
export function swapPicksOf(
  swaps: ReturnType<typeof levelSwaps>,
  chosen: Record<string, string>,
  taken: PicksByFeature = {},
): SwapPick[] {
  const { keys, byFeature } = changedRows(swaps, chosen);
  return swaps.flatMap(({ swap, from, options }, i) => {
    if (byFeature.get(swap.feature) !== keys[i]) return [];
    if ((taken[swap.feature] ?? []).includes(chosen[keys[i]!]!)) return [];
    const to = options.find((o) => o.name === chosen[keys[i]!]);
    return to ? [{ feature: swap.feature, ...(swap.of ? { of: swap.of } : {}), from, to }] : [];
  });
}
