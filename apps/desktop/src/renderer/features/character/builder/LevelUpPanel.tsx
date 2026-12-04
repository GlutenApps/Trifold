import { useState } from 'react';
import {
  ABILITY_NAMES,
  builtLevel,
  castingAbility2014,
  currentLog,
  constitutionHitPoints,
  featCategory,
  featIncrease,
  findClass,
  findSubclass,
  fixedHitPointsPerLevel,
  improvedAbilities,
  levelUpBlocked,
  levelUpSheet,
  logFromSheet,
  maxSpellLevel,
  normalizeKey,
  scoreModifier,
  spellCounts,
  spellCounts2014,
  spellSlots,
  spellSlots2014,
  type Improvement,
  spellOnClassList,
} from '@trifold/rules';
import type { Ability, Character, CharacterBuild, Sheet } from '@trifold/schema';
import { bookOf, useContentFor } from '../classDefinitions';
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
      };
  const row = sheet.classes.find((c) => normalizeKey(c.name));
  const defined = findClass(
    build ? { name: build.class.name, ref: build.class } : (row ?? { name: '' }),
    {
      classes: lists.classes.map((c) => c.option),
    },
  );
  const cls = lists.classes.find((c) => c.option === defined);
  const level = builtLevel(sheet) + 1;
  const [hpMode, setHpMode] = useState<'fixed' | 'roll'>('fixed');
  const [rolled, setRolled] = useState<number | null>(null);
  const [subclassKey, setSubclassKey] = useState('');
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [impKind, setImpKind] = useState<'plus2' | 'plus1' | 'feat'>('plus2');
  const [a1, setA1] = useState<Ability | ''>('');
  const [a2, setA2] = useState<Ability | ''>('');
  const [featKey, setFeatKey] = useState('');
  const [featAbility, setFeatAbility] = useState<Ability | ''>('');
  const [spellKeys, setSpellKeys] = useState<string[]>([]);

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
  // The subclass the character has: the log's, or the one the sheet names.
  const current = build?.subclass
    ? subclasses.find((s) => s.option.key === build.subclass!.key)
    : row?.subclass.trim()
      ? subclasses.find(
          (s) =>
            s.option ===
            findSubclass(option, row.subclass, { subclasses: subclasses.map((x) => x.option) }),
        )
      : undefined;
  const subclass = subclasses.find((s) => s.option.key === subclassKey) ?? current;
  const choices = option.choices?.(level) ?? [];
  const picked = choices.flatMap((c) => {
    const o = c.options.find((x) => x.name === picks[c.feature]);
    return o ? [{ feature: c.feature, option: o }] : [];
  });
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
    level,
  );

  // New spells this level: the class table's counts now, less what the sheet already has.
  const casting = legacy ? castingAbility2014(option.name) : null;
  const legacyCounts = legacy
    ? spellCounts2014(option, level, casting ? sheet.abilities[casting] : 10)
    : null;
  const now = legacyCounts
    ? { cantrips: legacyCounts.cantrips, prepared: legacyCounts.spellbook || legacyCounts.spells }
    : spellCounts(option, level);
  const have = {
    cantrips: sheet.spells.filter((s) => s.level === 0).length,
    prepared: sheet.spells.filter((s) => s.level > 0).length,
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
  // Features already on the sheet (one imported from a PDF may list them) are not added again.
  const onSheet = new Set(sheet.features.map((f) => normalizeKey(f.name)));
  const newFeatures = [
    ...option
      .features(level)
      .filter((f) => !/^(ability score improvement|.* subclass(es)?)$/i.test(f.name)),
    ...(subclass ? subclass.option.features(level) : []),
  ].filter((f) => !onSheet.has(normalizeKey(f.name)));
  const book = bookOf(option);

  const ready =
    hitPoints !== null &&
    (!atSubclass || !!subclass) &&
    (!atAsi || !!improvement) &&
    picked.length === choices.length &&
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
            +{hitPoints + conHp} HP
            {conHp > 0 ? ` (${conHp} from the higher Constitution)` : ''},{' '}
            {sheet.maxHp + hitPoints + conHp} in all
          </span>
        )}
      </fieldset>

      {newFeatures.length > 0 && (
        <p className="small">New features: {newFeatures.map((f) => f.name).join(', ')}</p>
      )}

      {choices.map((c) => (
        <label key={c.feature} className="field">
          {c.feature}
          <select
            aria-label={c.feature}
            value={picks[c.feature] ?? ''}
            onChange={(e) => setPicks((p) => ({ ...p, [c.feature]: e.target.value }))}
          >
            <option value="">Choose one…</option>
            {c.options.map((o) => (
              <option key={o.name} value={o.name}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
      ))}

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
                logFromSheet(sheet, character.edition, cls.ref, current ? current.ref : undefined),
              cls: option,
              hitPoints,
              ...(subclass && (atSubclass || current) ? { subclass } : {}),
              ...(improvement ? { improvement } : {}),
              ...(picked.length ? { picks: picked } : {}),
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
