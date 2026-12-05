import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  armourWorn,
  characterLevel,
  classLine,
  currentLog,
  deriveSheet,
  levelUpBlocked,
  rebuildLog,
  workedOutHitPoints,
} from '@trifold/rules';
import type { Character, DerivedKey, Sheet } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { Icon } from '../shell/icons';
import { SubTabs, type SubTab } from '../shell/SubTabs';
import { LevelUpPanel } from './builder/LevelUpPanel';
import { useClassDefinitions, useContentFor } from './classDefinitions';
import { NumField, signed } from './fields';
import { SheetCampaign } from './LinkedRow';
import { PdfImport } from './PdfImport';
import { scrollParent } from './SheetView';
import { AddBar, AddButton, Chip, EditPanel, Stepper } from './editorParts';
import {
  EdAbilities,
  EdAttacks,
  EdEquipment,
  EdFeatures,
  EdForms,
  EdNotes,
  EdProficiencies,
  EdSkills,
  EdSpells,
  type EditApi,
} from './editorSections';

/**
 * The sheet in its editing state (ADR 0084): Edit turns the sheet into this, with the same
 * header, numbers, left column and tabs, and every value changed where it is read. Each change
 * saves at once; the edit bar names it, and Undo takes it back, up to 50 steps, until Done.
 */

type Group = 'actions' | 'spells' | 'abilities' | 'features' | 'equipment' | 'notes' | 'forms';
const PIN_FROM = 640;
const HISTORY = 50;
/** Changes with the same name this close together (typing in one field) are one step. */
const COALESCE_MS = 1500;

type Snapshot = Pick<Character, 'name' | 'edition' | 'sheet' | 'notes' | 'forms' | 'build'>;
const snapshot = (c: Character): Snapshot => ({
  name: c.name,
  edition: c.edition,
  sheet: c.sheet,
  notes: c.notes,
  forms: c.forms,
  build: c.build,
});

/** Every change the editor makes, kept so Undo can take it back. */
function useEditHistory(id: string, fallback: Character) {
  const change = useCharacterStore((s) => s.change);
  const steps = useRef<{ label: string; before: Snapshot; at: number }[]>([]);
  const [status, setStatus] = useState<{ undone: boolean; label: string } | null>(null);
  const current = () =>
    useCharacterStore.getState().characters.find((c) => c.id === id) ?? fallback;

  const apply = (patch: Partial<Character>, label: string) => {
    const now = Date.now();
    const last = steps.current[steps.current.length - 1];
    if (last && last.label === label && now - last.at < COALESCE_MS) {
      last.at = now;
    } else {
      steps.current.push({ label, before: snapshot(current()), at: now });
      if (steps.current.length > HISTORY) steps.current.shift();
    }
    change(id, patch);
    setStatus({ undone: false, label });
  };
  const undo = () => {
    const step = steps.current.pop();
    if (!step) return;
    change(id, step.before);
    setStatus({ undone: true, label: step.label });
  };
  const next = steps.current[steps.current.length - 1];
  return { apply, undo, current, status, nextUndo: next?.label ?? null };
}

/** The kinds a defence, sense or speed chip can be, as the add bar offers them. */
const DEFENCE_KINDS = [
  { id: 'resist', label: 'Resistant to', place: 'defenses' },
  { id: 'immune', label: 'Immune to', place: 'defenses' },
  { id: 'vulnerable', label: 'Vulnerable to', place: 'defenses' },
  { id: 'conditionImmune', label: 'Condition immunity', place: 'defenses' },
  { id: 'darkvision', label: 'Darkvision', place: 'senses' },
  { id: 'blindsight', label: 'Blindsight', place: 'senses' },
  { id: 'tremorsense', label: 'Tremorsense', place: 'senses' },
  { id: 'truesight', label: 'Truesight', place: 'senses' },
  { id: 'fly', label: 'Fly speed', place: 'speeds' },
  { id: 'swim', label: 'Swim speed', place: 'speeds' },
  { id: 'climb', label: 'Climb speed', place: 'speeds' },
  { id: 'burrow', label: 'Burrow speed', place: 'speeds' },
] as const;
type DefenceKind = (typeof DEFENCE_KINDS)[number]['id'];
type ListKey = 'resist' | 'immune' | 'vulnerable' | 'conditionImmune';
type FeetPlace = 'senses' | 'speeds';
const NO_DEFENCES = { resist: [], immune: [], vulnerable: [], conditionImmune: [] };

function DefencesSection({
  ed,
  adding,
  setAdding,
}: {
  ed: EditApi;
  adding: boolean;
  setAdding(on: boolean): void;
}) {
  const [kind, setKind] = useState<DefenceKind>('resist');
  const { sheet } = ed;
  const defenses = sheet.defenses ?? NO_DEFENCES;
  const meta = DEFENCE_KINDS.find((k) => k.id === kind)!;
  const chips: { key: string; kind: string; value: string; remove(): void }[] = [];
  for (const k of DEFENCE_KINDS) {
    if (k.place === 'defenses') {
      const id = k.id as ListKey;
      for (const v of defenses[id]) {
        chips.push({
          key: `${id}:${v}`,
          kind: k.label,
          value: v,
          remove: () =>
            ed.set(
              { defenses: { ...defenses, [id]: defenses[id].filter((x) => x !== v) } },
              `removed ${k.label.toLowerCase()} ${v}`,
            ),
        });
      }
    } else {
      const place = k.place as FeetPlace;
      const feet = (sheet[place] as Partial<Record<string, number>> | undefined)?.[k.id];
      if (feet === undefined) continue;
      chips.push({
        key: k.id,
        kind: k.label,
        value: `${feet} ft`,
        remove: () =>
          ed.set(
            { [place]: { ...sheet[place], [k.id]: undefined } },
            `removed ${k.label.toLowerCase()}`,
          ),
      });
    }
  }
  const add = (text: string) => {
    if (meta.place === 'defenses') {
      const id = meta.id as ListKey;
      const v = text.slice(0, 40);
      if (defenses[id].includes(v) || defenses[id].length >= 30) return;
      ed.set(
        { defenses: { ...defenses, [id]: [...defenses[id], v] } },
        `added ${meta.label.toLowerCase()} ${v}`,
      );
    } else {
      const feet = Math.round(Number(text));
      if (!Number.isFinite(feet)) return;
      const place = meta.place as FeetPlace;
      ed.set(
        { [place]: { ...sheet[place], [meta.id]: Math.min(1000, Math.max(0, feet)) } },
        `set ${meta.label.toLowerCase()} to ${feet} ft`,
      );
    }
  };
  return (
    <section className="sh-sec" aria-label="Defences, senses and speeds">
      <div className="sh-sec-head">
        <h3>Defences, senses and speeds</h3>
        <div className="sh-meta">
          <AddButton
            label="Add a defence or sense"
            open={adding}
            onClick={() => setAdding(!adding)}
          />
        </div>
      </div>
      {adding && (
        <AddBar
          label="Add a defence or sense"
          placeholder={
            meta.place === 'defenses'
              ? kind === 'conditionImmune'
                ? 'A condition'
                : 'A damage type'
              : 'Distance'
          }
          kinds={DEFENCE_KINDS}
          kind={kind}
          onKind={(k) => setKind(k as DefenceKind)}
          numeric={meta.place !== 'defenses'}
          onAdd={add}
          onClose={() => setAdding(false)}
        />
      )}
      {chips.length === 0 && !adding ? (
        <p className="ed-empty small">None: no resistances, special senses or other speeds.</p>
      ) : (
        <div className="ed-chips">
          {chips.map((c) => (
            <Chip key={c.key} kind={c.kind} value={c.value} onRemove={c.remove} />
          ))}
        </div>
      )}
    </section>
  );
}

/** A worked-out tile's panel: the number set by hand, and Reset. */
function ByHandField({
  label,
  derived,
  sign,
  onSet,
  min = -20,
  max = 99,
}: {
  label: string;
  derived: { value: number; base: number; overridden: boolean };
  sign: boolean;
  onSet(v: number | undefined): void;
  min?: number;
  max?: number;
}) {
  const show = (v: number) => (sign ? signed(v) : String(v));
  return (
    <div className="ed-fields">
      <label className="ed-field">
        <span className="lbl">Set by hand</span>
        <NumField
          label={`${label}, set by hand`}
          value={derived.overridden ? derived.value : undefined}
          min={min}
          max={max}
          optional
          placeholder={String(derived.base)}
          onChange={onSet}
        />
      </label>
      {derived.overridden && (
        <button type="button" className="btn small" onClick={() => onSet(undefined)}>
          <Icon name="undo" />
          Reset to {show(derived.base)}
        </button>
      )}
    </div>
  );
}

export function SheetEditor({
  character,
  onDone,
  picture,
}: {
  character: Character;
  onDone(): void;
  /** The character's picture, beside its name and Who they are. */
  picture?: ReactNode;
}) {
  const id = character.id;
  const sheet = character.sheet!;
  const n = deriveSheet(sheet);
  const history = useEditHistory(id, character);
  const latestSheet = () => history.current().sheet ?? sheet;
  const ed: EditApi = {
    character,
    sheet,
    n,
    set: (patch, label) => history.apply({ sheet: { ...latestSheet(), ...patch } }, label),
    setCharacter: (patch, label) => history.apply(patch, label),
    override: (key: DerivedKey, value, label) => {
      const overrides = { ...latestSheet().overrides };
      if (value === undefined) delete overrides[key];
      else overrides[key] = value;
      history.apply(
        { sheet: { ...latestSheet(), overrides } },
        value === undefined ? `reset ${label.replace(/^set /, '')}` : label,
      );
    },
    latest: latestSheet,
    saveSheet: (next, label) => history.apply({ sheet: next }, label),
  };

  const empty = !sheet.species && !sheet.background && !classLine(sheet);
  const [who, setWho] = useState(empty);
  const [levelling, setLevelling] = useState(false);
  // Level up works on any character whose class its books define (ADR 0085 §4).
  // In the content set of the campaign the character plays in (ADR 0086).
  const contentFor = useContentFor(character);
  const definitions = useClassDefinitions(character.edition, contentFor);
  const levelUpWhyNot = definitions
    ? levelUpBlocked(sheet, character.build, definitions.classes)
    : 'Reading the class rules…';
  const [updating, setUpdating] = useState(false);
  const [tile, setTile] = useState<'ac' | 'maxHp' | 'initiative' | null>(null);
  const [group, setGroup] = useState<Group>('actions');
  const [adding, setAdding] = useState<'defence' | 'attack' | 'item' | 'spell' | null>(null);
  const [width, setWidth] = useState(0);
  const [barHeight, setBarHeight] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const speciesRef = useRef<HTMLInputElement>(null);
  const backgroundRef = useRef<HTMLInputElement>(null);
  const castRef = useRef<HTMLSelectElement>(null);
  const switched = useRef(false);

  // Measured before the first paint, so a wide panel never shows the narrow layout's tabs first.
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const el = barRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setBarHeight(el.offsetHeight));
    ro.observe(el);
    setBarHeight(el.offsetHeight);
    return () => ro.disconnect();
  }, []);

  const pinned = width >= PIN_FROM;
  const groups: SubTab<Group>[] = [
    { id: 'actions', label: 'Actions' },
    { id: 'spells', label: 'Spells' },
    ...(pinned ? [] : [{ id: 'abilities' as const, label: 'Abilities' }]),
    { id: 'features', label: 'Features' },
    { id: 'equipment', label: 'Equipment' },
    { id: 'notes', label: 'Notes' },
    { id: 'forms', label: 'Forms' },
  ];
  const shown: Group = groups.some((g) => g.id === group) ? group : 'actions';
  const select = (g: Group) => {
    switched.current = true;
    setGroup(g);
  };
  useLayoutEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    const anchor = anchorRef.current;
    const scroller = scrollParent(anchor);
    if (!anchor || !scroller) return;
    const top = anchor.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    if (top < barHeight) scroller.scrollTop += top - barHeight;
  }, [shown, barHeight]);

  /** Focus a field once what holds it has opened. */
  const focusSoon = (ref: React.RefObject<HTMLElement | null>) =>
    window.setTimeout(() => {
      ref.current?.focus();
      ref.current?.scrollIntoView?.({ block: 'center' });
    }, 0);
  const missing: { label: string; go(): void }[] = [];
  if (!character.name.trim()) missing.push({ label: 'Name', go: () => focusSoon(nameRef) });
  if (!sheet.species.trim())
    missing.push({ label: 'Species', go: () => (setWho(true), focusSoon(speciesRef)) });
  if (!sheet.background.trim())
    missing.push({ label: 'Background', go: () => (setWho(true), focusSoon(backgroundRef)) });
  if (sheet.attacks.length === 0)
    missing.push({ label: 'Attacks', go: () => (select('actions'), setAdding('attack')) });
  if (sheet.equipment.length === 0)
    missing.push({ label: 'Equipment', go: () => (select('equipment'), setAdding('item')) });
  if (!sheet.spellcastingAbility && (sheet.spells.length > 0 || sheet.slots.some((x) => x > 0)))
    missing.push({
      label: 'Spellcasting ability',
      go: () => (select('spells'), focusSoon(castRef)),
    });

  const worn = armourWorn(sheet);
  const fromItems = [worn.body?.item, worn.shield?.item].filter((x): x is string => !!x);
  const acBadge = n.ac.overridden
    ? 'set by hand'
    : fromItems.length
      ? 'from equipment'
      : worn.body || worn.shield
        ? 'armour setting'
        : 'Dex';
  const hp = sheet.hpLog ? workedOutHitPoints(sheet) : null;
  const hpBadge = n.maxHp.overridden ? 'set by hand' : 'worked out';
  const classes = sheet.classes;
  const setClass = (i: number, patch: Partial<Sheet['classes'][number]>, label: string) =>
    ed.set({ classes: classes.map((c, j) => (j === i ? { ...c, ...patch } : c)) }, label);

  const panel = (g: Group, body: ReactNode) => (
    <div
      className={`sh-grp sh-grp-${g}${shown === g ? ' on' : ''}`}
      role="tabpanel"
      aria-label={groups.find((x) => x.id === g)?.label ?? 'Abilities'}
    >
      <div className="sh-grp-in">{body}</div>
    </div>
  );

  const bar = (
    <div ref={barRef} className="turnbar ed-bar" role="region" aria-label="Editing">
      <div className="eb-main">
        <span className="eb-state">
          <Icon name="pencil" size={12} />
          Editing
        </span>
        <span className="eb-status muted small" role="status" data-testid="edit-status">
          {history.status
            ? `${history.status.undone ? 'Undone' : 'Saved'}: ${history.status.label}`
            : 'Changes save as you make them.'}
        </span>
        <span className="eb-actions">
          <button
            type="button"
            className="btn"
            disabled={!history.nextUndo}
            title={history.nextUndo ? `Undo: ${history.nextUndo}` : 'Nothing to undo'}
            onClick={history.undo}
          >
            <Icon name="undo" />
            Undo
          </button>
          <button
            type="button"
            className="btn"
            aria-pressed={updating}
            onClick={() => setUpdating((v) => !v)}
          >
            <Icon name="scroll" />
            Update from PDF…
          </button>
          <button type="button" className="btn primary" onClick={onDone}>
            Done
          </button>
        </span>
      </div>
      {missing.length > 0 && (
        <div className="eb-missing" role="group" aria-label="Not set yet">
          <span className="tb-label">Not set yet</span>
          {missing.map((m) => (
            <button key={m.label} type="button" className="btn small" onClick={m.go}>
              {m.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );

  const left = (
    <>
      <EdAbilities ed={ed} />
      <EdSkills ed={ed} />
      <EdProficiencies ed={ed} />
    </>
  );

  return (
    <SheetCampaign.Provider value={character.builtFor?.name ?? null}>
      <div
        ref={rootRef}
        className={`sh editing${pinned ? ' pinned' : ''}`}
        data-testid="sheet-editor"
        style={{ '--tb-h': `${barHeight}px` } as CSSProperties}
      >
        {bar}
        {updating ? (
          <PdfImport
            name={character.name}
            mode="replace"
            onCancel={() => setUpdating(false)}
            replacing={{ sheet, build: currentLog(sheet, character.build) }}
            onDone={(preview, _name, edition) => {
              // The log keeps what the new sheet agrees with (ADR 0085 §4), and findings kept as
              // they are stay kept.
              const kept = [...new Set([...(sheet.kept ?? []), ...(preview.sheet.kept ?? [])])];
              history.apply(
                {
                  sheet: { ...preview.sheet, ...(kept.length ? { kept: kept.slice(0, 200) } : {}) },
                  edition,
                  build: rebuildLog(currentLog(sheet, character.build), preview.sheet, edition),
                  ...(character.notes.trim() ? {} : { notes: preview.notes }),
                },
                'updated the sheet from a PDF',
              );
              setUpdating(false);
            }}
          />
        ) : (
          <>
            <header className={`ed-head${picture ? ' has-picture' : ''}`}>
              {picture}
              <div className="ed-namerow">
                <input
                  ref={nameRef}
                  type="text"
                  className="title-field grow"
                  aria-label="Character name"
                  placeholder="Name"
                  maxLength={80}
                  value={character.name}
                  onChange={(e) =>
                    ed.setCharacter({ name: e.target.value }, 'renamed the character')
                  }
                />
                <span className="seg" role="group" aria-label="Rules">
                  {(
                    [
                      ['2024', '2024 rules'],
                      ['2014', 'Legacy rules'],
                    ] as const
                  ).map(([e, text]) => (
                    <button
                      key={e}
                      type="button"
                      className="btn"
                      aria-pressed={character.edition === e}
                      onClick={() =>
                        character.edition !== e &&
                        ed.setCharacter({ edition: e }, `changed to ${text.toLowerCase()}`)
                      }
                    >
                      {text}
                    </button>
                  ))}
                </span>
              </div>
              <button
                type="button"
                className="sh-disc ed-summary"
                aria-expanded={who}
                onClick={() => setWho((v) => !v)}
              >
                <span className="sh-chev">
                  <Icon name="right" size={12} />
                </span>
                <span className="k">Who they are</span>
                <span className="muted">
                  {[classLine(sheet) || `Level ${n.level}`, sheet.species, sheet.background]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </button>
              {who &&
                (levelling && !levelUpWhyNot ? (
                  <LevelUpPanel
                    character={character}
                    onApply={(next, build) => {
                      history.apply({ sheet: next, build }, 'levelled up');
                      setLevelling(false);
                    }}
                    onClose={() => setLevelling(false)}
                  />
                ) : (
                  <EditPanel title="Who they are">
                    <div className="ed-fields">
                      <label className="ed-field">
                        <span className="lbl">Species</span>
                        <input
                          ref={speciesRef}
                          type="text"
                          className="w-mid"
                          aria-label="Species"
                          maxLength={80}
                          value={sheet.species}
                          onChange={(e) =>
                            ed.set({ species: e.target.value }, 'changed the species')
                          }
                        />
                      </label>
                      <label className="ed-field">
                        <span className="lbl">Background</span>
                        <input
                          ref={backgroundRef}
                          type="text"
                          className="w-mid"
                          aria-label="Background"
                          maxLength={80}
                          value={sheet.background}
                          onChange={(e) =>
                            ed.set({ background: e.target.value }, 'changed the background')
                          }
                        />
                      </label>
                    </div>
                    <div className="ed-classes" role="group" aria-label="Classes">
                      {classes.map((c, i) => {
                        const name = c.name || `class ${i + 1}`;
                        return (
                          <div key={i} className="ed-class">
                            <input
                              type="text"
                              className="w-mid"
                              aria-label={`Class ${i + 1}`}
                              placeholder="Class"
                              maxLength={80}
                              value={c.name}
                              onChange={(e) =>
                                setClass(i, { name: e.target.value }, `changed class ${i + 1}`)
                              }
                            />
                            <input
                              type="text"
                              className="w-mid"
                              aria-label={`Subclass ${i + 1}`}
                              placeholder="Subclass"
                              maxLength={80}
                              value={c.subclass}
                              onChange={(e) =>
                                setClass(
                                  i,
                                  { subclass: e.target.value },
                                  `changed subclass ${i + 1}`,
                                )
                              }
                            />
                            <Stepper
                              label={`${name} level`}
                              value={c.level}
                              min={1}
                              max={20}
                              onChange={(v) => setClass(i, { level: v }, `changed ${name}’s level`)}
                            />
                            <button
                              type="button"
                              className="chrome-btn xs"
                              aria-label={`Remove ${name}`}
                              title="Remove this class"
                              onClick={() =>
                                ed.set(
                                  { classes: classes.filter((_, j) => j !== i) },
                                  `removed ${name}`,
                                )
                              }
                            >
                              <Icon name="close" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                    <div className="ed-panel-foot">
                      <button
                        type="button"
                        className="btn small primary"
                        disabled={classes.length >= 13}
                        onClick={() =>
                          ed.set(
                            { classes: [...classes, { name: '', subclass: '', level: 1 }] },
                            'added a class',
                          )
                        }
                      >
                        <Icon name="plus" />
                        Add a class
                      </button>
                      {characterLevel(sheet) < 20 && (
                        <button
                          type="button"
                          className="btn small"
                          disabled={!!levelUpWhyNot}
                          title={levelUpWhyNot ?? undefined}
                          onClick={() => setLevelling(true)}
                        >
                          <Icon name="up" />
                          Level up
                        </button>
                      )}
                    </div>
                  </EditPanel>
                ))}
            </header>

            <div className="ed-top">
              <section className="sh-sec" aria-label="In a fight">
                <div className="sh-sec-head">
                  <h3>In a fight</h3>
                </div>
                <p className="ed-hint">
                  {hp
                    ? 'AC, Max HP and Initiative are worked out: press one to see where it comes from or set it by hand.'
                    : 'AC and Initiative are worked out: press one to see where it comes from or set it by hand.'}
                </p>
                <div className="sh-vitals ed-vitals" role="group" aria-label="Numbers">
                  <button
                    type="button"
                    className="sh-vital rolls"
                    aria-expanded={tile === 'ac'}
                    aria-label={`AC ${n.ac.value}, ${acBadge}`}
                    onClick={() => setTile(tile === 'ac' ? null : 'ac')}
                  >
                    <span className="sh-v-label">
                      AC
                      <span className="badge">{acBadge}</span>
                    </span>
                    <span className={`sh-v-val${n.ac.overridden ? ' set' : ''}`}>{n.ac.value}</span>
                  </button>
                  {hp ? (
                    <button
                      type="button"
                      className="sh-vital rolls"
                      aria-expanded={tile === 'maxHp'}
                      aria-label={`Max HP ${n.maxHp.value}, ${hpBadge}`}
                      onClick={() => setTile(tile === 'maxHp' ? null : 'maxHp')}
                    >
                      <span className="sh-v-label">
                        Max HP
                        <span className="badge">{hpBadge}</span>
                      </span>
                      <span className={`sh-v-val${n.maxHp.overridden ? ' set' : ''}`}>
                        {n.maxHp.value}
                      </span>
                    </button>
                  ) : (
                    <label className="sh-vital ed-vin">
                      <span className="sh-v-label">Max HP</span>
                      <NumField
                        label="Max HP"
                        value={sheet.maxHp}
                        min={1}
                        max={999}
                        onChange={(v) => v !== undefined && ed.set({ maxHp: v }, 'changed max HP')}
                      />
                    </label>
                  )}
                  <button
                    type="button"
                    className="sh-vital rolls"
                    aria-expanded={tile === 'initiative'}
                    aria-label={`Initiative ${signed(n.initiative.value)}, ${n.initiative.overridden ? 'set by hand' : 'Dex'}`}
                    onClick={() => setTile(tile === 'initiative' ? null : 'initiative')}
                  >
                    <span className="sh-v-label">
                      Initiative
                      <span className="badge">
                        {n.initiative.overridden ? 'set by hand' : 'Dex'}
                      </span>
                    </span>
                    <span className={`sh-v-val${n.initiative.overridden ? ' set' : ''}`}>
                      {signed(n.initiative.value)}
                    </span>
                  </button>
                  <label className="sh-vital ed-vin">
                    <span className="sh-v-label">
                      Speed
                      {n.speed.overridden && <span className="badge">set by hand</span>}
                    </span>
                    <span className="ed-vin-row">
                      <NumField
                        label="Speed"
                        value={sheet.speed}
                        min={0}
                        max={200}
                        onChange={(v) => v !== undefined && ed.set({ speed: v }, 'changed speed')}
                      />
                      <span className="sh-v-unit">ft</span>
                    </span>
                  </label>
                </div>
                {n.speed.overridden && (
                  <p className="muted small">
                    The sheet shows a speed of {n.speed.value} ft, set by hand.{' '}
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => ed.override('speed', undefined, 'set speed')}
                    >
                      Use {sheet.speed} ft
                    </button>
                  </p>
                )}
                {tile === 'ac' && (
                  <EditPanel title="Armour class" onDone={() => setTile(null)}>
                    <p className="small" data-testid="armour-from-items">
                      {fromItems.length
                        ? `From what is equipped in Equipment: ${fromItems.join(' and ')}. The settings below count only for armour Equipment does not know.`
                        : worn.body || worn.shield
                          ? 'From the armour setting below. Equip armour in Equipment and it counts instead.'
                          : 'No armour: 10 + Dexterity. Equip armour in Equipment, or use the setting below.'}
                    </p>
                    <div className="ed-fields">
                      <label className="ed-field">
                        <span className="lbl">Armour setting</span>
                        <select
                          aria-label="Armour"
                          value={sheet.armor.kind}
                          onChange={(e) =>
                            ed.set(
                              {
                                armor: {
                                  ...sheet.armor,
                                  kind: e.target.value as Sheet['armor']['kind'],
                                },
                              },
                              'changed the armour setting',
                            )
                          }
                        >
                          <option value="none">None (10 + Dex)</option>
                          <option value="light">Light (base + Dex)</option>
                          <option value="medium">Medium (base + Dex, at most 2)</option>
                          <option value="heavy">Heavy (base)</option>
                        </select>
                      </label>
                      {sheet.armor.kind !== 'none' && (
                        <span className="ed-field">
                          <span className="lbl">Armour’s base AC</span>
                          <Stepper
                            label="Armour’s base AC"
                            value={sheet.armor.base}
                            min={0}
                            max={30}
                            onChange={(v) =>
                              ed.set(
                                { armor: { ...sheet.armor, base: v } },
                                'changed the armour’s base AC',
                              )
                            }
                          />
                        </span>
                      )}
                      <label className="field inline">
                        <input
                          type="checkbox"
                          aria-label="Shield"
                          checked={sheet.armor.shield}
                          onChange={(e) =>
                            ed.set(
                              { armor: { ...sheet.armor, shield: e.target.checked } },
                              'changed the shield',
                            )
                          }
                        />
                        Shield (+2)
                      </label>
                      <span className="ed-field">
                        <span className="lbl">Other AC bonus</span>
                        <Stepper
                          label="Other AC bonus"
                          value={sheet.armor.bonus}
                          min={-10}
                          max={10}
                          onChange={(v) =>
                            ed.set(
                              { armor: { ...sheet.armor, bonus: v } },
                              'changed the other AC bonus',
                            )
                          }
                        />
                      </span>
                    </div>
                    <ByHandField
                      label="AC"
                      derived={n.ac}
                      sign={false}
                      onSet={(v) => ed.override('ac', v, 'set AC by hand')}
                    />
                  </EditPanel>
                )}
                {tile === 'maxHp' && hp && (
                  <EditPanel title="Max HP" onDone={() => setTile(null)}>
                    <ul className="small" data-testid="max-hp-parts">
                      {hp.base && (
                        <li>
                          {hp.base.levels === 1 ? 'Level 1' : `Levels 1 to ${hp.base.levels}`}, as
                          the sheet had {hp.base.levels === 1 ? 'it' : 'them'} before Level up:{' '}
                          {hp.base.hp + hp.constitution * hp.base.levels}
                        </li>
                      )}
                      {hp.rolls.length > 0 && (
                        <li>
                          Hit dice {hp.rolls.join(', ')}, with Constitution{' '}
                          {signed(hp.constitution)} a level:{' '}
                          {hp.rolls.reduce((t, r) => t + Math.max(1, r + hp.constitution), 0)}
                        </li>
                      )}
                      {hp.features.map((f) => (
                        <li key={f.name}>
                          {f.name}: +{f.hp}
                        </li>
                      ))}
                      <li>
                        <strong>Worked out: {hp.total}</strong>
                      </li>
                    </ul>
                    {hp.uncounted > 0 && (
                      <p className="small warn-text" data-testid="max-hp-uncounted">
                        {hp.uncounted === 1 ? '1 level' : `${hp.uncounted} levels`} on the sheet{' '}
                        {hp.uncounted === 1 ? 'is' : 'are'} not in the build log, so{' '}
                        {hp.uncounted === 1 ? 'its' : 'their'} hit points are not counted. Use Level
                        up for new levels, or set max HP by hand.
                      </p>
                    )}
                    <p className="small muted">
                      Constitution, new levels and some features, such as Dwarven Toughness, change
                      it on their own. Set it by hand for anything else that raises it.
                    </p>
                    <ByHandField
                      label="Max HP"
                      derived={n.maxHp}
                      sign={false}
                      min={1}
                      max={999}
                      onSet={(v) => ed.override('maxHp', v, 'set max HP by hand')}
                    />
                  </EditPanel>
                )}
                {tile === 'initiative' && (
                  <EditPanel title="Initiative" onDone={() => setTile(null)}>
                    <p className="small">
                      Worked out from Dexterity: {signed(n.initiative.base)}. Set it by hand for a
                      feat or feature that adds to it.
                    </p>
                    <ByHandField
                      label="Initiative"
                      derived={n.initiative}
                      sign
                      onSet={(v) => ed.override('initiative', v, 'set initiative by hand')}
                    />
                  </EditPanel>
                )}
              </section>
              <DefencesSection
                ed={ed}
                adding={adding === 'defence'}
                setAdding={(on) => setAdding(on ? 'defence' : null)}
              />
            </div>

            <div className="sh-cols">
              <div className="sh-ref">{panel('abilities', left)}</div>
              <div className="sh-main">
                <span className="sh-anchor" ref={anchorRef} />
                <div className="sh-tabs">
                  <SubTabs label="Sheet sections" tabs={groups} active={shown} onSelect={select} />
                </div>
                {panel(
                  'actions',
                  <EdAttacks
                    ed={ed}
                    adding={adding === 'attack'}
                    setAdding={(on) => setAdding(on ? 'attack' : null)}
                  />,
                )}
                {panel(
                  'spells',
                  <EdSpells
                    ed={ed}
                    adding={adding === 'spell'}
                    setAdding={(on) => setAdding(on ? 'spell' : null)}
                    castRef={castRef}
                  />,
                )}
                {panel('features', <EdFeatures ed={ed} />)}
                {panel(
                  'equipment',
                  <EdEquipment
                    ed={ed}
                    adding={adding === 'item'}
                    setAdding={(on) => setAdding(on ? 'item' : null)}
                  />,
                )}
                {panel('notes', <EdNotes ed={ed} />)}
                {panel('forms', <EdForms character={character} />)}
              </div>
            </div>
          </>
        )}
      </div>
    </SheetCampaign.Provider>
  );
}
