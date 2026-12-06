import { useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import {
  ABILITY_NAMES,
  deriveSheet,
  pointBuySpent,
  POINT_BUY_BUDGET,
  POINT_BUY_COST,
  roll,
  rollAbilityScore,
  SKILL_NAMES,
  skillKey,
  STANDARD_ARRAY,
  type ChoiceFeature,
  type ClassOption,
} from '@trifold/rules';
import {
  ABILITIES,
  SKILLS,
  type Ability,
  type Character,
  type CharacterBuild,
  type Sheet,
  type Skill,
  type SpellRecord,
} from '@trifold/schema';
import { previewCharacter } from '../previewCharacter';
import { SheetView } from '../SheetView';
import { useBuilderOptions, type BuilderOptions } from './options';
import { BuildingFor } from './BuildingFor';
import { ClassChoices, type PicksByFeature } from './ClassChoices';

/**
 * What the two guided builders share (docs/BUILDER.md): reading the content, the frame with its
 * step tabs and Back, Next and Finish, the class's skills, the ability scores, the Features
 * step, the spell picker, an equipment option's choices and the review. Each builder keeps its
 * own steps and its own rules call; what is picked lives in the builder, so it is kept from step
 * to step.
 */

export const abbr = (a: Ability) => a.toUpperCase();

/** One d6 for a rolled ability score. These rolls are not logged: there is no character yet. */
const d6 = () => roll('1d6').total;

/**
 * The builder's content for the campaign it is built for, or what to show in its place: the
 * error, a line while it reads, or `emptyHint` when `empty` finds nothing to build from.
 */
export function BuilderContent({
  builtFor,
  onCancel,
  empty,
  emptyHint,
  children,
}: {
  builtFor: Character['builtFor'] | null;
  onCancel(): void;
  empty(options: BuilderOptions): boolean;
  emptyHint: string;
  children(options: BuilderOptions): ReactNode;
}) {
  const { options, error } = useBuilderOptions(builtFor?.campaignId ?? null);
  if (error) {
    return (
      <div className="banner error" role="alert">
        <span>The builder could not read its content: {error}</span>
        <button type="button" className="btn small" onClick={onCancel}>
          Back
        </button>
      </div>
    );
  }
  if (!options) return <p className="muted">Reading the classes, species and backgrounds…</p>;
  if (empty(options)) {
    return (
      <div className="banner warn" role="alert">
        <span>{emptyHint}</span>
        <button type="button" className="btn small" onClick={onCancel}>
          Back
        </button>
      </div>
    );
  }
  return <>{children(options)}</>;
}

/**
 * The builder's frame: the heading with Cancel, the campaign it builds for, the step tabs, the
 * step itself (`children`), and Back, Next and Finish. A step opens once every step before it
 * is ready; Finish is the last step's Next.
 */
export function BuilderFrame<S extends string>({
  name,
  badge,
  builtFor,
  steps,
  step,
  onStep,
  ready,
  canFinish,
  onCancel,
  onFinish,
  children,
}: {
  name: string;
  /** A badge after the name: the rules the builder follows, when not the current ones. */
  badge?: string;
  builtFor: Character['builtFor'] | null;
  /** The steps offered, in order. */
  steps: ReadonlyArray<{ id: S; label: string }>;
  step: S;
  onStep(step: S): void;
  ready: Record<S, boolean>;
  canFinish: boolean;
  onCancel(): void;
  onFinish(): void;
  children: ReactNode;
}) {
  const order = steps.map((x) => x.id);
  const reachable = (s: S) => order.slice(0, order.indexOf(s)).every((x) => ready[x]);
  const next = order[order.indexOf(step) + 1];
  const prev = order[order.indexOf(step) - 1];
  return (
    <section className="guided-builder" data-testid="guided-builder" aria-label="Guided builder">
      <div className="row character-head">
        <h2 className="grow">
          Building {name}
          {badge && (
            <>
              {' '}
              <span className="badge">{badge}</span>
            </>
          )}
        </h2>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <BuildingFor builtFor={builtFor} />
      <div className="subtablist" role="tablist" aria-label="Builder steps">
        {steps.map((s, i) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            className={`subtab${step === s.id ? ' active' : ''}`}
            aria-selected={step === s.id}
            disabled={!reachable(s.id)}
            onClick={() => onStep(s.id)}
          >
            {i + 1} {s.label}
          </button>
        ))}
      </div>

      {children}

      <div className="row builder-nav">
        {prev && (
          <button type="button" className="btn" onClick={() => onStep(prev)}>
            Back
          </button>
        )}
        <span className="spacer" />
        {next ? (
          <button
            type="button"
            className="btn primary"
            disabled={!ready[step]}
            onClick={() => onStep(next)}
          >
            Next
          </button>
        ) : (
          <button type="button" className="btn primary" disabled={!canFinish} onClick={onFinish}>
            Finish
          </button>
        )}
      </div>
    </section>
  );
}

/** One choice in a step's list (a class, a background, a species): a radio, its name and a line. */
export function BuilderChoice({
  group,
  checked,
  onPick,
  title,
  detail,
}: {
  /** The radio group's name. */
  group: string;
  checked: boolean;
  onPick(): void;
  /** The name, with any badge after it. */
  title: ReactNode;
  detail: ReactNode;
}) {
  return (
    <li>
      <label className={`builder-choice${checked ? ' on' : ''}`}>
        <input type="radio" name={group} checked={checked} onChange={onPick} />
        <span>
          <strong>{title}</strong>
          <span className="muted small">{detail}</span>
        </span>
      </label>
    </li>
  );
}

/** The skills a class lets its character choose from, and how many. */
export function ClassSkills({
  cls,
  picked,
  onChange,
}: {
  cls: Pick<ClassOption, 'skills'>;
  picked: Skill[];
  onChange: Dispatch<SetStateAction<Skill[]>>;
}) {
  const skillOptions =
    cls.skills.from === 'any'
      ? SKILLS
      : cls.skills.from.map(skillKey).filter((k): k is Skill => !!k);
  return (
    <fieldset className="builder-skills">
      <legend>
        Choose {cls.skills.choose} skills ({picked.length} chosen)
      </legend>
      {skillOptions.map((k) => {
        const on = picked.includes(k);
        return (
          <label key={k} className="field inline">
            <input
              type="checkbox"
              checked={on}
              disabled={!on && picked.length >= cls.skills.choose}
              onChange={(e) =>
                onChange((list) => (e.target.checked ? [...list, k] : list.filter((x) => x !== k)))
              }
            />
            {SKILL_NAMES[k]}
          </label>
        );
      })}
    </fieldset>
  );
}

/** The skills a background and a class's picks give so far, for the class's 1st-level choices. */
export function skillsSoFar(backgroundSkills: readonly string[], classSkills: readonly Skill[]) {
  return Object.fromEntries(
    [...backgroundSkills.map(skillKey), ...classSkills]
      .filter((k): k is Skill => !!k)
      .map((k) => [k, 'proficient' as const]),
  );
}

type Method = CharacterBuild['abilityMethod'];

export interface AbilityScores {
  method: Method;
  setMethod(method: Method): void;
  /** Array and rolled: which pool value (by index) each ability took. */
  assigned: Partial<Record<Ability, number>>;
  setAssigned(assigned: Partial<Record<Ability, number>>): void;
  rolled: Array<{ score: number; dice: number[] }> | null;
  roll(): void;
  bought: Record<Ability, number>;
  setBought(bought: Record<Ability, number>): void;
  /** The values to assign: the standard array, or the six rolled. */
  pool: number[];
  /** The six scores before any increase; null until every ability has one. */
  baseScores: Record<Ability, number> | null;
  /** Point buy: the points spent. */
  spent: number;
  /** Whether the step is done: every score set, and point buy within its budget. */
  ready: boolean;
}

/** The ability scores step's state: the method, and what was assigned, rolled or bought. */
export function useAbilityScores(): AbilityScores {
  const [method, setMethodOnly] = useState<Method>('standard');
  const [assigned, setAssigned] = useState<Partial<Record<Ability, number>>>({});
  const [rolled, setRolled] = useState<Array<{ score: number; dice: number[] }> | null>(null);
  const [bought, setBought] = useState<Record<Ability, number>>({
    str: 8,
    dex: 8,
    con: 8,
    int: 8,
    wis: 8,
    cha: 8,
  });
  const pool = useMemo(
    () => (method === 'standard' ? [...STANDARD_ARRAY] : (rolled?.map((r) => r.score) ?? [])),
    [method, rolled],
  );
  const baseScores = useMemo((): Record<Ability, number> | null => {
    if (method === 'pointBuy') return bought;
    if (!ABILITIES.every((a) => assigned[a] !== undefined)) return null;
    return Object.fromEntries(ABILITIES.map((a) => [a, pool[assigned[a]!]!])) as Record<
      Ability,
      number
    >;
  }, [method, bought, assigned, pool]);
  const spent = pointBuySpent(ABILITIES.map((a) => bought[a])) ?? 0;
  return {
    method,
    setMethod: (id) => {
      setMethodOnly(id);
      setAssigned({});
    },
    assigned,
    setAssigned,
    rolled,
    roll: () => {
      setRolled(ABILITIES.map(() => rollAbilityScore(d6)));
      setAssigned({});
    },
    bought,
    setBought,
    pool,
    baseScores,
    spent,
    ready: !!baseScores && (method !== 'pointBuy' || spent <= POINT_BUY_BUDGET),
  };
}

/** How the six scores are set, and the scores: the standard array, point buy, or rolled. */
export function AbilityScoreFields({ scores }: { scores: AbilityScores }) {
  const { method, assigned, rolled, bought, pool, spent } = scores;
  return (
    <>
      <fieldset className="row builder-methods">
        <legend className="sr-only">How to set ability scores</legend>
        {(
          [
            ['standard', 'Standard array'],
            ['pointBuy', 'Point buy'],
            ['rolled', 'Roll'],
          ] as const
        ).map(([id, label]) => (
          <label key={id} className="field inline">
            <input
              type="radio"
              name="builder-method"
              checked={method === id}
              onChange={() => scores.setMethod(id)}
            />
            {label}
          </label>
        ))}
      </fieldset>
      {method === 'rolled' && (
        <div className="row">
          <button type="button" className="btn" onClick={scores.roll}>
            {rolled ? 'Roll again' : 'Roll six scores'}
          </button>
          {rolled && (
            <span className="muted small" data-testid="rolled-scores">
              {rolled.map((r) => `${r.score} (${r.dice.join(', ')})`).join(' · ')}
            </span>
          )}
        </div>
      )}
      {method === 'pointBuy' && (
        <p className="small" role="status">
          {POINT_BUY_BUDGET - spent} of {POINT_BUY_BUDGET} points left
        </p>
      )}
      <ul className="builder-scores">
        {ABILITIES.map((a) => (
          <li key={a} className="row">
            <span className="grow">{ABILITY_NAMES[a]}</span>
            {method === 'pointBuy' ? (
              <select
                aria-label={ABILITY_NAMES[a]}
                value={bought[a]}
                onChange={(e) => scores.setBought({ ...bought, [a]: Number(e.target.value) })}
              >
                {Object.keys(POINT_BUY_COST).map((v) => (
                  <option key={v} value={v}>
                    {v} ({POINT_BUY_COST[Number(v)]})
                  </option>
                ))}
              </select>
            ) : (
              <select
                aria-label={ABILITY_NAMES[a]}
                value={assigned[a] ?? ''}
                disabled={pool.length === 0}
                onChange={(e) => {
                  const next = { ...assigned };
                  if (e.target.value === '') delete next[a];
                  else next[a] = Number(e.target.value);
                  scores.setAssigned(next);
                }}
              >
                <option value="">—</option>
                {pool.map((v, i) => (
                  <option
                    key={i}
                    value={i}
                    disabled={ABILITIES.some((b) => b !== a && assigned[b] === i)}
                  >
                    {v}
                  </option>
                ))}
              </select>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

/** The Features step: the class's choices at 1st level (ADR 0085). */
export function FeaturesStep({
  className,
  choices,
  picks,
  onChange,
}: {
  className: string;
  choices: ChoiceFeature[];
  picks: PicksByFeature;
  onChange(picks: PicksByFeature): void;
}) {
  return (
    <div className="builder-step" data-testid="builder-features">
      <p className="muted small">
        {className} asks you to choose at 1st level. Each choice is written on your sheet.
      </p>
      <ClassChoices choices={choices} picks={picks} onChange={onChange} />
    </div>
  );
}

/** An equipment choice's options, A first: the one picked, or option A until one is. */
export function KitOptions({
  kind,
  kits,
  picked,
  onPick,
}: {
  /** Whose kit it is ("class", "background"), for the radio group's name. */
  kind: string;
  kits: readonly string[];
  picked: string;
  onPick(kit: string): void;
}) {
  return (
    <>
      {kits.map((k, i) => (
        <label key={k} className="field inline builder-kit">
          <input
            type="radio"
            name={`builder-kit-${kind}`}
            checked={(picked || kits[0]) === k}
            onChange={() => onPick(k)}
          />
          <span>
            <strong>Option {String.fromCharCode(65 + i)}</strong>{' '}
            <span className="muted small">{k.replace(/^[A-Z]:\s*/, '')}</span>
          </span>
        </label>
      ))}
    </>
  );
}

/** What the equipment picked comes to: AC, attacks and gold. */
export function KitSummary({ sheet }: { sheet: Sheet }) {
  return (
    <p className="small" data-testid="kit-summary">
      AC {deriveSheet(sheet).ac.value} · {sheet.attacks.length}{' '}
      {sheet.attacks.length === 1 ? 'attack' : 'attacks'} · {sheet.gp} GP
    </p>
  );
}

/** One list of the spell picker: its name, how many to choose, and the spells to choose from. */
export interface SpellGroup {
  id: string;
  label: string;
  count: number;
  spells: readonly SpellRecord[];
}

/**
 * The Spells step: a line about the list (`children`), a filter, and each group with spells to
 * pick, up to its count. A group with none to pick is left out.
 */
export function SpellsStep({
  children,
  filter,
  onFilter,
  groups,
  picked,
  onChange,
}: {
  children: ReactNode;
  filter: string;
  onFilter(filter: string): void;
  groups: readonly SpellGroup[];
  /** The spells picked, by record key. */
  picked: string[];
  onChange: Dispatch<SetStateAction<string[]>>;
}) {
  return (
    <div className="builder-step" data-testid="builder-spells">
      <p className="muted small">{children}</p>
      <input
        type="search"
        aria-label="Filter spells"
        placeholder="Filter spells"
        className="wide-input"
        value={filter}
        onChange={(e) => onFilter(e.target.value)}
      />
      {groups
        .filter((g) => g.count > 0)
        .map(({ id, label, count, spells }) => {
          const chosen = spells.filter((s) => picked.includes(s.key)).length;
          const shown = spells.filter((s) =>
            s.displayName.toLowerCase().includes(filter.trim().toLowerCase()),
          );
          return (
            <fieldset key={id} className="builder-skills builder-spells">
              <legend>
                {label}: choose {count} ({chosen} chosen)
              </legend>
              {shown.map((s) => {
                const on = picked.includes(s.key);
                return (
                  <label key={s.key} className="field inline">
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={!on && chosen >= count}
                      onChange={(e) =>
                        onChange((keys) =>
                          e.target.checked ? [...keys, s.key] : keys.filter((k) => k !== s.key),
                        )
                      }
                    />
                    {s.displayName}
                  </label>
                );
              })}
            </fieldset>
          );
        })}
    </div>
  );
}

/**
 * The Review step: the sheet as it will be, checked against the campaign it is built for and
 * the build log it will be saved with; its Edit goes back to the first step.
 */
export function ReviewStep({
  name,
  sheet,
  build,
  edition,
  builtFor,
  onEdit,
}: {
  name: string;
  sheet: Sheet;
  build: CharacterBuild;
  edition: Character['edition'];
  builtFor: Character['builtFor'] | null;
  onEdit(): void;
}) {
  return (
    <div className="builder-step" data-testid="builder-review">
      <p className="muted small">Your sheet as it will be.</p>
      <SheetView
        character={previewCharacter(name, sheet, edition, { builtFor, build })}
        onEdit={onEdit}
      />
    </div>
  );
}
