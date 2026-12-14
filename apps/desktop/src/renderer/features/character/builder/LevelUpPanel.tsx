import { useState } from 'react';
import {
  ABILITY_NAMES,
  castingAbilityOf,
  chosenImprovement,
  currentLog,
  featAbilityChoice,
  findClass,
  homeCastingClass,
  levelUpBlocked,
  levelUpClasses,
  levelUpFeats,
  levelUpHitPoints,
  levelUpSheet,
  levelUpSlotsByHand,
  levelUpSpells,
  levelUpSubclass,
  logFromSheet,
  multiclassGain,
  multiclassGainText,
  newFeaturesAt,
  rowOwner,
  rowsForClass,
  normalizeKey,
  outsideCastersReason,
  SKILL_NAMES,
  skillKey,
} from '@trifold/rules';
import {
  ABILITIES,
  type Ability,
  type Character,
  type CharacterBuild,
  type Sheet,
  type Skill,
  SKILLS,
} from '@trifold/schema';
import { bookOf, useContentFor } from '../classDefinitions';
import {
  ClassChoices,
  choiceContext,
  levelChoices,
  levelSwaps,
  LevelSwaps,
  picksOf,
  swapPicksOf,
  type PicksByFeature,
} from './ClassChoices';
import { rollOnSheet } from '../sheetRolls';
import { refOf, useBuilderOptions, type BuilderOptions } from './options';
import { ASK_TITLE } from './BuildingFor';
import { ulid } from 'ulid';

/**
 * Level up (docs/BUILDER.md, ADR 0085): one level in a character's class, from whichever book
 * defines it. Hit points fixed or rolled, the new features listed, the subclass at its level, an
 * option for each choice feature, an ability score improvement or a feat at ASI levels, and the
 * new cantrips and prepared spells; spell slots and limited uses follow the class. A character
 * the builder did not make gets its log built from the sheet the first time (ADR 0085 §4).
 * Nothing changes until Level up is pressed.
 */

export function LevelUpPanel({
  character,
  onApply,
  onClose,
}: {
  character: Character;
  onApply(sheet: Sheet, build: CharacterBuild): void;
  onClose(): void;
}) {
  // In the content set of the campaign the character plays in (ADR 0086).
  const { options, error } = useBuilderOptions(useContentFor(character));
  if (error) {
    return (
      <div className="banner error" role="alert">
        <span>Level up could not read the class rules: {error}</span>
        <button type="button" className="btn small" onClick={onClose}>
          Close
        </button>
      </div>
    );
  }
  if (!options) return <p className="muted small">Reading the class rules…</p>;
  return (
    <LevelUpBody character={character} options={options} onApply={onApply} onClose={onClose} />
  );
}

function LevelUpBody({
  character,
  options,
  onApply,
  onClose,
}: {
  character: Character;
  options: BuilderOptions;
  onApply(sheet: Sheet, build: CharacterBuild): void;
  onClose(): void;
}) {
  const sheet = character.sheet!;
  // The character's log, while it still fits the sheet's class (ADR 0085 §4).
  const build = currentLog(sheet, character.build);
  // A 2014 character levels from the 2014 classes and the SRD 5.1's spells and feats
  // (docs/BUILDER.md, phase 8).
  const legacy = (build?.edition ?? character.edition) === '2014';
  const lists = legacy
    ? options.srd2014
    : {
        classes: options.classes,
        subclasses: options.subclasses,
        spells: options.spells,
        feats: options.feats,
        items: options.items,
      };
  // The SRD 5.1's prerequisites table; the 2024 classes name their primary ability.
  const prerequisites = legacy ? options.srd2014.prerequisites : undefined;
  const definitions = {
    classes: lists.classes.map((c) => c.option),
    subclasses: lists.subclasses.map((s) => s.option),
  };
  // The class the character started in (ADR 0085 item 6): the log's; asked once for a sheet
  // with several classes and no log; the only class otherwise.
  const [startAnswer, setStartAnswer] = useState<number | null>(null);
  // The class this level is in: one of the sheet's (by row), or a new one (by key).
  const [into, setInto] = useState<string>('');
  const { named, offeredFor, rowRef, startRow, target, row, cls, isStart, level, newClasses } =
    levelUpClasses({
      sheet,
      build,
      classes: lists.classes,
      prerequisites,
      startAnswer,
      into,
    });
  const [hpMode, setHpMode] = useState<'fixed' | 'roll'>('fixed');
  const [rolled, setRolled] = useState<number | null>(null);
  const [subclassKey, setSubclassKey] = useState('');
  const [picks, setPicks] = useState<PicksByFeature>({});
  const [swapChoice, setSwapChoice] = useState<Record<string, string>>({});
  const [impKind, setImpKind] = useState<'plus2' | 'plus1' | 'feat'>('plus2');
  const [a1, setA1] = useState<Ability | ''>('');
  const [a2, setA2] = useState<Ability | ''>('');
  const [featKey, setFeatKey] = useState('');
  const [featAbility, setFeatAbility] = useState<Ability | ''>('');
  const [spellKeys, setSpellKeys] = useState<string[]>([]);
  // A new class's skill and tool, where its multiclass proficiencies leave one to pick.
  const [mcSkill, setMcSkill] = useState<Skill | ''>('');
  const [mcTool, setMcTool] = useState('');

  if (!startRow && named.length > 1) {
    return (
      <section className="inset-panel level-up" aria-label="Level up" data-testid="level-up">
        <fieldset className="builder-increase">
          <legend>Which class did this character start in?</legend>
          <p className="muted small">
            The first class gives its saving throws and all its proficiencies; a later one gives
            only some. Asked once, and kept with the character.
          </p>
          {named.map((r, i) => (
            <label key={i} className="field inline">
              <input
                type="radio"
                name="levelup-start"
                checked={startAnswer === i}
                onChange={() => setStartAnswer(i)}
              />
              {r.name} {r.level}
            </label>
          ))}
        </fieldset>
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </section>
    );
  }

  if (!cls) {
    return (
      <div className="banner warn" role="alert">
        <span>
          {levelUpBlocked(
            sheet,
            build,
            lists.classes.map((c) => c.option),
          ) ?? 'Level up could not find this character’s class. Add the level by hand.'}
        </span>
        <button type="button" className="btn small" onClick={onClose}>
          Close
        </button>
      </div>
    );
  }

  const option = cls.option;
  // The subclass the character has in this class: the log's, or the one the sheet names.
  const { atSubclass, subclasses, currentSub } = levelUpSubclass({
    build,
    cls,
    row,
    isStart,
    level,
    subclasses: lists.subclasses,
  });
  const subclass = subclasses.find((s) => s.option.key === subclassKey) ?? currentSub;
  // Choice features (ADR 0085): a book's options, or the SRD's from the feats, the weapons and
  // the skills the character has; then the subclass's own.
  const choices = levelChoices(
    option,
    subclass?.option,
    level,
    choiceContext(lists.feats, lists.items, sheet.skills, build, option, sheet.otherProficiencies),
  );
  const picked = picksOf(choices, picks);
  // A pick a new level in the class may change (a 2024 Fighter's Fighting Style): not on the
  // first level in a class, which makes the pick instead.
  const swaps = row
    ? levelSwaps(
        option,
        choiceContext(lists.feats, lists.items, sheet.skills, build, option),
        sheet.features,
        level,
      )
    : [];
  const swapped = swapPicksOf(swaps, swapChoice, picks);
  const atAsi = option.asiLevels.includes(level);
  const feats = levelUpFeats(lists.feats);
  const feat = feats.find((f) => f.key === featKey);
  // A feat's own +1 (ADR 0085): the abilities its text names that are not at its cap yet.
  const featAbilityPick = featAbilityChoice(feat, sheet.abilities, featAbility);
  const { choices: featChoices, pick: featPick } = featAbilityPick;
  const improvement = chosenImprovement({
    atAsi,
    kind: impKind,
    first: a1,
    second: a2,
    feat: feat ? { ref: refOf(feat), text: feat.data.text } : undefined,
    featAbility: featAbilityPick,
  });
  // The level's hit points, with what a higher Constitution modifier adds to every level and
  // what features that add hit points give for the new one (ADR 0085 §3).
  const hp = levelUpHitPoints({ sheet, cls: option, mode: hpMode, rolled, improvement });
  const { con, fixed, hitPoints, conHp } = hp;

  // New spells this level: the class table's counts now, less what the sheet already has. With
  // several classes, the spells this class has are those on its list (ADR 0085 item 6).
  const { more, classSpells } = levelUpSpells({
    sheet,
    cls: option,
    level,
    edition: legacy ? '2014' : '2024',
    spells: lists.spells,
    byList: named.length > 1 || !row,
    // The class the sheet's spells that name none were learned as.
    home: homeCastingClass(sheet, (r) => {
      const cls = findClass(r, definitions);
      return cls ? (castingAbilityOf(cls, legacy ? '2014' : '2024') ?? null) : null;
    }),
  });
  // The same test Level up applies (`featureIsNew`): a feature the sheet lists is not added
  // again, unless the class gives the name once more at this level with other text.
  // With several classes, another class's rows are its own (rules-character#3).
  const owner = rowOwner(
    sheet.classes,
    { name: option.name, subclass: subclass?.option.name },
    legacy ? '2014' : '2024',
  );
  const usesNames = [
    ...(option.uses?.(level, sheet.abilities) ?? []),
    ...(subclass?.option.uses?.(level, sheet.abilities) ?? []),
  ].map((u) => u.name);
  const newFeatures = newFeaturesAt(
    rowsForClass(sheet.features, owner, usesNames),
    option,
    subclass?.option,
    level,
  );
  const book = bookOf(option);
  // A character the builder did not make gets its log from the sheet (ADR 0085 §4).
  const levelBuild =
    build ??
    logFromSheet(
      sheet,
      character.edition,
      startRow ? rowRef(startRow) : cls.ref,
      isStart && currentSub ? currentSub.ref : undefined,
      named.filter((r) => r !== startRow).map((r) => ({ class: rowRef(r) })),
    );
  const levelSubclass = subclass && (atSubclass || currentSub) ? { subclass } : {};
  // Classes that cast outside the multiclass rules: Level up leaves the slots as they are.
  const byHand = levelUpSlotsByHand({
    sheet,
    build: levelBuild,
    cls: option,
    classRef: cls.ref,
    definitions,
    ...levelSubclass,
  });

  // A new class's proficiencies (ADR 0085 item 6): the multiclass rules' list for its edition.
  const gain = row
    ? null
    : multiclassGain(
        option,
        legacy ? '2014' : '2024',
        legacy ? options.srd2014.multiclassGains : undefined,
      );
  const mcSkills: Skill[] = !gain?.skill
    ? []
    : (gain.skill === 'any' || option.skills.from === 'any'
        ? [...SKILLS]
        : option.skills.from.flatMap((n) => {
            const k = skillKey(n);
            return k ? [k] : [];
          })
      ).filter((k) => !sheet.skills[k]);
  const mcReady = (!mcSkills.length || !!mcSkill) && (!gain?.toolChoice || !!mcTool.trim());

  const ready =
    mcReady &&
    hitPoints !== null &&
    (!atSubclass || !!subclass) &&
    (!atAsi || !!improvement) &&
    !!picked &&
    level <= 20;

  return (
    <section
      className="inset-panel level-up"
      aria-label={`Level up to ${level}`}
      data-testid="level-up"
    >
      <div className="panel-head">
        <strong>
          Level up to {option.name} {level}
        </strong>
        {book && <span className="muted small">{book}</span>}
      </div>

      <label className="field">
        Level up in
        <select
          aria-label="Level up in"
          value={target}
          onChange={(e) => {
            // Another class: its own subclass, choices, improvement, spells and hit die.
            setInto(e.target.value);
            setRolled(null);
            setSubclassKey('');
            setPicks({});
            setSpellKeys([]);
            setFeatKey('');
            setA1('');
            setA2('');
            setMcSkill('');
            setMcTool('');
          }}
        >
          {sheet.classes.map((r, i) => {
            if (!normalizeKey(r.name)) return null;
            const known = !!offeredFor(r);
            return (
              <option key={`row:${i}`} value={`row:${i}`} disabled={!known || r.level >= 20}>
                {r.name} {r.level + 1}
                {known ? '' : ' (not in this character’s books)'}
              </option>
            );
          })}
          {newClasses.length > 0 && (
            <optgroup label="A new class (multiclassing)">
              {newClasses.map(({ c, unmet }) => (
                <option
                  key={c.option.key}
                  value={`new:${c.option.key}`}
                  disabled={unmet.length > 0}
                >
                  {c.option.name} 1{unmet.length ? ` (needs ${unmet.join('; ')})` : ''}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      {!row && !gain && (
        <p className="small muted" data-testid="levelup-new-class">
          A new class gives only some of its starting proficiencies, as its book says: add them on
          the sheet. Its saving throws and starting equipment are not added.
        </p>
      )}
      {gain && (
        <fieldset className="builder-increase" data-testid="levelup-new-class">
          <legend>Proficiencies from {option.name}</legend>
          <p className="small muted">
            {multiclassGainText(gain, option.name) || 'None'}. A new class gives only these; its
            saving throws and starting equipment are not added.
          </p>
          {mcSkills.length > 0 && (
            <label className="field">
              Skill
              <select
                aria-label={`Skill from ${option.name}`}
                value={mcSkill}
                onChange={(e) => setMcSkill(e.target.value as Skill | '')}
              >
                <option value="">Choose…</option>
                {mcSkills.map((k) => (
                  <option key={k} value={k}>
                    {SKILL_NAMES[k]}
                  </option>
                ))}
              </select>
            </label>
          )}
          {gain.toolChoice && (
            <label className="field">
              {gain.toolChoice}
              <input
                type="text"
                aria-label={`${gain.toolChoice} from ${option.name}`}
                value={mcTool}
                maxLength={80}
                onChange={(e) => setMcTool(e.target.value)}
              />
            </label>
          )}
        </fieldset>
      )}

      <fieldset className="builder-increase">
        <legend>Hit points</legend>
        <label className="field inline">
          <input
            type="radio"
            name="levelup-hp"
            checked={hpMode === 'fixed'}
            onChange={() => setHpMode('fixed')}
          />
          Fixed: {fixed}
        </label>
        <label className="field inline">
          <input
            type="radio"
            name="levelup-hp"
            checked={hpMode === 'roll'}
            onChange={() => setHpMode('roll')}
          />
          Roll d{option.hitDie} {con >= 0 ? `+ ${con}` : `− ${-con}`}
        </label>
        {hpMode === 'roll' && (
          <button
            type="button"
            className="btn small"
            // Rolled here and logged here, never at the table, even with Table rolls on: the panel
            // needs the number at once. The log row is the die alone; Constitution is added below.
            onClick={() =>
              setRolled(
                rollOnSheet(`Hit points, ${option.name} level ${level}`, `1d${option.hitDie}`, {
                  actor: character.name,
                  actorId: character.id,
                }).total,
              )
            }
          >
            {rolled === null ? 'Roll' : `Rolled ${rolled}: roll again`}
          </button>
        )}
        {hitPoints !== null && (
          <span className="small" data-testid="levelup-hp">
            +{hp.gain} HP
            {conHp > 0 ? ` (${conHp} from the higher Constitution)` : ''}, {hp.maxHp} in all
          </span>
        )}
      </fieldset>

      {newFeatures.length > 0 && (
        <p className="small">New features: {newFeatures.map((f) => f.name).join(', ')}</p>
      )}

      <ClassChoices choices={choices} picks={picks} onChange={setPicks} />
      <LevelSwaps swaps={swaps} chosen={swapChoice} taken={picks} onChange={setSwapChoice} />

      {atSubclass && (
        <label className="field">
          Subclass
          <select
            aria-label="Subclass"
            value={subclassKey}
            onChange={(e) => setSubclassKey(e.target.value)}
          >
            <option value="">Choose a subclass…</option>
            {subclasses.map((s) => {
              const from = bookOf(s.option);
              return (
                <option
                  key={s.option.key}
                  value={s.option.key}
                  title={s.ask ? ASK_TITLE : undefined}
                >
                  {s.option.name}
                  {from ? ` · ${from}` : ''}
                  {s.ask ? ' · Ask your GM' : ''}
                </option>
              );
            })}
          </select>
        </label>
      )}

      {atAsi && (
        <fieldset className="builder-increase">
          <legend>Ability score improvement or a feat</legend>
          {(
            [
              ['plus2', '+2 to one ability'],
              ['plus1', '+1 to two abilities'],
              ['feat', 'A feat'],
            ] as const
          ).map(([id, label]) => (
            <label key={id} className="field inline">
              <input
                type="radio"
                name="levelup-imp"
                checked={impKind === id}
                onChange={() => setImpKind(id)}
              />
              {label}
            </label>
          ))}
          {impKind !== 'feat' ? (
            <div className="row">
              <select
                aria-label="First ability"
                value={a1}
                onChange={(e) => setA1(e.target.value as Ability)}
              >
                <option value="">Ability…</option>
                {ABILITIES.map((a) => (
                  <option key={a} value={a} disabled={sheet.abilities[a] >= 20}>
                    {ABILITY_NAMES[a]} ({sheet.abilities[a]})
                  </option>
                ))}
              </select>
              {impKind === 'plus1' && (
                <select
                  aria-label="Second ability"
                  value={a2}
                  onChange={(e) => setA2(e.target.value as Ability)}
                >
                  <option value="">Ability…</option>
                  {ABILITIES.filter((a) => a !== a1).map((a) => (
                    <option key={a} value={a} disabled={sheet.abilities[a] >= 20}>
                      {ABILITY_NAMES[a]} ({sheet.abilities[a]})
                    </option>
                  ))}
                </select>
              )}
            </div>
          ) : (
            <div className="row">
              <select
                aria-label="Feat"
                value={featKey}
                onChange={(e) => {
                  setFeatKey(e.target.value);
                  setFeatAbility('');
                }}
              >
                <option value="">Choose a feat…</option>
                {feats.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.displayName}
                    {f.data.prerequisite ? ` (${f.data.prerequisite})` : ''}
                  </option>
                ))}
              </select>
              {featChoices.length > 1 && (
                <select
                  aria-label="The feat’s +1"
                  value={featPick}
                  onChange={(e) => setFeatAbility(e.target.value as Ability)}
                >
                  <option value="">+1 to…</option>
                  {featChoices.map((a) => (
                    <option key={a} value={a}>
                      {ABILITY_NAMES[a]} ({sheet.abilities[a]})
                    </option>
                  ))}
                </select>
              )}
              {featChoices.length === 1 && (
                <span className="small">
                  +1 {ABILITY_NAMES[featChoices[0]!]} ({sheet.abilities[featChoices[0]!]})
                </span>
              )}
            </div>
          )}
        </fieldset>
      )}

      {classSpells.length > 0 && (
        <fieldset className="builder-skills builder-spells">
          <legend>
            New spells: up to{' '}
            {more.cantrips ? `${more.cantrips} cantrip${more.cantrips === 1 ? '' : 's'}` : ''}
            {more.cantrips && more.prepared ? ' and ' : ''}
            {more.prepared ? `${more.prepared} prepared` : ''}
          </legend>
          {classSpells.map((s) => {
            const on = spellKeys.includes(s.key);
            const isCantrip = s.data.level === 0;
            const picked = spellKeys.filter((k) => {
              const r = lists.spells.find((x) => x.key === k);
              return r && (r.data.level === 0) === isCantrip;
            }).length;
            const cap = isCantrip ? more.cantrips : more.prepared;
            return (
              <label key={s.key} className="field inline">
                <input
                  type="checkbox"
                  checked={on}
                  disabled={!on && picked >= cap}
                  onChange={(e) =>
                    setSpellKeys((keys) =>
                      e.target.checked ? [...keys, s.key] : keys.filter((k) => k !== s.key),
                    )
                  }
                />
                {s.displayName}
                <span className="muted small">{isCantrip ? ' cantrip' : ` ${s.data.level}`}</span>
              </label>
            );
          })}
        </fieldset>
      )}

      {byHand.length > 0 && (
        <div className="banner warn" role="status" data-testid="levelup-slots-by-hand">
          <span>
            Spell slots stay as they are. {outsideCastersReason(byHand)}, and the multiclass rules
            don’t say how that counts, so set the slots from your book.
          </span>
        </div>
      )}

      <div className="row">
        <button
          type="button"
          className="btn primary"
          disabled={!ready}
          onClick={() => {
            if (hitPoints === null) return;
            const out = levelUpSheet({
              newId: ulid,
              sheet,
              build: levelBuild,
              cls: option,
              classRef: cls.ref,
              definitions,
              hitPoints,
              // The die before Constitution, for the worked-out max HP (ADR 0085 §3).
              roll: hpMode === 'fixed' || rolled === null ? option.hitDie / 2 + 1 : rolled,
              ...levelSubclass,
              ...(improvement ? { improvement } : {}),
              ...(picked?.length ? { picks: picked } : {}),
              ...(swapped.length ? { swaps: swapped } : {}),
              ...(gain
                ? {
                    multiclass: {
                      gain,
                      ...(mcSkill ? { skill: mcSkill } : {}),
                      ...(mcTool.trim() ? { tool: mcTool.trim() } : {}),
                    },
                  }
                : {}),
              spells: spellKeys.flatMap((k) => {
                const r = lists.spells.find((x) => x.key === k);
                return r
                  ? [
                      {
                        ref: refOf(r),
                        level: r.data.level,
                      },
                    ]
                  : [];
              }),
            });
            onApply(out.sheet, out.build);
          }}
        >
          Level up
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
      </div>
    </section>
  );
}
