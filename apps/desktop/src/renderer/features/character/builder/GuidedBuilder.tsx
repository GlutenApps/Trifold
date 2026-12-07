import { useState } from 'react';
import {
  ABILITY_NAMES,
  buildSheet2024,
  featCategory,
  maxSpellLevel,
  spellCounts,
  scoreModifier,
  withBackgroundIncrease,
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
import { AskYourGm } from './BuildingFor';
import { choiceContext, picksOf, type PicksByFeature } from './ClassChoices';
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
 * The guided builder (docs/BUILDER.md): a 2024-rules character by choosing, in the SRD's order:
 * class, origin, ability scores, the class's choices, equipment and spells, then a review of the
 * sheet it will write. Nothing is saved before Finish. The frame and the steps the 2014 builder
 * has too are in `builderParts`.
 */

type Step = 'class' | 'origin' | 'abilities' | 'features' | 'equipment' | 'spells' | 'review';
/**
 * The steps in order; Features only for a class with a choice at 1st level (ADR 0085), Spells
 * only for a class that casts at 1st level.
 */
const STEPS: Array<{ id: Step; label: string }> = [
  { id: 'class', label: 'Class' },
  { id: 'origin', label: 'Origin' },
  { id: 'abilities', label: 'Ability scores' },
  { id: 'features', label: 'Features' },
  { id: 'equipment', label: 'Equipment' },
  { id: 'spells', label: 'Spells' },
  { id: 'review', label: 'Review' },
];

export function GuidedBuilder({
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
      empty={(options) => options.classes.length === 0 || options.backgrounds.length === 0}
      emptyHint={
        campaign
          ? `${campaign.name}’s Player Character Content gives no 2024 class or background to build from. Ask your GM, or start with a blank sheet.`
          : 'The guided builder found no 2024 class or background to build from. The bundled 2024 SRD may be switched off: switch it on under Library › Compendium › Sources › Files, or start with a blank sheet.'
      }
    >
      {(options) => (
        <BuilderSteps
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

function BuilderSteps({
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
  const [step, setStep] = useState<Step>('class');
  const [classKey, setClassKey] = useState('');
  const [classSkills, setClassSkills] = useState<Skill[]>([]);
  /** The options picked for the class's 1st-level choice features (ADR 0085). */
  const [choicePicks, setChoicePicks] = useState<PicksByFeature>({});
  const [backgroundKey, setBackgroundKey] = useState('');
  const [speciesKey, setSpeciesKey] = useState('');
  /** Legacy options (docs/BUILDER.md): SRD 5.1 backgrounds and species, used the 2024 way. */
  const [legacy, setLegacy] = useState(false);
  const [originFeatKey, setOriginFeatKey] = useState('');
  /** A legacy background's +1 to three abilities, picked from all six. */
  const [threeAbilities, setThreeAbilities] = useState<Ability[]>([]);
  const [size, setSize] = useState<'Small' | 'Medium'>('Medium');
  const [languages, setLanguages] = useState('Common');
  const abilityScores = useAbilityScores();
  const { method, baseScores } = abilityScores;
  const [increaseMode, setIncreaseMode] = useState<'twoOne' | 'all'>('twoOne');
  const [plus2, setPlus2] = useState<Ability | ''>('');
  const [plus1, setPlus1] = useState<Ability | ''>('');
  /** The starting equipment options picked ("A: …"); option A until changed. */
  const [classKit, setClassKit] = useState('');
  const [backgroundKit, setBackgroundKit] = useState('');
  /** The cantrips and prepared spells picked, by record key. */
  const [spellKeys, setSpellKeys] = useState<string[]>([]);
  const [spellFilter, setSpellFilter] = useState('');

  const cls = options.classes.find((c) => c.option.key === classKey);
  // A key names its edition, since a 2014 and a 2024 background can share one.
  const pickKey = (o: { key: string; legacy?: boolean }) =>
    `${o.legacy ? '2014' : '2024'}:${o.key}`;
  const backgroundList = [...options.backgrounds, ...(legacy ? options.legacyBackgrounds : [])];
  const speciesList = [...options.species, ...(legacy ? options.legacySpecies : [])];
  const background = backgroundList.find((b) => pickKey(b.option) === backgroundKey);
  const originFeats = options.feats.filter((f) => featCategory(f) === 'origin');
  const originFeat = originFeats.find((f) => f.key === originFeatKey);
  /** The abilities the increase may go to: the background's three, or any for a legacy one. */
  const increaseAbilities = background?.option.legacy
    ? ABILITIES
    : (background?.option.abilities ?? []);
  // Casters pick cantrips and prepared spells at 1st level, from their class's list.
  const counts = cls ? spellCounts(cls.option, 1) : { cantrips: 0, prepared: 0 };
  const topLevel = cls ? maxSpellLevel(cls.option, 1) : 0;
  const classSpells = cls
    ? options.spells.filter(
        (s) =>
          spellOnClassList(s, cls.option.name) &&
          (s.data.level === 0 ? counts.cantrips > 0 : s.data.level <= topLevel),
      )
    : [];
  const casts = counts.cantrips + counts.prepared > 0 && classSpells.length > 0;
  // The class's choices at 1st level, from the skills its background and class give so far.
  const choices =
    cls?.option.choices?.(
      1,
      choiceContext(
        options.feats,
        options.items,
        skillsSoFar(background?.option.skills ?? [], classSkills),
      ),
    ) ?? [];
  const picks = picksOf(choices, choicePicks);
  const steps = STEPS.filter(
    (x) => (x.id !== 'spells' || casts) && (x.id !== 'features' || choices.length > 0),
  );
  const species = speciesList.find((s) => pickKey(s.option) === speciesKey);

  const increase: CharacterBuild['increase'] | null = !background
    ? null
    : increaseMode === 'all'
      ? background.option.legacy
        ? threeAbilities.length === 3
          ? { all: [...threeAbilities] }
          : null
        : { all: [...background.option.abilities] }
      : plus2 && plus1 && plus2 !== plus1
        ? { plus2, plus1 }
        : null;

  const ready: Record<Step, boolean> = {
    class: !!cls && classSkills.length === cls.option.skills.choose,
    origin: !!background && !!species && (!background.option.legacy || !!originFeat),
    abilities: abilityScores.ready && !!increase,
    features: !!picks,
    equipment: true,
    spells: true,
    review: true,
  };

  const built =
    cls && background && species && baseScores && increase
      ? buildSheet2024({
          newId: ulid,
          edition: '2024',
          cls: cls.option,
          classRef: cls.ref,
          background: background.option,
          backgroundRef: background.ref,
          featText:
            options.feats.find(
              (f) => f.displayName.toLowerCase() === background.option.featName.toLowerCase(),
            )?.data.text ?? '',
          species: species.option,
          speciesRef: species.ref,
          ...(background.option.legacy && originFeat
            ? {
                originFeat: {
                  ref: refOf(originFeat),
                  text: originFeat.data.text,
                },
              }
            : {}),
          size,
          abilityMethod: method,
          baseScores,
          increase,
          classSkills,
          languages,
          ...(picks?.length ? { picks } : {}),
          classEquipment: classKit || cls.option.equipment[0] || '',
          backgroundEquipment: backgroundKit || background.option.equipment[0] || '',
          items: options.items,
          spells: spellKeys.flatMap((key) => {
            const r = options.spells.find((x) => x.key === key);
            return r
              ? [
                  {
                    ref: refOf(r),
                    level: r.data.level,
                  },
                ]
              : [];
          }),
        })
      : null;

  return (
    <BuilderFrame
      name={name}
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
          <p className="muted small">Your class decides your hit points, training and features.</p>
          <ul className="builder-choices" aria-label="Classes">
            {options.classes.map(({ option: c, ask }) => (
              <BuilderChoice
                key={c.key}
                group="builder-class"
                checked={classKey === c.key}
                onPick={() => {
                  setClassKey(c.key);
                  setClassSkills([]);
                  setChoicePicks({});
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
                    d{c.hitDie} · {c.primaryAbility} · saves{' '}
                    {c.saves.map((a) => ABILITY_NAMES[a]).join(', ')}
                    {bookOf(c) ? ` · ${bookOf(c)}` : ''}
                  </>
                }
              />
            ))}
          </ul>
          {cls && <ClassSkills cls={cls.option} picked={classSkills} onChange={setClassSkills} />}
        </div>
      )}

      {step === 'origin' && (
        <div className="builder-step" data-testid="builder-origin">
          {(options.legacyBackgrounds.length > 0 || options.legacySpecies.length > 0) && (
            <label className="field inline">
              <input
                type="checkbox"
                checked={legacy}
                onChange={(e) => {
                  setLegacy(e.target.checked);
                  if (!e.target.checked) {
                    if (backgroundKey.startsWith('2014:')) setBackgroundKey('');
                    if (speciesKey.startsWith('2014:')) setSpeciesKey('');
                  }
                }}
              />
              Include legacy (2014) backgrounds and species, used the 2024 way
            </label>
          )}
          <h3>Background</h3>
          <ul className="builder-choices" aria-label="Backgrounds">
            {backgroundList.map(({ option: b, ask }) => (
              <BuilderChoice
                key={pickKey(b)}
                group="builder-background"
                checked={backgroundKey === pickKey(b)}
                onPick={() => {
                  setBackgroundKey(pickKey(b));
                  setPlus2('');
                  setPlus1('');
                  setThreeAbilities([]);
                }}
                title={
                  <>
                    {b.name}
                    {b.legacy && (
                      <>
                        {' '}
                        <span className="badge">legacy</span>
                      </>
                    )}
                    <AskYourGm ask={ask} />
                  </>
                }
                detail={
                  b.legacy
                    ? `Any three abilities · an origin feat · ${b.skills.join(', ')}`
                    : `${b.abilities.map(abbr).join(', ')} · ${b.feat} · ${b.skills.join(', ')}`
                }
              />
            ))}
          </ul>
          {background?.option.legacy && (
            <label className="field">
              Origin feat
              <select
                aria-label="Origin feat"
                value={originFeatKey}
                onChange={(e) => setOriginFeatKey(e.target.value)}
              >
                <option value="">Choose an origin feat…</option>
                {originFeats.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.displayName}
                  </option>
                ))}
              </select>
            </label>
          )}
          <h3>Species</h3>
          <ul className="builder-choices" aria-label="Species">
            {speciesList.map(({ option: s, ask }) => (
              <BuilderChoice
                key={pickKey(s)}
                group="builder-species"
                checked={speciesKey === pickKey(s)}
                onPick={() => {
                  setSpeciesKey(pickKey(s));
                  setSize(s.sizes.includes('Medium') ? 'Medium' : s.sizes[0]!);
                }}
                title={
                  <>
                    {s.name}
                    {s.legacy && (
                      <>
                        {' '}
                        <span className="badge">legacy</span>
                      </>
                    )}
                    <AskYourGm ask={ask} />
                  </>
                }
                detail={
                  <>
                    {s.sizes.join(' or ')} · speed {s.speed} ·{' '}
                    {s.traits.map((t) => t.name).join(', ')}
                  </>
                }
              />
            ))}
          </ul>
          {species && species.option.sizes.length > 1 && (
            <label className="field inline">
              Size
              <select
                aria-label="Size"
                value={size}
                onChange={(e) => setSize(e.target.value as 'Small' | 'Medium')}
              >
                {species.option.sizes.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          )}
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
        </div>
      )}

      {step === 'abilities' && (
        <div className="builder-step" data-testid="builder-abilities">
          <AbilityScoreFields scores={abilityScores} />
          {background && (
            <fieldset className="builder-increase">
              <legend>
                {background.option.legacy
                  ? `${background.option.name} raises any abilities`
                  : `${background.option.name} raises ${background.option.abilities.map(abbr).join(', ')}`}
              </legend>
              <label className="field inline">
                <input
                  type="radio"
                  name="builder-increase"
                  checked={increaseMode === 'twoOne'}
                  onChange={() => setIncreaseMode('twoOne')}
                />
                +2 to one and +1 to another
              </label>
              <label className="field inline">
                <input
                  type="radio"
                  name="builder-increase"
                  checked={increaseMode === 'all'}
                  onChange={() => setIncreaseMode('all')}
                />
                +1 to all three
              </label>
              {increaseMode === 'all' && background.option.legacy && (
                <div className="row">
                  {ABILITIES.map((a) => {
                    const on = threeAbilities.includes(a);
                    return (
                      <label key={a} className="field inline">
                        <input
                          type="checkbox"
                          aria-label={`Plus 1 to ${ABILITY_NAMES[a]}`}
                          checked={on}
                          disabled={!on && threeAbilities.length >= 3}
                          onChange={(e) =>
                            setThreeAbilities((list) =>
                              e.target.checked ? [...list, a] : list.filter((x) => x !== a),
                            )
                          }
                        />
                        {abbr(a)}
                      </label>
                    );
                  })}
                </div>
              )}
              {increaseMode === 'twoOne' && (
                <div className="row">
                  <select
                    aria-label="Plus 2"
                    value={plus2}
                    onChange={(e) => setPlus2(e.target.value as Ability)}
                  >
                    <option value="">+2 to…</option>
                    {increaseAbilities.map((a) => (
                      <option key={a} value={a}>
                        {ABILITY_NAMES[a]}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Plus 1"
                    value={plus1}
                    onChange={(e) => setPlus1(e.target.value as Ability)}
                  >
                    <option value="">+1 to…</option>
                    {increaseAbilities
                      .filter((a) => a !== plus2)
                      .map((a) => (
                        <option key={a} value={a}>
                          {ABILITY_NAMES[a]}
                        </option>
                      ))}
                  </select>
                </div>
              )}
            </fieldset>
          )}
          {baseScores && increase && (
            <p className="small" data-testid="final-scores">
              {ABILITIES.map((a) => {
                const v = withBackgroundIncrease(baseScores, increase)[a];
                return `${abbr(a)} ${v} (${signed(scoreModifier(v))})`;
              }).join(' · ')}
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
          <p className="muted small">
            Your class and your background each give a choice of starting equipment, or its worth in
            gold. Armour and weapons set your AC and attacks.
          </p>
          {(
            [
              ['class', cls.option.name, cls.option.equipment, classKit, setClassKit],
              [
                'background',
                background.option.name,
                background.option.equipment,
                backgroundKit,
                setBackgroundKit,
              ],
            ] as const
          ).map(([kind, label, kits, picked, setPicked]) => (
            <fieldset key={kind} className="builder-kits">
              <legend>{label}</legend>
              {kits.length === 0 ? (
                <p className="muted small">No starting equipment listed.</p>
              ) : (
                <KitOptions kind={kind} kits={kits} picked={picked} onPick={setPicked} />
              )}
            </fieldset>
          ))}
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
              id: 'prepared',
              label: 'Prepared spells',
              count: counts.prepared,
              spells: classSpells.filter((s) => s.data.level > 0),
            },
          ]}
          picked={spellKeys}
          onChange={setSpellKeys}
        >
          From the {cls.option.name} spell list. You can change them later on the sheet.
        </SpellsStep>
      )}

      {step === 'review' && built && (
        <ReviewStep
          name={name}
          sheet={built.sheet}
          build={built.build}
          edition="2024"
          campaign={campaign}
          onEdit={() => setStep('class')}
        />
      )}
    </BuilderFrame>
  );
}
