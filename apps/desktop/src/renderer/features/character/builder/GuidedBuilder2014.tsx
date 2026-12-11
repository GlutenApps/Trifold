import { useState } from 'react';
import {
  ABILITY_NAMES,
  buildSheet2014,
  castingAbilityOf,
  equipmentChoices2014,
  scoreModifier,
  spellCounts2014,
  withRaceIncrease,
  spellOnClassList,
} from '@trifold/rules';
import {
  ABILITIES,
  type Ability,
  type Character,
  type CharacterBuild,
  type Skill,
} from '@trifold/schema';
import { signed } from '../fields';
import { refOf, type BuilderOptions } from './options';
import { bookOf } from '../classDefinitions';
import { AskYourGm, ASK_TITLE } from './BuildingFor';
import { choiceContext, levelChoices, picksOf, type PicksByFeature } from './ClassChoices';
import {
  abbr,
  AbilityScoreFields,
  BuilderChoice,
  BuilderContent,
  BuilderFrame,
  ClassSkills,
  FeaturesStep,
  KitOptions,
  KitSummary,
  ReviewStep,
  skillsSoFar,
  SpellsStep,
  useAbilityScores,
} from './builderParts';
import { ulid } from 'ulid';

/**
 * The guided builder for the 2014 rules (docs/BUILDER.md, phase 8), from the bundled SRD 5.1:
 * class (and a subclass at 1st level for the classes that take one then), race and subrace,
 * background, ability scores with the race's increases, equipment line by line, spells known or
 * prepared, and a review. Nothing is saved before Finish. The frame and the steps the 2024
 * builder has too are in `builderParts`.
 */

type Step =
  'class' | 'race' | 'background' | 'abilities' | 'features' | 'equipment' | 'spells' | 'review';
const STEPS: Array<{ id: Step; label: string }> = [
  { id: 'class', label: 'Class' },
  { id: 'race', label: 'Race' },
  { id: 'background', label: 'Background' },
  { id: 'abilities', label: 'Ability scores' },
  { id: 'features', label: 'Features' },
  { id: 'equipment', label: 'Equipment' },
  { id: 'spells', label: 'Spells' },
  { id: 'review', label: 'Review' },
];

export function GuidedBuilder2014({
  name,
  campaign = null,
  onCancel,
  onFinish,
}: {
  name: string;
  /** The campaign it is built for (ADR 0086): its content set is what is offered; null, the whole Library. */
  campaign?: Character['campaign'] | null;
  onCancel(): void;
  onFinish(sheet: Character['sheet'] & object, build: CharacterBuild): void;
}) {
  return (
    <BuilderContent
      campaign={campaign}
      onCancel={onCancel}
      empty={(options) =>
        options.srd2014.classes.length === 0 || options.srd2014.races.length === 0
      }
      emptyHint={
        campaign
          ? `${campaign.name}’s Player Character Content gives no 2014 class or race to build from. Ask your GM, or start with a blank sheet.`
          : 'The 2014 builder found no 2014 class or race to build from. The bundled SRD 5.1 may be switched off: switch it on under Library › Compendium › Sources › Files, or start with a blank sheet.'
      }
    >
      {(options) => (
        <Steps
          name={name}
          campaign={campaign}
          options={options}
          onCancel={onCancel}
          onFinish={onFinish}
        />
      )}
    </BuilderContent>
  );
}

function Steps({
  name,
  campaign,
  options,
  onCancel,
  onFinish,
}: {
  name: string;
  campaign: Character['campaign'] | null;
  options: BuilderOptions;
  onCancel(): void;
  onFinish(sheet: Character['sheet'] & object, build: CharacterBuild): void;
}) {
  const o = options.srd2014;
  const [step, setStep] = useState<Step>('class');
  const [classKey, setClassKey] = useState('');
  const [subclassKey, setSubclassKey] = useState('');
  const [classSkills, setClassSkills] = useState<Skill[]>([]);
  /** The options picked for the class's 1st-level choice features (ADR 0085). */
  const [choicePicks, setChoicePicks] = useState<PicksByFeature>({});
  const [raceKey, setRaceKey] = useState('');
  const [subraceKey, setSubraceKey] = useState('');
  const [chosen, setChosen] = useState<Ability[]>([]);
  const [languages, setLanguages] = useState('');
  /** A background by edition and key: the SRD 5.1 ones, or a 2024 one used the 2014 way. */
  const [backgroundKey, setBackgroundKey] = useState('');
  const abilityScores = useAbilityScores();
  const { method, baseScores } = abilityScores;
  const [picks, setPicks] = useState<number[]>([]);
  const [backgroundKit, setBackgroundKit] = useState('');
  const [spellKeys, setSpellKeys] = useState<string[]>([]);
  const [spellFilter, setSpellFilter] = useState('');

  const cls = o.classes.find((c) => c.option.key === classKey);
  const subclasses = cls ? o.subclasses.filter((s) => s.option.of === cls.option.name) : [];
  const subclass = subclasses.find((s) => s.option.key === subclassKey);
  const needsSubclass = cls?.option.subclassLevel === 1 && subclasses.length > 0;
  const race = o.races.find((r) => r.option.key === raceKey);
  const subrace = race?.option.subraces.find((s) => s.key === subraceKey);
  const backgrounds = [
    ...options.legacyBackgrounds.map((b) => ({ ...b, id: `2014:${b.option.key}`, newer: false })),
    ...options.backgrounds.map((b) => ({ ...b, id: `2024:${b.option.key}`, newer: true })),
  ];
  const background = backgrounds.find((b) => b.id === backgroundKey);

  const scores =
    baseScores && race ? withRaceIncrease(baseScores, race.option, subrace ?? null, chosen) : null;

  const casting = cls ? castingAbilityOf(cls.option, '2014') : null;
  const counts = cls
    ? spellCounts2014(cls.option, 1, casting && scores ? scores[casting] : 10)
    : { cantrips: 0, spells: 0, prepares: false, spellbook: 0 };
  const classSpells = cls
    ? o.spells.filter((s) => spellOnClassList(s, cls.option.name) && s.data.level <= 1)
    : [];
  const spellPicks = counts.spellbook || counts.spells;
  const casts = counts.cantrips + spellPicks > 0 && classSpells.length > 0;
  // The class's choices at 1st level, from the skills its background and class give so far,
  // then those of a subclass taken at 1st level (a sorcerer's dragon).
  const choices = cls
    ? levelChoices(
        cls.option,
        needsSubclass ? subclass?.option : undefined,
        1,
        choiceContext(
          o.feats,
          o.items,
          skillsSoFar(background?.option.skills ?? [], classSkills),
          null,
          cls.option,
          // The class's tools, for the Rogue's Expertise in thieves' tools.
          cls.option.tools ? `Tools: ${cls.option.tools}` : '',
        ),
      )
    : [];
  const choicesPicked = picksOf(choices, choicePicks);
  const steps = STEPS.filter(
    (s) => (s.id !== 'spells' || casts) && (s.id !== 'features' || choices.length > 0),
  );
  const raiseable = race ? ABILITIES.filter((a) => !race.option.increase.fixed[a]) : [];

  const ready: Record<Step, boolean> = {
    class:
      !!cls && classSkills.length === cls.option.skills.choose && (!needsSubclass || !!subclass),
    race:
      !!race &&
      (race.option.subraces.length === 0 || !!subrace) &&
      chosen.length === race.option.increase.choose,
    background: !!background,
    abilities: abilityScores.ready,
    features: !!choicesPicked,
    equipment: true,
    spells: true,
    review: true,
  };

  const built =
    cls && race && background && baseScores
      ? buildSheet2014({
          newId: ulid,
          cls: cls.option,
          classRef: cls.ref,
          ...(subclass && needsSubclass ? { subclass } : {}),
          race: race.option,
          raceRef: race.ref,
          ...(subrace
            ? {
                subrace,
                ...(race.subraceRefs.get(subrace.key)
                  ? { subraceRef: race.subraceRefs.get(subrace.key)! }
                  : {}),
              }
            : {}),
          chosen,
          background: background.option,
          backgroundRef: background.ref,
          abilityMethod: method,
          baseScores,
          classSkills,
          languages: languages || race.option.languages,
          classPicks: picks,
          ...(choicesPicked?.length ? { picks: choicesPicked } : {}),
          ...(backgroundKit ? { backgroundKit } : {}),
          items: o.items,
          spells: spellKeys.flatMap((key, i) => {
            const r = o.spells.find((x) => x.key === key);
            if (!r) return [];
            // A wizard prepares as many of its spellbook's spells as the table allows.
            const spellIndex = spellKeys
              .slice(0, i)
              .filter((k) => (o.spells.find((x) => x.key === k)?.data.level ?? 0) > 0).length;
            return [
              {
                ref: refOf(r),
                level: r.data.level,
                ...(counts.spellbook && r.data.level > 0 && spellIndex >= counts.spells
                  ? { prepared: false }
                  : {}),
              },
            ];
          }),
        })
      : null;

  return (
    <BuilderFrame
      name={name}
      badge="2014 rules"
      campaign={campaign}
      steps={steps}
      step={step}
      onStep={setStep}
      ready={ready}
      canFinish={!!built}
      onCancel={onCancel}
      onFinish={() => built && onFinish(built.sheet, built.build)}
    >
      {step === 'class' && (
        <div className="builder-step" data-testid="builder-class">
          <ul className="builder-choices" aria-label="Classes">
            {o.classes.map(({ option: c, ask }) => (
              <BuilderChoice
                key={c.key}
                group="builder-class"
                checked={classKey === c.key}
                onPick={() => {
                  setClassKey(c.key);
                  setSubclassKey('');
                  setClassSkills([]);
                  setChoicePicks({});
                  setPicks([]);
                  setSpellKeys([]);
                }}
                title={
                  <>
                    {c.name}
                    <AskYourGm ask={ask} />
                  </>
                }
                detail={
                  <>
                    d{c.hitDie} · saves {c.saves.map((a) => ABILITY_NAMES[a]).join(', ')}
                    {bookOf(c) ? ` · ${bookOf(c)}` : ''}
                  </>
                }
              />
            ))}
          </ul>
          {cls && needsSubclass && (
            <label className="field">
              Subclass (chosen at 1st level)
              <select
                aria-label="Subclass"
                value={subclassKey}
                onChange={(e) => setSubclassKey(e.target.value)}
              >
                <option value="">Choose a subclass…</option>
                {subclasses.map((s) => (
                  <option
                    key={s.option.key}
                    value={s.option.key}
                    title={s.ask ? ASK_TITLE : undefined}
                  >
                    {s.option.name}
                    {bookOf(s.option) ? ` · ${bookOf(s.option)}` : ''}
                    {s.ask ? ' · Ask your GM' : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
          {cls && <ClassSkills cls={cls.option} picked={classSkills} onChange={setClassSkills} />}
        </div>
      )}

      {step === 'race' && (
        <div className="builder-step" data-testid="builder-race">
          <ul className="builder-choices" aria-label="Races">
            {o.races.map(({ option: r, ask }) => (
              <BuilderChoice
                key={r.key}
                group="builder-race"
                checked={raceKey === r.key}
                onPick={() => {
                  setRaceKey(r.key);
                  setSubraceKey(r.subraces[0]?.key ?? '');
                  setChosen([]);
                  setLanguages(r.languages);
                }}
                title={
                  <>
                    {r.name}
                    <AskYourGm ask={ask} />
                  </>
                }
                detail={
                  <>
                    {Object.entries(r.increase.fixed)
                      .map(([a, n]) => `${abbr(a as Ability)} +${n}`)
                      .join(', ')}
                    {r.increase.choose ? ` · +1 to ${r.increase.choose} more` : ''} · {r.size} ·
                    speed {r.speed}
                  </>
                }
              />
            ))}
          </ul>
          {race && race.option.subraces.length > 0 && (
            <fieldset className="builder-increase">
              <legend>Subrace</legend>
              {race.option.subraces.map((s) => (
                <label key={s.key} className="field inline">
                  <input
                    type="radio"
                    name="builder-subrace"
                    checked={subraceKey === s.key}
                    onChange={() => setSubraceKey(s.key)}
                  />
                  {s.name}
                  <span className="muted small">
                    {' '}
                    {Object.entries(s.increase.fixed)
                      .map(([a, n]) => `${abbr(a as Ability)} +${n}`)
                      .join(', ')}
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {race && race.option.increase.choose > 0 && (
            <fieldset className="builder-increase">
              <legend>
                +1 to {race.option.increase.choose} abilities of your choice ({chosen.length}{' '}
                chosen)
              </legend>
              {raiseable.map((a) => {
                const on = chosen.includes(a);
                return (
                  <label key={a} className="field inline">
                    <input
                      type="checkbox"
                      aria-label={`Plus 1 to ${ABILITY_NAMES[a]}`}
                      checked={on}
                      disabled={!on && chosen.length >= race.option.increase.choose}
                      onChange={(e) =>
                        setChosen((list) =>
                          e.target.checked ? [...list, a] : list.filter((x) => x !== a),
                        )
                      }
                    />
                    {abbr(a)}
                  </label>
                );
              })}
            </fieldset>
          )}
          {race && (
            <label className="field">
              Languages
              <input
                type="text"
                aria-label="Languages"
                className="wide-input"
                value={languages}
                onChange={(e) => setLanguages(e.target.value)}
              />
            </label>
          )}
        </div>
      )}

      {step === 'background' && (
        <div className="builder-step" data-testid="builder-background">
          <p className="muted small">
            A background gives skills, equipment and a feature. The 2024 backgrounds are offered the
            2014 way: their skills, tool and equipment, without their increase or feat.
          </p>
          <ul className="builder-choices" aria-label="Backgrounds">
            {backgrounds.map((b) => (
              <BuilderChoice
                key={b.id}
                group="builder-background"
                checked={backgroundKey === b.id}
                onPick={() => {
                  setBackgroundKey(b.id);
                  setBackgroundKit('');
                }}
                title={
                  <>
                    {b.option.name}
                    {b.newer && (
                      <>
                        {' '}
                        <span className="badge">2024</span>
                      </>
                    )}
                    <AskYourGm ask={b.ask} />
                  </>
                }
                detail={b.option.skills.join(', ')}
              />
            ))}
          </ul>
        </div>
      )}

      {step === 'abilities' && (
        <div className="builder-step" data-testid="builder-abilities">
          <AbilityScoreFields scores={abilityScores} />
          {scores && (
            <p className="small" data-testid="final-scores">
              With {subrace?.name ?? race?.option.name}:{' '}
              {ABILITIES.map(
                (a) => `${abbr(a)} ${scores[a]} (${signed(scoreModifier(scores[a]))})`,
              ).join(' · ')}
            </p>
          )}
        </div>
      )}

      {step === 'features' && cls && (
        <FeaturesStep
          className={cls.option.name}
          choices={choices}
          picks={choicePicks}
          onChange={setChoicePicks}
        />
      )}

      {step === 'equipment' && cls && background && (
        <div className="builder-step" data-testid="builder-equipment">
          <fieldset className="builder-kits">
            <legend>{cls.option.name}</legend>
            {(cls.option.equipmentLines ?? []).map((line, i) => {
              const choices = equipmentChoices2014(line);
              if (choices.length === 1) {
                return (
                  <p key={line} className="small">
                    {choices[0]}
                  </p>
                );
              }
              return (
                <div key={line} className="row wraps" role="radiogroup" aria-label={line}>
                  {choices.map((c, j) => (
                    <label key={c} className="field inline">
                      <input
                        type="radio"
                        name={`builder-line-${i}`}
                        checked={(picks[i] ?? 0) === j}
                        onChange={() =>
                          setPicks((list) => {
                            const out = [...list];
                            out[i] = j;
                            return out;
                          })
                        }
                      />
                      {c}
                    </label>
                  ))}
                </div>
              );
            })}
          </fieldset>
          <fieldset className="builder-kits">
            <legend>{background.option.name}</legend>
            {background.option.equipment.length > 1 ? (
              <KitOptions
                kind="background"
                kits={background.option.equipment}
                picked={backgroundKit}
                onPick={setBackgroundKit}
              />
            ) : (
              <p className="small">{background.option.equipment[0] ?? 'No equipment listed.'}</p>
            )}
          </fieldset>
          {built && <KitSummary sheet={built.sheet} />}
        </div>
      )}

      {step === 'spells' && cls && (
        <SpellsStep
          filter={spellFilter}
          onFilter={setSpellFilter}
          groups={[
            {
              id: 'cantrips',
              label: 'Cantrips',
              count: counts.cantrips,
              spells: classSpells.filter((s) => s.data.level === 0),
            },
            {
              id: 'spells',
              label: counts.spellbook
                ? 'Spellbook'
                : counts.prepares
                  ? 'Prepared spells'
                  : 'Spells known',
              count: spellPicks,
              spells: classSpells.filter((s) => s.data.level === 1),
            },
          ]}
          picked={spellKeys}
          onChange={setSpellKeys}
        >
          From the {cls.option.name} spell list.{' '}
          {counts.spellbook
            ? `Your spellbook holds ${counts.spellbook} 1st-level spells; you prepare ${counts.spells} of them, the first you pick.`
            : counts.prepares
              ? 'You prepare these from your class’s list, and can change them after a long rest.'
              : 'These are the spells you know.'}
        </SpellsStep>
      )}

      {step === 'review' && built && (
        <ReviewStep
          name={name}
          sheet={built.sheet}
          build={built.build}
          edition="2014"
          campaign={campaign}
          onEdit={() => setStep('class')}
        />
      )}
    </BuilderFrame>
  );
}
