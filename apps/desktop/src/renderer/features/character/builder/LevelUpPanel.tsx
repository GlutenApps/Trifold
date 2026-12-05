import { useState } from 'react';
import {
  ABILITY_NAMES,
  castingAbilityOf,
  characterLevel,
  currentLog,
  constitutionHitPoints,
  featCategory,
  featIncrease,
  findClass,
  findSubclass,
  featureIsNew,
  featuresBelow,
  fixedHitPointsPerLevel,
  improvedAbilities,
  levelUpBlocked,
  levelUpSheet,
  logFromSheet,
  maxSpellLevel,
  multiclassUnmet,
  normalizeKey,
  scoreModifier,
  spellCounts,
  spellCounts2014,
  spellSlots,
  spellSlots2014,
  type Improvement,
  spellOnClassList,
  featureHitPoints,
} from '@trifold/rules';
import type { Ability, Character, CharacterBuild, Sheet } from '@trifold/schema';
import { bookOf, useContentFor } from '../classDefinitions';
import { ClassChoices, choiceContext, picksOf, type PicksByFeature } from './ClassChoices';
import { refOf, useBuilderOptions, type BuilderOptions } from './options';
import { ASK_TITLE } from './BuildingFor';

/**
 * Level up (docs/BUILDER.md, ADR 0085): one level in a character's class, from whichever book
 * defines it. Hit points fixed or rolled, the new features listed, the subclass at its level, an
 * option for each choice feature, an ability score improvement or a feat at ASI levels, and the
 * new cantrips and prepared spells; spell slots and limited uses follow the class. A character
 * the builder did not make gets its log built from the sheet the first time (ADR 0085 §4).
 * Nothing changes until Level up is pressed.
 */

const ABILITIES: Ability[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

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
      <p className="small join-problem" role="alert">
        Level up could not read the class rules: {error}
      </p>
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
  const definitions = lists.classes.map((c) => c.option);
  const offeredFor = (r: { name: string; ref?: Sheet['classes'][number]['ref'] }) => {
    const found = findClass(r, { classes: definitions });
    return lists.classes.find((c) => c.option === found);
  };
  const named = sheet.classes.filter((c) => normalizeKey(c.name));
  // The class the character started in (ADR 0085 item 6): the log's; asked once for a sheet
  // with several classes and no log; the only class otherwise.
  const [startAnswer, setStartAnswer] = useState<number | null>(null);
  const startRow = build
    ? (named.find(
        (r) =>
          offeredFor(r)?.option ===
          offeredFor({ name: build.class.name, ref: build.class })?.option,
      ) ?? named.find((r) => normalizeKey(r.name) === normalizeKey(build.class.name)))
    : named.length > 1
      ? startAnswer === null
        ? undefined
        : named[startAnswer]
      : named[0];
  // The class this level is in: one of the sheet's (by row), or a new one (by key).
  const [into, setInto] = useState<string>('');
  const rowRef = (r: Sheet['classes'][number]) =>
    offeredFor(r)?.ref ??
    r.ref ?? { kind: 'class' as const, key: normalizeKey(r.name), name: r.name };
  const startIndex = startRow ? sheet.classes.indexOf(startRow) : -1;
  const target = into || (startIndex >= 0 ? `row:${startIndex}` : '');
  const rowIndex = target.startsWith('row:') ? Number(target.slice(4)) : -1;
  const row = rowIndex >= 0 ? sheet.classes[rowIndex] : undefined;
  const cls = row ? offeredFor(row) : lists.classes.find((c) => `new:${c.option.key}` === target);
  const isStart = !!row && row === startRow;
  const level = (row?.level ?? 0) + 1;
  const total = characterLevel(sheet) + 1;
  // The classes it may take a first level in, with what it lacks for each.
  const current = named.flatMap((r) => {
    const o = offeredFor(r);
    return o ? [o.option] : [];
  });
  const newClasses = lists.classes
    .filter((c) => !named.some((r) => offeredFor(r) === c))
    .map((c) => ({ c, unmet: multiclassUnmet(c.option, current, sheet.abilities, prerequisites) }));
  const [hpMode, setHpMode] = useState<'fixed' | 'roll'>('fixed');
  const [rolled, setRolled] = useState<number | null>(null);
  const [subclassKey, setSubclassKey] = useState('');
  const [picks, setPicks] = useState<PicksByFeature>({});
  const [impKind, setImpKind] = useState<'plus2' | 'plus1' | 'feat'>('plus2');
  const [a1, setA1] = useState<Ability | ''>('');
  const [a2, setA2] = useState<Ability | ''>('');
  const [featKey, setFeatKey] = useState('');
  const [featAbility, setFeatAbility] = useState<Ability | ''>('');
  const [spellKeys, setSpellKeys] = useState<string[]>([]);

  if (!startRow && named.length > 1) {
    return (
      <section className="edit-source level-up" aria-label="Level up" data-testid="level-up">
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
  const con = scoreModifier(sheet.abilities.con);
  const fixed = fixedHitPointsPerLevel(option.hitDie, con);
  const hitPoints = hpMode === 'fixed' ? fixed : rolled === null ? null : Math.max(1, rolled + con);
  const atSubclass = option.subclassLevel === level;
  const subclasses = lists.subclasses.filter(
    (s) => normalizeKey(s.option.of) === normalizeKey(option.name),
  );
  // The subclass the character has in this class: the log's, or the one the sheet names.
  const logSubclass = !build
    ? undefined
    : isStart
      ? build.subclass
      : build.classes?.find((o) => o.class.key === cls.ref.key)?.subclass;
  const currentSub = logSubclass
    ? subclasses.find((s) => s.option.key === logSubclass.key)
    : row?.subclass.trim()
      ? subclasses.find(
          (s) =>
            s.option ===
            findSubclass(option, row.subclass, { subclasses: subclasses.map((x) => x.option) }),
        )
      : undefined;
  const subclass = subclasses.find((s) => s.option.key === subclassKey) ?? currentSub;
  // Choice features (ADR 0085): a book's options, or the SRD's from the feats, the weapons and
  // the skills the character has.
  const choices =
    option.choices?.(level, choiceContext(lists.feats, lists.items, sheet.skills, build)) ?? [];
  const picked = picksOf(choices, picks);
  const atAsi = option.asiLevels.includes(level);
  const feats = lists.feats.filter(
    (f) =>
      featCategory(f) !== 'epicBoon' &&
      featCategory(f) !== 'fightingStyle' &&
      !/ability score improvement/i.test(f.displayName),
  );
  const feat = feats.find((f) => f.key === featKey);
  // A feat's own +1 (ADR 0085): the abilities its text names that are not at its cap yet.
  const featInc = feat ? featIncrease(feat.data.text) : null;
  const featChoices = featInc
    ? featInc.abilities.filter((a) => sheet.abilities[a] < featInc.max)
    : [];
  const featPick: Ability | '' =
    featChoices.length === 1
      ? featChoices[0]!
      : featChoices.includes(featAbility as Ability)
        ? featAbility
        : '';
  const improvement: Improvement | null = !atAsi
    ? null
    : impKind === 'plus2'
      ? a1
        ? { kind: 'plus2', ability: a1 }
        : null
      : impKind === 'plus1'
        ? a1 && a2 && a1 !== a2
          ? { kind: 'plus1', abilities: [a1, a2] }
          : null
        : feat && (featChoices.length === 0 || featPick)
          ? {
              kind: 'feat',
              feat: refOf(feat),
              text: feat.data.text,
              ...(featPick && featInc ? { ability: featPick, max: featInc.max } : {}),
            }
          : null;
  // A higher Constitution modifier adds to every level's hit points, this one included.
  const conHp = constitutionHitPoints(
    sheet.abilities,
    improvedAbilities(sheet.abilities, improvement ?? undefined),
    total,
  );
  // What features that add hit points give for the new level (ADR 0085 §3).
  const featureTotal = (classes: Sheet['classes']) =>
    featureHitPoints({ classes, features: sheet.features }).reduce((n, f) => n + f.hp, 0);
  const featureHp =
    featureTotal([...sheet.classes, { name: option.name, subclass: '', level: 1 }]) -
    featureTotal(sheet.classes);

  // New spells this level: the class table's counts now, less what the sheet already has.
  const casting = legacy ? castingAbilityOf(option, '2014') : null;
  const legacyCounts = legacy
    ? spellCounts2014(option, level, casting ? sheet.abilities[casting] : 10)
    : null;
  const now = legacyCounts
    ? { cantrips: legacyCounts.cantrips, prepared: legacyCounts.spellbook || legacyCounts.spells }
    : spellCounts(option, level);
  // With several classes, the spells this class has are those on its list (ADR 0085 item 6).
  const mine =
    named.length > 1 || !row
      ? sheet.spells.filter((s) => {
          const r = lists.spells.find((x) => x.key === s.ref?.key);
          return !!r && spellOnClassList(r, option.name);
        })
      : sheet.spells;
  const have = {
    cantrips: mine.filter((s) => s.level === 0).length,
    prepared: mine.filter((s) => s.level > 0).length,
  };
  const more = {
    cantrips: Math.max(0, now.cantrips - have.cantrips),
    prepared: Math.max(0, now.prepared - have.prepared),
  };
  const known = new Set(sheet.spells.map((s) => s.ref?.key ?? s.name.toLowerCase()));
  const top = legacy
    ? spellSlots2014(option, level, spellSlots(option, level)).length
    : maxSpellLevel(option, level);
  const classSpells = lists.spells.filter(
    (s) =>
      spellOnClassList(s, option.name) &&
      !known.has(s.key) &&
      (s.data.level === 0 ? more.cantrips > 0 : more.prepared > 0 && s.data.level <= top),
  );
  // The same test Level up applies (`featureIsNew`): a feature the sheet lists is not added
  // again, unless the class gives the name once more at this level with other text.
  const newFeatures = [
    ...option
      .features(level)
      .filter((f) => !/^(ability score improvement|.* subclass(es)?)$/i.test(f.name))
      .filter((f) => featureIsNew(sheet.features, f, featuresBelow(option.features, level))),
    ...(subclass
      ? subclass.option
          .features(level)
          .filter((f) =>
            featureIsNew(sheet.features, f, featuresBelow(subclass.option.features, level)),
          )
      : []),
  ];
  const book = bookOf(option);

  const ready =
    hitPoints !== null &&
    (!atSubclass || !!subclass) &&
    (!atAsi || !!improvement) &&
    !!picked &&
    level <= 20;

  return (
    <section
      className="edit-source level-up"
      aria-label={`Level up to ${level}`}
      data-testid="level-up"
    >
      <div className="books-panel-head">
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
      {!row && (
        <p className="small muted" data-testid="levelup-new-class">
          A new class gives only some of its starting proficiencies, as its description says: add
          them on the sheet. Its saving throws and starting equipment are not added.
        </p>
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
            onClick={() => setRolled(1 + Math.floor(Math.random() * option.hitDie))}
          >
            {rolled === null ? 'Roll' : `Rolled ${rolled}: roll again`}
          </button>
        )}
        {hitPoints !== null && (
          <span className="small" data-testid="levelup-hp">
            +{hitPoints + conHp + featureHp} HP
            {conHp > 0 ? ` (${conHp} from the higher Constitution)` : ''},{' '}
            {sheet.maxHp + hitPoints + conHp + featureHp} in all
          </span>
        )}
      </fieldset>

      {newFeatures.length > 0 && (
        <p className="small">New features: {newFeatures.map((f) => f.name).join(', ')}</p>
      )}

      <ClassChoices choices={choices} picks={picks} onChange={setPicks} />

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

      <div className="row">
        <button
          type="button"
          className="btn primary"
          disabled={!ready}
          onClick={() => {
            if (hitPoints === null) return;
            const out = levelUpSheet({
              sheet,
              // A character the builder did not make gets its log from the sheet (ADR 0085 §4).
              build:
                build ??
                logFromSheet(
                  sheet,
                  character.edition,
                  startRow ? rowRef(startRow) : cls.ref,
                  isStart && currentSub ? currentSub.ref : undefined,
                  named.filter((r) => r !== startRow).map((r) => ({ class: rowRef(r) })),
                ),
              cls: option,
              classRef: cls.ref,
              definitions: { classes: definitions },
              hitPoints,
              // The die before Constitution, for the worked-out max HP (ADR 0085 §3).
              roll: hpMode === 'fixed' || rolled === null ? option.hitDie / 2 + 1 : rolled,
              ...(subclass && (atSubclass || currentSub) ? { subclass } : {}),
              ...(improvement ? { improvement } : {}),
              ...(picked?.length ? { picks: picked } : {}),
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
