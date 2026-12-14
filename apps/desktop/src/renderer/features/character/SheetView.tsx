import { useMemo, useState, type ReactNode } from 'react';
import {
  classLine,
  sheetHp,
  deriveSheet,
  findClass,
  preparedCounts,
  tableNumbers,
  reviewFindings,
  type Finding,
  type FindingAnswer,
  type FindingTarget,
  type HitDieLookup,
  armourText,
  coinsText,
  defenceLines,
  distancesText,
} from '@trifold/rules';
import type { Character, Sheet, SheetItem } from '@trifold/schema';
import { Icon } from '../shell/icons';
import { SubTabs, type SubTab } from '../shell/SubTabs';
import { AwayStatus, RecentRolls } from './AwayStatus';
import { DeadMark } from './CharacterMarks';
import { signed } from './fields';
import { d20 } from './sheetRolls';
import { useClassCheck } from './classCheck';
import { useClassDefinitions, useContentFor } from './classDefinitions';
import { sheetSwaps, type RowSwap } from './SwapChoice';
import { SheetTabPanel, useSheetLayout, useSheetTabs } from './useSheetLayout';
import { ClassCheckList } from './ClassCheckList';
import { Readout } from './Readout';
import { OffNum, RollNum, SetNum, SheetLink, Vital } from './sheetParts';
import { useSheetActions, type SheetRolls } from './useSheetActions';
import {
  ViewAbilities,
  ViewActions,
  ViewEquipment,
  ViewFeatures,
  ViewCharacter,
  ViewSkills,
  type ViewApi,
} from './viewSections';
import { ViewSpells } from './viewSpells';
import { storyShown } from './story';
import { SheetEdition } from './sheetEdition';

export type { SheetRolls };

/**
 * A character's sheet to read and use at the table (docs/PLAYER-MODE.md, "My characters and
 * Sheets"; ADR 0069; its layout, ADR 0080). The header; a turn bar that stays at the top while
 * the sheet scrolls, with the table's HP and conditions (`live`), the roll mode and the last roll;
 * the four numbers every turn needs; then abilities and skills, pinned on the left once the sheet
 * is 640 px wide, beside sub-tabs for actions, spells, features, equipment and notes.
 *
 * What can be pressed looks pressable, and nothing else does (ADR 0080): a rollable number is a
 * boxed button, the one rollable tile has a border and a die, a pip is a dot in a round target
 * that lights on hover, and a row lights only when it opens or has an action. Numbers to read sit
 * on flat or recessed ground with no border. Without `rolls` or `resources` (the GM's card, a
 * preview) the same numbers and pips are drawn inert.
 */

/** The sheet's sub-tabs. Abilities is one only while the sheet is too narrow to pin them. */
type Group = 'actions' | 'spells' | 'abilities' | 'features' | 'equipment' | 'notes';

export function SheetView({
  character,
  onEdit,
  live,
  away,
  tableHp,
  resources,
  rolls,
  contentFor,
  approvals,
  onAnswer,
  sharedBy,
  picture,
  onGive,
  giveLeft,
}: {
  /**
   * Gives an item to someone in a conversation (ADR 0103): while the character is held at a
   * table that keeps messages. The item leaves the sheet only when it is taken.
   */
  onGive?(item: SheetItem): void;
  /** How many of a row can be given still: what it has, less what is on offer already. */
  giveLeft?(item: SheetItem): number;
  character: Character;
  /** The character's picture, before its name: on the player's own sheet, not a shared one. */
  picture?: ReactNode;
  /** The GM's answers to the rules check's findings (ADR 0086), for a campaign's character. */
  approvals?: readonly FindingAnswer[] | undefined;
  /** The GM's side (ADR 0086): Approve and Decline on each finding. */
  onAnswer?(finding: Finding, answer: 'approved' | 'declined'): void;
  /**
   * The player whose shared sheet this is, on the GM's side (ADR 0086): their own books and
   * homebrew are not checked where the setting allows them.
   */
  sharedBy?: string;
  /**
   * The campaign whose Player Character Content the check reads (ADR 0086): the GM's campaign for
   * a player's shared sheet. Absent, the character's own (`useContentFor`).
   */
  contentFor?: string | null;
  /** Absent for a preview (Import from PDF), which has nothing to edit yet. */
  onEdit?(): void;
  /** Resources to track at the table (ADR 0074): saves the sheet, and sends a hit die's healing. */
  resources?: { onChange(sheet: Sheet): void; onHeal?(amount: number): void };
  /** Rolling from the sheet (ADR 0075); absent, its numbers are text. */
  rolls?: SheetRolls;
  /** The table's HP and conditions, shown in the turn bar while connected. */
  live?: ReactNode;
  /**
   * Playing from the Library (ADR 0090): HP, conditions and death saves kept on the sheet, in the
   * turn bar where a table's would be, and Recent rolls. `heldAt` names the joined campaign
   * holding the character at a connected table, where they are kept instead; null when away.
   */
  away?: { heldAt: string | null };
  /**
   * The table's HP, to say when its maximum differs from the sheet's: for a moment while a change
   * travels, or while the GM picks between the two (`choosing`, ADR 0093).
   */
  tableHp?: { max: number; choosing: boolean } | undefined;
}) {
  const t = tableNumbers(character);
  const sheet = character.kind === 'trifold' ? character.sheet : undefined;
  const n = sheet ? deriveSheet(sheet) : null;
  // The rules check (ADR 0085): findings neither kept nor approved are marked in red where the
  // sheet shows them. A campaign's character waits for its GM's answers (ADR 0086).
  const ownCampaign = useContentFor(character);
  const forCampaign = contentFor === undefined ? ownCampaign : contentFor;
  const inCampaign = forCampaign !== null;
  const findings = useClassCheck(character, forCampaign, sharedBy);
  // Hit dice follow each class's own definition (a book's class has the die its record gives).
  const definitions = useClassDefinitions(character.edition, forCampaign);
  const dieOf = useMemo<HitDieLookup | undefined>(
    () => (definitions ? (row) => findClass(row, definitions)?.hitDie : undefined),
    [definitions],
  );
  // Feature rows whose class choice can be changed on the sheet (ADR 0085).
  const swaps = useMemo(
    () => (sheet ? sheetSwaps(sheet, definitions) : new Map<string, RowSwap>()),
    [sheet, definitions],
  );
  const review = reviewFindings(findings, { kept: sheet?.kept, approvals, inCampaign });
  const outside = [...review.pending, ...review.declined];
  const keptFindings = review.kept;
  const unchecked = review.notes;
  /** The title for a number the class rules do not give; undefined where they do. */
  const offAt = (t: FindingTarget): string | undefined => {
    const at = (f: Finding) =>
      f.target?.type === t.type &&
      (t.type !== 'save' || (f.target.type === 'save' && f.target.ability === t.ability));
    const gm = !!onAnswer;
    if (review.declined.some(at))
      return gm
        ? 'Outside of class rules: declined'
        : 'Outside of class rules: declined by your GM';
    if (!review.pending.some(at)) return undefined;
    if (!inCampaign) return 'Outside of class rules';
    return gm
      ? 'Outside of class rules: not approved yet'
      : 'Outside of class rules: your GM must approve';
  };
  const [checkOpen, setCheckOpen] = useState(false);
  const [recent, setRecent] = useState(false);
  const hasBar = !!live || !!away || !!rolls || !!(resources && sheet);

  const { rootRef, barRef, pinned, barHeight, style: layoutStyle } = useSheetLayout(hasBar);

  const actions = useSheetActions({
    sheet,
    characterId: character.id,
    edition: character.edition,
    maxHp: t.maxHp,
    resources,
    rolls,
  });
  const {
    mode,
    setMode,
    problem,
    setProblem,
    concDc,
    setConcDc,
    roll,
    save,
    keep,
    awayHp,
    deathSave,
    endConc,
  } = actions;
  const readout = (
    <Readout
      actor={rolls?.actor ?? character.name}
      actorId={rolls?.actorId}
      event={actions.event}
      onUndo={actions.undo}
    />
  );

  const groups: SubTab<Group>[] = [{ id: 'actions', label: 'Actions' }];
  const editable = !!sheet && !!resources;
  if (
    sheet &&
    (sheet.spells.length > 0 ||
      sheet.slots.some((x) => x > 0) ||
      (editable && sheet.spellcastingAbility))
  ) {
    groups.push({ id: 'spells', label: 'Spells' });
  }
  if (!pinned) groups.push({ id: 'abilities', label: 'Abilities' });
  if (sheet && sheet.features.length > 0) groups.push({ id: 'features', label: 'Features' });
  if (sheet && (editable || sheet.equipment.length > 0 || coinsText(sheet))) {
    groups.push({ id: 'equipment', label: 'Equipment' });
  }
  if (character.notes.trim() || storyShown(sheet).length) {
    groups.push({ id: 'notes', label: 'Character' });
  }
  const { shown, select, anchorRef } = useSheetTabs(groups, 'actions', barHeight);

  const sub = [
    sheet ? classLine(sheet) || `Level ${t.level}` : t.classText || `Level ${t.level}`,
    sheet?.species,
    sheet?.background,
  ]
    .filter(Boolean)
    .join(' · ');

  const api: ViewApi = {
    ...actions,
    character,
    sheet,
    n,
    t,
    editable,
    offAt,
    onEdit,
    resources,
    rolls,
    away,
    dieOf,
    swaps,
    give: onGive,
    giveLeft,
  };
  // The preparation count, once the books' classes are read (CHARACTER-SHEET.md 16).
  const prepared =
    sheet && n ? preparedCounts(sheet, n.modifiers, character.edition, definitions) : [];
  const spells = sheet && n && <ViewSpells api={api} sheet={sheet} n={n} prepared={prepared} />;
  const features = sheet && sheet.features.length > 0 && <ViewFeatures api={api} sheet={sheet} />;
  const equipment = sheet && (editable || sheet.equipment.length > 0 || coinsText(sheet)) && (
    <ViewEquipment api={api} sheet={sheet} />
  );
  const notes = groups.some((g) => g.id === 'notes') && <ViewCharacter character={character} />;

  const panel = (id: Group, body: ReactNode) => (
    <SheetTabPanel id={id} shown={shown} groups={groups}>
      {body}
    </SheetTabPanel>
  );

  return (
    <SheetEdition.Provider value={character.edition}>
      <div
        ref={rootRef}
        className={`sh${pinned ? ' pinned' : ''}`}
        data-testid="sheet-view"
        style={layoutStyle}
      >
        <header className="sh-head">
          {picture}
          <div className="sh-id">
            <h2 className="sheet-view-name">{character.name}</h2>
            <p className="sh-sub">
              <span className="muted small">{sub}</span>
              {character.edition === '2014' && <span className="badge">legacy rules</span>}
            </p>
          </div>
          <div className="sh-actions">
            <SheetLink character={character} />
            {findings.length > 0 && (
              <button
                type="button"
                className={`btn sh-check-btn${outside.length ? ' off' : ''}`}
                aria-expanded={checkOpen}
                aria-label={
                  outside.length
                    ? `${outside.length} outside of class rules`
                    : unchecked.length && !keptFindings.length && !review.approved.length
                      ? 'Class rules not checked'
                      : 'Class rules'
                }
                title={
                  outside.length
                    ? `${outside.length} outside of class rules`
                    : unchecked.length && !keptFindings.length && !review.approved.length
                      ? 'Not checked against class rules'
                      : 'Class rules'
                }
                onClick={() => setCheckOpen((o) => !o)}
              >
                <Icon name="warning" />
                {outside.length > 0 && outside.length}
              </button>
            )}
            {onEdit && (
              <button
                type="button"
                className="btn"
                aria-label={`Edit ${character.name}`}
                onClick={onEdit}
              >
                <Icon name="pencil" />
                Edit
              </button>
            )}
          </div>
        </header>

        {checkOpen && findings.length > 0 && (
          <ClassCheckList
            review={review}
            inCampaign={inCampaign}
            onKeep={inCampaign ? null : keep || null}
            onAnswer={onAnswer ?? null}
            onClose={() => setCheckOpen(false)}
          />
        )}

        {hasBar && (
          <div ref={barRef} className={`turnbar${live || away ? '' : ' no-live'}`}>
            {live ??
              (away && sheet && save && (
                <AwayStatus
                  name={character.name}
                  sheet={sheet}
                  latest={() => actions.latest() ?? sheet}
                  maxHp={t.maxHp}
                  edition={character.edition}
                  heldAt={away.heldAt}
                  onChange={save}
                  onHp={awayHp}
                  onDeathSave={deathSave}
                  marked={!!character.dead}
                />
              ))}
            {sheet && (
              <DeadMark character={character} down={sheetHp(sheet, t.maxHp).current <= 0} />
            )}
            {rolls && (
              <div className="tb-mode">
                <span className="tb-label">Roll with</span>
                <span className="seg" role="group" aria-label="Roll with">
                  {(
                    [
                      ['normal', 'Normal'],
                      ['advantage', 'Advantage'],
                      ['disadvantage', 'Disadvantage'],
                    ] as const
                  ).map(([m, text]) => (
                    <button
                      key={m}
                      type="button"
                      className="btn"
                      aria-pressed={mode === m}
                      onClick={() => setMode(m)}
                    >
                      {text}
                    </button>
                  ))}
                </span>
              </div>
            )}
            {sheet?.concentrating && (
              <div className="tb-conc" role="status" data-testid="concentration">
                <span className="tb-label">Concentrating</span>
                <span className="tb-conc-name">{sheet.concentrating.name}</span>
                {t.saves.con !== undefined && (
                  <span className="sh-kv">
                    <span className="k">Con save</span>
                    {concDc !== null && (
                      <span className="badge warn" title="To keep concentrating after the damage">
                        DC {concDc}
                      </span>
                    )}
                    <RollNum
                      label="Concentration save"
                      expression={d20(t.saves.con)}
                      onRoll={
                        roll &&
                        ((label, expression) => {
                          roll(label, expression);
                          setConcDc(null);
                        })
                      }
                    >
                      {signed(t.saves.con)}
                    </RollNum>
                  </span>
                )}
                {save && (
                  <button
                    type="button"
                    className="chrome-btn xs"
                    aria-label={`End concentration on ${sheet.concentrating.name}`}
                    title="End concentration"
                    onClick={endConc}
                  >
                    <Icon name="close" />
                  </button>
                )}
              </div>
            )}
            {away ? (
              <div className="tb-rolls">
                {readout}
                <button
                  type="button"
                  className="chrome-btn"
                  aria-label="Recent rolls"
                  aria-expanded={recent}
                  title="Recent rolls: this character’s last rolls"
                  onClick={() => setRecent((v) => !v)}
                >
                  <Icon name="list" />
                </button>
              </div>
            ) : (
              readout
            )}
            {away && recent && (
              <RecentRolls actor={rolls?.actor ?? character.name} actorId={rolls?.actorId} />
            )}
            {problem && (
              <div className="banner error wraps tb-problem" role="alert">
                <span>{problem}</span>
                <button type="button" className="btn small" onClick={() => setProblem(null)}>
                  Dismiss
                </button>
              </div>
            )}
          </div>
        )}

        <div className="sh-vitals" role="group" aria-label="Numbers">
          <Vital
            label="AC"
            value={<SetNum set={n?.ac.overridden}>{t.ac}</SetNum>}
            {...(armourText(sheet) ? { title: armourText(sheet)! } : {})}
          />
          <Vital
            label="Max HP"
            value={
              offAt({ type: 'maxHp' }) ? (
                <OffNum off={offAt({ type: 'maxHp' })}>{t.maxHp}</OffNum>
              ) : (
                <SetNum set={n?.maxHp.overridden}>{t.maxHp}</SetNum>
              )
            }
            extra={
              tableHp &&
              tableHp.max !== t.maxHp && (
                <span
                  className="badge"
                  title={
                    tableHp.choosing
                      ? `The table uses ${tableHp.max} while your GM picks between it and your sheet's ${t.maxHp}`
                      : `The table uses ${tableHp.max} until your sheet's number reaches it`
                  }
                >
                  table {tableHp.max}
                </span>
              )
            }
          />
          {roll ? (
            <button
              type="button"
              className="sh-vital rolls"
              aria-label="Roll Initiative"
              title={`Roll initiative: ${d20(t.initiativeBonus)}${
                rolls?.initiative || rolls?.onInitiative ? ', and enter it at the table' : ''
              }`}
              onClick={() => roll('Initiative', d20(t.initiativeBonus), true)}
            >
              <span className="sh-v-label">
                <Icon name="dice" />
                Initiative
              </span>
              <span className="sh-v-val">
                <SetNum set={n?.initiative.overridden}>{signed(t.initiativeBonus)}</SetNum>
              </span>
            </button>
          ) : (
            <Vital
              label="Initiative"
              value={<SetNum set={n?.initiative.overridden}>{signed(t.initiativeBonus)}</SetNum>}
            />
          )}
          <Vital
            label="Speed"
            value={
              <>
                <SetNum set={n?.speed.overridden}>{t.speed}</SetNum>
                <span className="sh-v-unit">ft</span>
              </>
            }
            {...(distancesText(sheet?.speeds)
              ? { title: `Walking ${t.speed} ft; ${distancesText(sheet?.speeds)}` }
              : {})}
          />
        </div>

        {sheet && defenceLines(sheet).length > 0 && (
          <dl className="sh-defs" aria-label="Defences and senses">
            {defenceLines(sheet).map((d) => (
              <div key={d.label}>
                <dt>{d.label}</dt>
                <dd>{d.value}</dd>
              </div>
            ))}
          </dl>
        )}

        <div className="sh-cols">
          <div className="sh-ref">
            {panel(
              'abilities',
              <>
                <ViewAbilities api={api} />
                <ViewSkills api={api} />
              </>,
            )}
          </div>
          <div className="sh-main">
            <span className="sh-anchor" ref={anchorRef} />
            <div className="sh-tabs">
              <SubTabs label="Sheet sections" tabs={groups} active={shown} onSelect={select} />
            </div>
            {panel('actions', <ViewActions api={api} />)}
            {spells && panel('spells', spells)}
            {features && panel('features', features)}
            {equipment && panel('equipment', equipment)}
            {notes && panel('notes', notes)}
          </div>
        </div>
      </div>
    </SheetEdition.Provider>
  );
}
