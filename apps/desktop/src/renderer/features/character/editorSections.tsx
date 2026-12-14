import { useState } from 'react';
import { ulid } from 'ulid';
import {
  ABILITY_NAMES,
  ABILITY_SHORT,
  attackBonus,
  attunedCount,
  damageDice,
  damageKind,
  formatProficiencies,
  holdItem,
  itemFromAdded,
  itemPlace,
  itemPlaces,
  pactSlotsText,
  parseProficiencies,
  PROFICIENCY_GROUPS,
  PROFICIENCY_LABEL,
  renameDropsLink,
  SKILL_ABILITY,
  SKILL_NAMES,
  spellFromAdded,
  type ProficiencyGroup,
  type SheetNumbers,
} from '@trifold/rules';
import {
  ABILITIES,
  SKILLS,
  type Ability,
  type Character,
  type DerivedKey,
  type Sheet,
  type SheetAttack,
  type SheetFeature,
  type SheetItem,
  type SheetStory,
  type Skill,
  SHEET_STORY_KEYS,
  CHARACTER_NOTES_MAX,
  FEATURE_TEXT_MAX,
} from '@trifold/schema';
import { Icon } from '../shell/icons';
import { NumField, signed } from './fields';
import { FormsSection } from './Forms';
import { toggleItem, useAttunementNeeded } from './itemFacts';
import { AttuneButton, AttunedCount, EquipButton, PrepareButton } from './rowActions';
import { SheetRow } from './LinkedRow';
import { spellColumnSplit } from './spellColumns';
import { STORY_LABELS } from './story';
import { AddPanel, ItemEditor, Unlinked, type Added } from './SheetEdit';
import {
  AddBar,
  AddButton,
  listFull,
  Chip,
  Diamond,
  EditPanel,
  SetByHand,
  Stepper,
  WorkedOut,
  type Trained,
} from './editorParts';

/**
 * The parts of the sheet in its editing state (ADR 0084): abilities and skills on the left, and
 * the body of each tab. Each change goes through `ed`, which saves it at once and keeps it for Undo.
 */

export interface EditApi {
  character: Character;
  sheet: Sheet;
  n: SheetNumbers;
  /** Changes the sheet; `label` is what the edit bar and Undo call it ("changed Strength"). */
  set(patch: Partial<Sheet>, label: string): void;
  setCharacter(patch: Partial<Character>, label: string): void;
  override(key: DerivedKey, value: number | undefined, label: string): void;
  /** The latest sheet, for a change that reads a record first (equip, attune). */
  latest(): Sheet;
  saveSheet(sheet: Sheet, label: string): void;
}

const BY_HAND_HINT =
  'Type over a number to set it by hand. Clear it to go back to the worked-out number, shown faintly.';

/** A section of the editing state: its heading, what sits beside it, and its body. */
function EdSection({
  title,
  meta,
  hint,
  className,
  children,
}: {
  title: string;
  meta?: React.ReactNode;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={`sh-sec${className ? ` ${className}` : ''}`} aria-label={title}>
      <div className="sh-sec-head">
        <h3>{title}</h3>
        {meta && <div className="sh-meta">{meta}</div>}
      </div>
      {hint && <p className="ed-hint">{hint}</p>}
      {children}
    </section>
  );
}

/** One list on the sheet, changed by row. */
function listOps<K extends 'attacks' | 'features' | 'spells' | 'equipment'>(ed: EditApi, key: K) {
  const rows = ed.sheet[key] as Sheet[K];
  return {
    patch(id: string, p: Partial<Sheet[K][number]>, label: string) {
      ed.set(
        { [key]: rows.map((r) => (r.id === id ? { ...r, ...p } : r)) } as Partial<Sheet>,
        label,
      );
    },
    remove(id: string, label: string) {
      ed.set({ [key]: rows.filter((r) => r.id !== id) } as Partial<Sheet>, label);
    },
    add(row: Sheet[K][number], label: string) {
      ed.set({ [key]: [...rows, row] } as Partial<Sheet>, label);
    },
  };
}

/**
 * Renaming a row: a new name drops a link to a record with another name, and what the row knew
 * from it (armour, attunement); the row's panel then says so.
 */
function useRename() {
  const [dropped, setDropped] = useState<{ id: string; was: string } | null>(null);
  return {
    rename<T extends { id: string; name: string; ref?: { name: string } | undefined }>(
      row: T,
      name: string,
    ): Partial<T> {
      if (row.ref && renameDropsLink(row, name)) {
        setDropped({ id: row.id, was: row.ref.name });
        return {
          name,
          ref: undefined,
          ...('armor' in row ? { armor: undefined } : {}),
          ...('attunement' in row ? { attunement: undefined } : {}),
        } as Partial<T>;
      }
      return { name } as Partial<T>;
    },
    was: (id: string) => (dropped?.id === id ? dropped.was : null),
  };
}

/** Row actions: Change (pressed while its panel is open) and Remove. */
function ChangeRemove({
  name,
  open,
  onChange,
  onRemove,
  before,
}: {
  name: string;
  open: boolean;
  onChange(): void;
  onRemove(): void;
  before?: React.ReactNode;
}) {
  return (
    <>
      {before}
      <button
        type="button"
        className="chrome-btn xs"
        aria-pressed={open}
        aria-label={`Change ${name}`}
        title="Change"
        onClick={onChange}
      >
        <Icon name="pencil" />
      </button>
      <button
        type="button"
        className="chrome-btn xs"
        aria-label={`Remove ${name}`}
        title="Remove from the sheet"
        onClick={onRemove}
      >
        <Icon name="close" />
      </button>
    </>
  );
}

// ---------- the left column ----------

export function EdAbilities({ ed }: { ed: EditApi }) {
  const [byHand, setByHand] = useState(false);
  const { sheet, n } = ed;
  return (
    <EdSection
      title="Abilities and saves"
      className="sh-abilities"
      meta={
        <>
          <span className="sh-kv">
            <span className="k">Proficiency</span>
            <WorkedOut
              label="Proficiency bonus"
              derived={n.proficiencyBonus}
              byHand={byHand}
              onSet={(v) => ed.override('proficiencyBonus', v, 'set the proficiency bonus')}
            />
          </span>
          <SetByHand
            what="saves and proficiency"
            on={byHand}
            onToggle={() => setByHand((v) => !v)}
          />
        </>
      }
      hint={
        byHand
          ? BY_HAND_HINT
          : 'Use − and + to change a score. Press a diamond for save proficiency.'
      }
    >
      <div className="ed-abils">
        {ABILITIES.map((a) => {
          const trained = sheet.saves.includes(a);
          return (
            <div key={a} className="ed-abil">
              <div className="ed-abil-top">
                <span className="name">{ABILITY_NAMES[a]}</span>
                <span className="mod">{signed(n.modifiers[a])}</span>
              </div>
              <Stepper
                label={ABILITY_NAMES[a]}
                value={sheet.abilities[a]}
                min={1}
                max={30}
                onChange={(v) =>
                  ed.set(
                    { abilities: { ...sheet.abilities, [a]: v } },
                    `changed ${ABILITY_NAMES[a]}`,
                  )
                }
              />
              <span className={`ed-abil-save${trained ? ' trained' : ''}`}>
                <Diamond
                  label={`${ABILITY_NAMES[a]} save`}
                  value={trained ? 'proficient' : undefined}
                  onChange={(next) =>
                    ed.set(
                      {
                        saves: next ? [...sheet.saves, a] : sheet.saves.filter((x) => x !== a),
                      },
                      `${next ? 'gave' : 'took off'} ${ABILITY_NAMES[a]} save proficiency`,
                    )
                  }
                />
                Save
                <WorkedOut
                  label={`${ABILITY_NAMES[a]} save`}
                  derived={n.saves[a]}
                  byHand={byHand}
                  onSet={(v) => ed.override(`save.${a}`, v, `set the ${ABILITY_NAMES[a]} save`)}
                />
              </span>
            </div>
          );
        })}
      </div>
    </EdSection>
  );
}

export function EdSkills({ ed }: { ed: EditApi }) {
  const [byHand, setByHand] = useState(false);
  const { sheet, n } = ed;
  const setSkill = (s: Skill, next: Trained) => {
    const skills = { ...sheet.skills };
    if (next) skills[s] = next;
    else delete skills[s];
    ed.set({ skills }, `made ${SKILL_NAMES[s]} ${next ?? 'not proficient'}`);
  };
  return (
    <EdSection
      title="Skills"
      meta={
        <SetByHand what="skills and passives" on={byHand} onToggle={() => setByHand((v) => !v)} />
      }
      hint={byHand ? BY_HAND_HINT : 'Press a diamond: not proficient, proficient, expertise.'}
    >
      <div className="ed-skills">
        {SKILLS.map((s) => {
          const trained = sheet.skills[s];
          return (
            <div key={s} className={`ed-skill${trained ? ' trained' : ''}`}>
              <Diamond
                label={SKILL_NAMES[s]}
                value={trained}
                cycle
                onChange={(v) => setSkill(s, v)}
              />
              <span className="nm">{SKILL_NAMES[s]}</span>
              <span className="ab">{ABILITY_SHORT[SKILL_ABILITY[s]]}</span>
              <WorkedOut
                label={SKILL_NAMES[s]}
                derived={n.skills[s]}
                byHand={byHand}
                onSet={(v) => ed.override(`skill.${s}`, v, `set ${SKILL_NAMES[s]}`)}
              />
            </div>
          );
        })}
      </div>
      <dl className="ed-mini">
        {(
          [
            ['passivePerception', 'Passive Perception', n.passivePerception],
            ['passiveInsight', 'Passive Insight', n.passiveInsight],
            ['passiveInvestigation', 'Passive Investigation', n.passiveInvestigation],
          ] as const
        ).map(([key, label, derived]) => (
          <div key={key}>
            <dt>{label}</dt>
            <dd>
              <WorkedOut
                label={label}
                derived={derived}
                byHand={byHand}
                sign={false}
                onSet={(v) => ed.override(key, v, `set ${label}`)}
              />
            </dd>
          </div>
        ))}
      </dl>
    </EdSection>
  );
}

export function EdProficiencies({ ed }: { ed: EditApi }) {
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<ProficiencyGroup>('Languages');
  const groups = parseProficiencies(ed.sheet.otherProficiencies);
  const save = (next: typeof groups, label: string) =>
    ed.set({ otherProficiencies: formatProficiencies(next) }, label);
  const any = PROFICIENCY_GROUPS.some((g) => groups[g].length > 0);
  return (
    <EdSection
      title="Proficiencies and languages"
      meta={
        <AddButton label="Add a proficiency" open={adding} onClick={() => setAdding((v) => !v)} />
      }
    >
      {adding && (
        <AddBar
          label="Add a proficiency"
          placeholder={kind === 'Languages' ? 'A language' : 'What it is'}
          kinds={PROFICIENCY_GROUPS.map((g) => ({ id: g, label: PROFICIENCY_LABEL[g] }))}
          kind={kind}
          onKind={(k) => setKind(k as ProficiencyGroup)}
          onAdd={(v) => {
            if (groups[kind].includes(v)) return;
            save({ ...groups, [kind]: [...groups[kind], v] }, `added ${v}`);
          }}
          onClose={() => setAdding(false)}
        />
      )}
      {!any && !adding && <p className="ed-empty small">None yet.</p>}
      <div className="ed-profs">
        {PROFICIENCY_GROUPS.filter((g) => groups[g].length > 0).map((g) => (
          <div key={g} className="ed-prof-grp">
            <span className="k">{PROFICIENCY_LABEL[g]}</span>
            <span className="ed-chips">
              {groups[g].map((item) => (
                <Chip
                  key={item}
                  value={item}
                  onRemove={() =>
                    save({ ...groups, [g]: groups[g].filter((x) => x !== item) }, `removed ${item}`)
                  }
                />
              ))}
            </span>
          </div>
        ))}
      </div>
    </EdSection>
  );
}

// ---------- the tabs ----------

export function EdAttacks({
  ed,
  adding,
  setAdding,
}: {
  ed: EditApi;
  adding: boolean;
  setAdding(on: boolean): void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const ops = listOps(ed, 'attacks');
  const names = useRename();
  return (
    <EdSection
      title="Attacks"
      meta={
        <AddButton
          label="Add an attack"
          open={adding}
          full={listFull(ed.sheet, 'attacks')}
          onClick={() => setAdding(!adding)}
        />
      }
    >
      {adding && !listFull(ed.sheet, 'attacks') && (
        <AddBar
          label="Add an attack"
          placeholder="Name: Longsword, Fire Bolt"
          onAdd={(name) => {
            const row: SheetAttack = {
              id: ulid(),
              name,
              ability: 'str',
              proficient: true,
              bonus: 0,
              damage: '',
            };
            ops.add(row, `added ${name}`);
            setOpen(row.id);
          }}
          onClose={() => setAdding(false)}
        />
      )}
      {ed.sheet.attacks.length === 0 && !adding && (
        <p className="ed-empty small">No attacks yet.</p>
      )}
      {ed.sheet.attacks.length > 0 && (
        <div className="sh-atk-cols ed-atk-cols" aria-hidden="true">
          <span />
          <span>To hit</span>
          <span>Damage</span>
          <span />
        </div>
      )}
      {ed.sheet.attacks.map((a) => {
        const name = a.name || 'Attack';
        const dice = damageDice(a.damage);
        const kind = damageKind(a.damage);
        const how = [
          kind,
          a.ability === 'none' ? 'no ability' : ABILITY_SHORT[a.ability],
          a.proficient ? '' : 'not proficient',
        ].filter(Boolean);
        return (
          <div key={a.id} className="sh-item">
            <div className="sh-row acts ed-atk">
              <span className="sh-atk-name">
                <span className="sh-name">{name}</span>
                <span className="sh-subtext">{how.join(' · ')}</span>
              </span>
              <span className="sh-ro">{signed(attackBonus(a, ed.n))}</span>
              <span className="sh-ro dice">{dice ?? (a.damage || '—')}</span>
              <span className="row-actions">
                <ChangeRemove
                  name={name}
                  open={open === a.id}
                  onChange={() => setOpen(open === a.id ? null : a.id)}
                  onRemove={() => ops.remove(a.id, `removed ${name}`)}
                />
              </span>
            </div>
            {open === a.id && (
              <EditPanel title={`Change ${name}`} onDone={() => setOpen(null)}>
                <Unlinked was={names.was(a.id)} />
                <div className="ed-fields">
                  <label className="ed-field">
                    <span className="lbl">Name</span>
                    <input
                      type="text"
                      className="w-name"
                      aria-label={`${name} name`}
                      maxLength={80}
                      value={a.name}
                      onChange={(e) =>
                        ops.patch(a.id, names.rename(a, e.target.value), `renamed ${name}`)
                      }
                    />
                  </label>
                  <label className="ed-field">
                    <span className="lbl">Ability</span>
                    <select
                      aria-label={`${name} ability`}
                      value={a.ability}
                      onChange={(e) =>
                        ops.patch(
                          a.id,
                          { ability: e.target.value as SheetAttack['ability'] },
                          `changed ${name}’s ability`,
                        )
                      }
                    >
                      {ABILITIES.map((x) => (
                        <option key={x} value={x}>
                          {ABILITY_NAMES[x]}
                        </option>
                      ))}
                      <option value="none">None</option>
                    </select>
                  </label>
                  <label className="field inline">
                    <input
                      type="checkbox"
                      checked={a.proficient}
                      onChange={(e) =>
                        ops.patch(a.id, { proficient: e.target.checked }, `changed ${name}`)
                      }
                    />
                    Proficient
                  </label>
                  <span className="ed-field">
                    <span className="lbl">Extra bonus</span>
                    <Stepper
                      label={`${name} extra bonus`}
                      value={a.bonus}
                      min={-10}
                      max={20}
                      onChange={(v) => ops.patch(a.id, { bonus: v }, `changed ${name}’s bonus`)}
                    />
                  </span>
                  <label className="ed-field">
                    <span className="lbl">Damage</span>
                    <input
                      type="text"
                      className="w-dmg"
                      aria-label={`${name} damage`}
                      placeholder="1d8+3 slashing"
                      maxLength={80}
                      value={a.damage}
                      onChange={(e) =>
                        ops.patch(a.id, { damage: e.target.value }, `changed ${name}’s damage`)
                      }
                    />
                  </label>
                </div>
              </EditPanel>
            )}
          </div>
        );
      })}
    </EdSection>
  );
}

export function EdSpells({
  ed,
  adding,
  setAdding,
  castRef,
}: {
  ed: EditApi;
  adding: boolean;
  setAdding(on: boolean): void;
  /** The spellcasting ability's field, for "Not set yet". */
  castRef?: React.Ref<HTMLSelectElement>;
}) {
  const [byHand, setByHand] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const { sheet, n } = ed;
  const ops = listOps(ed, 'spells');
  const names = useRename();
  const top = Math.min(
    9,
    Math.max(
      0,
      sheet.slots.reduce((hi, x, i) => (x > 0 ? i + 1 : hi), 0),
      ...sheet.spells.map((s) => s.level),
    ) + 1,
  );
  const levels = Array.from({ length: top + 1 }, (_, l) => l);
  const named = sheet.classes.flatMap((c, i) => (c.name.trim() ? [{ c, i }] : []));
  const addSpell = (added: Added) => {
    const spell = spellFromAdded(ulid(), added);
    ops.add(spell, `added ${spell.name}`);
  };
  return (
    <>
      <EdSection
        title="Spellcasting"
        meta={<SetByHand what="spell numbers" on={byHand} onToggle={() => setByHand((v) => !v)} />}
      >
        <div className="ed-cast">
          <label className="ed-field">
            <span className="lbl">Spellcasting ability</span>
            <select
              ref={castRef}
              aria-label="Spellcasting ability"
              value={sheet.spellcastingAbility ?? ''}
              onChange={(e) =>
                ed.set(
                  { spellcastingAbility: (e.target.value || null) as Ability | null },
                  'changed the spellcasting ability',
                )
              }
            >
              <option value="">None</option>
              {ABILITIES.map((a) => (
                <option key={a} value={a}>
                  {ABILITY_NAMES[a]}
                </option>
              ))}
            </select>
          </label>
          {n.spellSaveDc && (
            <span className="sh-kv">
              <span className="k">Save DC</span>
              <WorkedOut
                label="Spell save DC"
                derived={n.spellSaveDc}
                byHand={byHand}
                sign={false}
                onSet={(v) => ed.override('spellSaveDc', v, 'set the spell save DC')}
              />
            </span>
          )}
          {n.spellAttack && (
            <span className="sh-kv">
              <span className="k">Spell attack</span>
              <WorkedOut
                label="Spell attack"
                derived={n.spellAttack}
                byHand={byHand}
                onSet={(v) => ed.override('spellAttack', v, 'set the spell attack')}
              />
            </span>
          )}
          {named.length > 1 && (
            // Several classes (ADR 0085 item 6): each that casts with its own ability, and the
            // spells of that class with it.
            <div className="ed-fields" data-testid="class-abilities">
              {named.map(({ c, i }) => (
                <label key={i} className="ed-field">
                  <span className="lbl">{c.name.trim()} casts with</span>
                  <select
                    aria-label={`${c.name.trim()} spellcasting ability`}
                    value={c.spellcastingAbility ?? ''}
                    onChange={(e) => {
                      const ability = e.target.value as Ability | '';
                      const classes = sheet.classes.map((row, j) => {
                        if (j !== i) return row;
                        const { spellcastingAbility: _old, ...rest } = row;
                        return ability ? { ...rest, spellcastingAbility: ability } : rest;
                      });
                      ed.set({ classes }, `changed ${c.name.trim()}'s spellcasting ability`);
                    }}
                  >
                    <option value="">Same as above</option>
                    {ABILITIES.map((a) => (
                      <option key={a} value={a}>
                        {ABILITY_NAMES[a]}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          )}
          {sheet.pactSlots ? (
            // The sheet knows which slots are Pact Magic's: there is nothing to switch.
            <span className="sh-kv">
              <span className="k">{pactSlotsText(sheet.pactSlots)}</span>
            </span>
          ) : (
            <label className="field inline">
              <input
                type="checkbox"
                checked={!!sheet.slotsOnShortRest}
                onChange={(e) =>
                  ed.set({ slotsOnShortRest: e.target.checked }, 'changed when slots come back')
                }
              />
              Slots come back on a short rest (Pact Magic)
            </label>
          )}
        </div>
      </EdSection>
      <EdSection
        title="Spells"
        meta={
          <AddButton
            label="Add a spell"
            open={adding}
            full={listFull(ed.sheet, 'spells')}
            onClick={() => setAdding(!adding)}
          />
        }
      >
        {adding && !listFull(ed.sheet, 'spells') && (
          <AddPanel kind="spell" onAdd={addSpell} onClose={() => setAdding(false)} />
        )}
        {(() => {
          // Laid out as on the sheet: the levels fill two columns in order (spellColumnSplit),
          // prepared spells first and tinted.
          const blocks = levels.map((level) => {
            const list = sheet.spells
              .filter((s) => s.level === level)
              .sort(
                (a, b) =>
                  (level > 0 ? Number(b.prepared) - Number(a.prepared) : 0) ||
                  a.name.localeCompare(b.name),
              );
            const block = (
              <div key={level} className="ed-lvl" data-testid={`edit-level-${level}`}>
                <div className="ed-lvl-head">
                  <h3>{level === 0 ? 'Cantrips' : `Level ${level}`}</h3>
                  {level > 0 && (
                    <>
                      <span className="lbl">Slots</span>
                      <Stepper
                        label={`Level ${level} slots`}
                        value={sheet.slots[level - 1] ?? 0}
                        min={0}
                        max={9}
                        onChange={(v) => {
                          const slots = [...sheet.slots];
                          while (slots.length < level) slots.push(0);
                          slots[level - 1] = v;
                          while (slots.length && slots[slots.length - 1] === 0) slots.pop();
                          ed.set({ slots }, `set level ${level} slots`);
                        }}
                      />
                    </>
                  )}
                </div>
                {list.length === 0 && <p className="ed-empty small">None.</p>}
                {list.map((s) => {
                  const name = s.name || 'Spell';
                  const unready = level > 0 && !s.prepared;
                  return (
                    <SheetRow
                      key={s.id}
                      name={name}
                      {...(s.ref ? { sheetRef: s.ref } : {})}
                      muted={unready}
                      marked={level > 0 && s.prepared}
                      actions={
                        <ChangeRemove
                          name={name}
                          open={open === s.id}
                          onChange={() => setOpen(open === s.id ? null : s.id)}
                          onRemove={() => ops.remove(s.id, `removed ${name}`)}
                          before={
                            level === 0 ? (
                              <span className="row-slot" aria-hidden="true" />
                            ) : (
                              <PrepareButton
                                name={name}
                                prepared={s.prepared}
                                onToggle={() =>
                                  ops.patch(
                                    s.id,
                                    { prepared: !s.prepared },
                                    `${s.prepared ? 'unprepared' : 'prepared'} ${name}`,
                                  )
                                }
                              />
                            )
                          }
                        />
                      }
                      below={
                        open === s.id && (
                          <EditPanel title={`Change ${name}`} onDone={() => setOpen(null)}>
                            <Unlinked was={names.was(s.id)} />
                            <div className="ed-fields">
                              <label className="ed-field">
                                <span className="lbl">Name</span>
                                <input
                                  type="text"
                                  className="w-name"
                                  aria-label={`${name} name`}
                                  maxLength={120}
                                  value={s.name}
                                  onChange={(e) =>
                                    ops.patch(
                                      s.id,
                                      names.rename(s, e.target.value),
                                      `renamed ${name}`,
                                    )
                                  }
                                />
                              </label>
                              <label className="ed-field">
                                <span className="lbl">Level</span>
                                <select
                                  aria-label={`${name} level`}
                                  value={s.level}
                                  onChange={(e) =>
                                    ops.patch(
                                      s.id,
                                      { level: Number(e.target.value) },
                                      `moved ${name} to another level`,
                                    )
                                  }
                                >
                                  {Array.from({ length: 10 }, (_, l) => (
                                    <option key={l} value={l}>
                                      {l === 0 ? 'Cantrip' : `Level ${l}`}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              {named.length > 1 && (
                                <label className="ed-field">
                                  <span className="lbl">Class</span>
                                  <select
                                    aria-label={`${name} class`}
                                    value={s.class ?? ''}
                                    onChange={(e) =>
                                      ops.patch(
                                        s.id,
                                        { class: e.target.value || undefined },
                                        `changed ${name}'s class`,
                                      )
                                    }
                                  >
                                    <option value="">Not set</option>
                                    {named.map(({ c, i }) => (
                                      <option key={i} value={c.name.trim()}>
                                        {c.name.trim()}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              )}
                            </div>
                          </EditPanel>
                        )
                      }
                    />
                  );
                })}
              </div>
            );
            return { rows: Math.max(1, list.length), block };
          });
          const split = spellColumnSplit(blocks.map((b) => b.rows));
          return (
            <div className="sh-lvls ed-lvls">
              <div className="sh-lvl-col">{blocks.slice(0, split).map((b) => b.block)}</div>
              {split < blocks.length && (
                <div className="sh-lvl-col">{blocks.slice(split).map((b) => b.block)}</div>
              )}
            </div>
          );
        })()}
      </EdSection>
    </>
  );
}

export function EdFeatures({ ed }: { ed: EditApi }) {
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const ops = listOps(ed, 'features');
  const names = useRename();
  return (
    <EdSection
      title="Features and traits"
      meta={
        <AddButton
          label="Add a feature"
          open={adding}
          full={listFull(ed.sheet, 'features')}
          onClick={() => setAdding(!adding)}
        />
      }
    >
      {adding && !listFull(ed.sheet, 'features') && (
        <AddBar
          label="Add a feature"
          placeholder="Name: Second Wind, Darkvision"
          onAdd={(name) => {
            const row: SheetFeature = { id: ulid(), name, from: '', text: '' };
            ops.add(row, `added ${name}`);
            setOpen(row.id);
          }}
          onClose={() => setAdding(false)}
        />
      )}
      {ed.sheet.features.length === 0 && !adding && (
        <p className="ed-empty small">No features yet.</p>
      )}
      <div className="sh-flow">
        {ed.sheet.features.map((f) => {
          const name = f.name || 'Feature';
          return (
            <SheetRow
              key={f.id}
              name={name}
              {...(f.ref ? { sheetRef: f.ref } : {})}
              text={f.text}
              after={
                <>
                  {f.from && <span className="sh-src">{f.from}</span>}
                  {f.uses && (
                    <span className="sh-src">
                      {f.uses.max}× per {f.uses.reset === 'short' ? 'short' : 'long'} rest
                    </span>
                  )}
                </>
              }
              actions={
                <ChangeRemove
                  name={name}
                  open={open === f.id}
                  onChange={() => setOpen(open === f.id ? null : f.id)}
                  onRemove={() => ops.remove(f.id, `removed ${name}`)}
                />
              }
              below={
                open === f.id && (
                  <EditPanel title={`Change ${name}`} onDone={() => setOpen(null)}>
                    <Unlinked was={names.was(f.id)} />
                    <div className="ed-fields">
                      <label className="ed-field">
                        <span className="lbl">Name</span>
                        <input
                          type="text"
                          className="w-name"
                          aria-label={`${name} name`}
                          maxLength={120}
                          value={f.name}
                          onChange={(e) =>
                            ops.patch(f.id, names.rename(f, e.target.value), `renamed ${name}`)
                          }
                        />
                      </label>
                      <label className="ed-field">
                        <span className="lbl">Comes from</span>
                        <input
                          type="text"
                          className="w-mid"
                          aria-label={`${name} comes from`}
                          placeholder="Fighter 2, Elf"
                          maxLength={80}
                          value={f.from}
                          onChange={(e) =>
                            ops.patch(
                              f.id,
                              { from: e.target.value },
                              `changed where ${name} comes from`,
                            )
                          }
                        />
                      </label>
                      <span className="ed-field">
                        <span className="lbl">Uses (0 for none)</span>
                        <Stepper
                          label={`${name} uses`}
                          value={f.uses?.max ?? 0}
                          min={0}
                          max={99}
                          onChange={(v) =>
                            ops.patch(
                              f.id,
                              {
                                uses: v
                                  ? {
                                      max: v,
                                      used: Math.min(v, f.uses?.used ?? 0),
                                      reset: f.uses?.reset ?? 'long',
                                    }
                                  : undefined,
                              },
                              `changed ${name}’s uses`,
                            )
                          }
                        />
                      </span>
                      {f.uses && (
                        <span className="ed-field">
                          <span className="lbl">Comes back</span>
                          <span className="seg" role="group" aria-label={`${name} comes back`}>
                            {(['short', 'long'] as const).map((r) => (
                              <button
                                key={r}
                                type="button"
                                className="btn"
                                aria-pressed={f.uses!.reset === r}
                                onClick={() =>
                                  ops.patch(
                                    f.id,
                                    { uses: { ...f.uses!, reset: r } },
                                    `changed when ${name} comes back`,
                                  )
                                }
                              >
                                {r === 'short' ? 'Short rest' : 'Long rest'}
                              </button>
                            ))}
                          </span>
                        </span>
                      )}
                    </div>
                    <label className="ed-field">
                      <span className="lbl">Text</span>
                      <textarea
                        aria-label={`${name} text`}
                        rows={3}
                        maxLength={FEATURE_TEXT_MAX}
                        value={f.text}
                        onChange={(e) =>
                          ops.patch(f.id, { text: e.target.value }, `changed ${name}’s text`)
                        }
                      />
                    </label>
                  </EditPanel>
                )
              }
            />
          );
        })}
      </div>
    </EdSection>
  );
}

export function EdEquipment({
  ed,
  adding,
  setAdding,
}: {
  ed: EditApi;
  adding: boolean;
  setAdding(on: boolean): void;
}) {
  const [open, setOpen] = useState<{ id: string; place: string } | null>(null);
  const { sheet } = ed;
  const ops = listOps(ed, 'equipment');
  const names = useRename();
  const needAttune = useAttunementNeeded(sheet.equipment, ed.character.edition);
  const coins = sheet.coins ?? { cp: 0, sp: 0, ep: 0, pp: 0 };
  // An item being changed keeps its group until Done, so typing a place does not move it.
  const placeOf = (i: SheetItem) => itemPlace(i, open);
  const { places, suggestions } = itemPlaces(sheet.equipment, open, true);
  const attuned = attunedCount(sheet);
  const addItem = (added: Added) => {
    const item = itemFromAdded(ulid(), added);
    ops.add(item, `added ${item.name}`);
  };
  return (
    <>
      <EdSection title="Coins">
        <div className="ed-coins" role="group" aria-label="Coins">
          {(
            [
              ['pp', 'Platinum (PP)'],
              ['gp', 'Gold (GP)'],
              ['ep', 'Electrum (EP)'],
              ['sp', 'Silver (SP)'],
              ['cp', 'Copper (CP)'],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="ed-field">
              <span className="lbl">{label}</span>
              <NumField
                label={label}
                value={k === 'gp' ? sheet.gp : coins[k]}
                min={0}
                max={10_000_000}
                onChange={(v) =>
                  v !== undefined &&
                  (k === 'gp'
                    ? ed.set({ gp: v }, 'changed gold')
                    : ed.set(
                        { coins: { ...coins, [k]: v } },
                        `changed ${label.split(' ')[0]!.toLowerCase()}`,
                      ))
                }
              />
            </label>
          ))}
        </div>
      </EdSection>
      <EdSection
        title="Items"
        meta={
          <>
            <AddButton
              label="Add an item"
              open={adding}
              full={listFull(sheet, 'equipment')}
              onClick={() => setAdding(!adding)}
            />
            {sheet.equipment.some((i) => i.attunement || i.attuned || needAttune.has(i.id)) && (
              <AttunedCount attuned={attuned} />
            )}
          </>
        }
      >
        {adding && !listFull(sheet, 'equipment') && (
          <AddPanel kind="item" onAdd={addItem} onClose={() => setAdding(false)} />
        )}
        {places.map((place) => {
          const items = sheet.equipment.filter((i) => placeOf(i) === place);
          if (place && items.length === 0) return null;
          return (
            <div key={place || 'on-you'} className="sh-place">
              <h4 className="sh-place-head">
                {place || 'On you'}
                <span className="sh-lvl-count">{items.length}</span>
              </h4>
              {items.length === 0 && <p className="ed-empty small">Nothing on you yet.</p>}
              <div className="sh-flow">
                {items.map((item) => {
                  const name = item.name || 'Item';
                  const canAttune = item.attunement || item.attuned || needAttune.has(item.id);
                  return (
                    <SheetRow
                      key={item.id}
                      name={name}
                      {...(item.ref ? { sheetRef: item.ref } : {})}
                      after={
                        <>
                          {item.quantity !== 1 && <span className="sh-qty">×{item.quantity}</span>}
                          {item.uses && <span className="sh-src">{item.uses.max} charges</span>}
                        </>
                      }
                      actions={
                        <ChangeRemove
                          name={name}
                          open={open?.id === item.id}
                          onChange={() => setOpen(open?.id === item.id ? null : holdItem(item))}
                          onRemove={() => ops.remove(item.id, `removed ${name}`)}
                          before={
                            <>
                              <EquipButton
                                name={name}
                                equipped={!!item.equipped}
                                onToggle={() =>
                                  void toggleItem(
                                    ed.latest,
                                    (s) =>
                                      ed.saveSheet(
                                        s,
                                        `${item.equipped ? 'took off' : 'equipped'} ${name}`,
                                      ),
                                    item.id,
                                    'equipped',
                                    ed.character.edition,
                                  )
                                }
                              />
                              <AttuneButton
                                name={name}
                                attuned={!!item.attuned}
                                canAttune={canAttune}
                                onToggle={() =>
                                  void toggleItem(
                                    ed.latest,
                                    (s) =>
                                      ed.saveSheet(
                                        s,
                                        `${item.attuned ? 'ended attunement to' : 'attuned to'} ${name}`,
                                      ),
                                    item.id,
                                    'attuned',
                                    ed.character.edition,
                                  )
                                }
                              />
                            </>
                          }
                        />
                      }
                      below={
                        open?.id === item.id && (
                          <>
                            <Unlinked was={names.was(item.id)} />
                            <ItemEditor
                              item={item}
                              places={suggestions}
                              onChange={(patch) =>
                                ops.patch(
                                  item.id,
                                  patch.name !== undefined
                                    ? { ...patch, ...names.rename(item, patch.name) }
                                    : patch,
                                  `changed ${name}`,
                                )
                              }
                              onDone={() => setOpen(null)}
                            />
                          </>
                        )
                      }
                    />
                  );
                })}
              </div>
            </div>
          );
        })}
      </EdSection>
    </>
  );
}

/**
 * The Character tab while editing: who the character is (docs/CHARACTER-SHEET.md, item 25), each
 * part optional, then the notes, which only the player sees.
 */
export function EdCharacter({ ed }: { ed: EditApi }) {
  const story = ed.sheet.story ?? {};
  const setPart = (key: keyof SheetStory, text: string) => {
    const next: SheetStory = { ...story, [key]: text };
    if (!text) delete next[key];
    ed.set({ story: next }, `changed the ${STORY_LABELS[key].toLowerCase()}`);
  };
  return (
    <>
      <EdSection title="Character">
        <div className="ed-story">
          {SHEET_STORY_KEYS.map((key) => (
            <label key={key} className="ed-field">
              <span className="lbl">{STORY_LABELS[key]}</span>
              <textarea
                rows={key === 'backstory' ? 6 : 2}
                maxLength={key === 'backstory' ? 50_000 : 10_000}
                value={story[key] ?? ''}
                onChange={(e) => setPart(key, e.target.value)}
              />
            </label>
          ))}
        </div>
      </EdSection>
      <EdSection title="Notes" meta={<span className="sh-subtext">Only you see these</span>}>
        <textarea
          className="ed-notes"
          aria-label="Notes"
          rows={8}
          maxLength={CHARACTER_NOTES_MAX}
          value={ed.character.notes}
          onChange={(e) => ed.setCharacter({ notes: e.target.value }, 'changed the notes')}
        />
      </EdSection>
    </>
  );
}

export function EdForms({ ed }: { ed: EditApi }) {
  // Through the edit history, so Undo takes back a form like any other change.
  return (
    <FormsSection
      character={ed.character}
      inSheet
      onChange={(forms, label) => ed.setCharacter({ forms }, label)}
    />
  );
}
