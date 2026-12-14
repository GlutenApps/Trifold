import {
  slotChoices,
  spellRollDice,
  spellRollsFor,
  type SheetNumbers,
  castingByClass,
  slotPools,
  spellAbility,
  type PreparedCount,
} from '@trifold/rules';
import type { Roll as RecordRoll, Sheet } from '@trifold/schema';
import { Icon } from '../shell/icons';
import { SheetRow } from './LinkedRow';
import { Pips } from './Resources';
import { signed } from './fields';
import { d20 } from './sheetRolls';
import { AddPanel } from './SheetEdit';
import { spellColumnSplit } from './spellColumns';
import { PrepareButton } from './rowActions';
import { OffNum, RollNum, Section, SetNum, type Roll } from './sheetParts';
import { AddButton, type ViewApi } from './viewSections';
import { listFull } from './editorParts';

/**
 * Casting at each level, inside an opened spell (ADR 0089): one line per slot level the sheet
 * has from the spell's level up, with that level's dice (the caster's modifier filled in for a
 * book's SPELL), the slots left and a Cast that spends one. It takes the place of the row's old
 * upcast menu and of the record's roll buttons, so a spell stays one row however many levels it
 * can be cast at. A cantrip has none: it has no slot to choose, and its row's Cast is all of it.
 * A spell a higher slot does nothing more for (`spellUpcasts`) has one line: its own level, or
 * the lowest level with a slot left once those are spent, the slot the row's Cast uses.
 */
function CastAt({
  name,
  level,
  choices,
  rolls,
  modifier,
  upcasts,
  why,
  ends,
  onCast,
  onRoll,
}: {
  name: string;
  level: number;
  /** The slot levels the sheet has from the spell's level up (`slotChoices`). */
  choices: readonly { level: number; left: number }[];
  /** Whether a higher slot does more; true when there is no record to say. */
  upcasts: boolean;
  /** The record's rolls this character can use (`spellRollsFor`). */
  rolls: readonly RecordRoll[];
  /** The spellcasting ability modifier, or null with no spellcasting ability. */
  modifier: number | null;
  /** Why nothing can be cast (not prepared); empty when it can. */
  why: string;
  /** "; ends concentration on Bless", for a concentration spell while concentrating. */
  ends: string;
  /** Spends a slot of that level; absent on a sheet that is only read. */
  onCast: ((slotLevel: number) => void) | null;
  onRoll: Roll;
}) {
  // A level's dice: its own roll, or the nearest below it (more rays or darts, same dice each).
  const diceAt = (at: number) => {
    const levelled = rolls.filter((r) => r.level !== undefined && r.level > 0);
    if (!levelled.length) return rolls;
    const best = Math.max(0, ...levelled.map((r) => r.level!).filter((l) => l <= at));
    return rolls.filter((r) => !r.level || r.level === best);
  };
  const one = choices.find((c) => c.left > 0) ?? choices[0];
  const lines = upcasts ? choices : one ? [one] : [];
  return (
    <div className="sh-castat" role="group" aria-label={`Cast ${name} at`}>
      {choices.length === 0 && (
        <p className="muted small">No slots of level {level} or higher on this sheet.</p>
      )}
      {lines.map((line) => {
        const at = diceAt(line.level);
        const spent = line.left === 0;
        return (
          <div key={line.level} className="sh-castat-line">
            <span className="sh-castat-level">Level {line.level}</span>
            <span className="sh-castat-dice">
              {at.map((r, i) => {
                const { dice, leftOut } = spellRollDice(r.dice, modifier);
                const what = r.description?.trim() || 'roll';
                return (
                  <span key={i} className="sh-castat-roll">
                    {at.length > 1 && <span className="sh-subtext">{what}</span>}
                    <RollNum
                      label={`${name} level ${line.level} ${what}`}
                      expression={dice}
                      onRoll={onRoll}
                      dice
                    >
                      {dice}
                    </RollNum>
                    {leftOut && <span className="sh-subtext">+ spellcasting modifier</span>}
                  </span>
                );
              })}
            </span>
            <span className="sh-castat-left">{spent ? 'None left' : `${line.left} left`}</span>
            {onCast && (
              <button
                type="button"
                className="chrome-btn xs"
                disabled={!!why || spent}
                // Named apart from the row's own Cast, which can be on screen beside it.
                aria-label={`Cast ${name} at level ${line.level}`}
                title={
                  why ||
                  (spent
                    ? `No level ${line.level} slot left`
                    : `Cast: uses a level ${line.level} slot${ends}`)
                }
                onClick={() => onCast(line.level)}
              >
                <Icon name="cast" />
              </button>
            )}
          </div>
        );
      })}
      {!upcasts && choices.length > 1 && (
        <p className="muted small">A higher slot does nothing more for this spell.</p>
      )}
    </div>
  );
}

/** The Spells tab: spell attack and save DC, then each level's slots and spells, in two columns. */
export function ViewSpells({
  api,
  sheet,
  n,
  prepared,
}: {
  api: ViewApi;
  sheet: Sheet;
  n: SheetNumbers;
  /** Each preparing class's count against its limit (`preparedCounts`). */
  prepared: readonly PreparedCount[];
}) {
  const {
    roll,
    save,
    offAt,
    prepOnly,
    setPrepOnly,
    adding,
    setAdding,
    addSpell,
    facts,
    cast,
    togglePrepared,
    removeFrom,
    setSlots,
  } = api;
  const levels = [
    ...new Set([
      ...sheet.spells.map((s) => s.level),
      ...sheet.slots.flatMap((x, i) => (x > 0 ? [i + 1] : [])),
    ]),
  ].sort((a, b) => a - b);
  const unprepared = sheet.spells.some((s) => s.level > 0 && !s.prepared);
  // Several casting classes (ADR 0085 item 6): a spell attack and save DC for each.
  const byClass = castingByClass(sheet, n);
  return (
    <Section
      title="Spells"
      solo
      className="sh-spells"
      meta={
        <>
          {byClass.map((c) => (
            <span key={c.name} className="sh-kv" data-testid="class-casting">
              <span className="k">{c.name}</span>
              <RollNum
                label={`${c.name} spell attack`}
                expression={d20(c.spellAttack.value)}
                onRoll={roll}
                set={c.spellAttack.overridden}
              >
                {signed(c.spellAttack.value)}
              </RollNum>
              <span className="num" title={`${c.name} spell save DC`}>
                DC <SetNum set={c.spellSaveDc.overridden}>{c.spellSaveDc.value}</SetNum>
              </span>
            </span>
          ))}
          {!byClass.length && n.spellAttack && (
            <span className="sh-kv">
              <span className="k">Spell attack</span>
              <RollNum
                label="Spell attack"
                expression={d20(n.spellAttack.value)}
                onRoll={roll}
                set={n.spellAttack.overridden}
              >
                {signed(n.spellAttack.value)}
              </RollNum>
            </span>
          )}
          {!byClass.length && n.spellSaveDc && (
            <span className="sh-kv">
              <span className="k">Save DC</span>
              <span className="num">
                <SetNum set={n.spellSaveDc.overridden}>{n.spellSaveDc.value}</SetNum>
              </span>
            </span>
          )}
          {prepared.map((c) => {
            const over = c.prepared > c.limit;
            return (
              <span
                key={c.name}
                className={`sh-kv${over ? ' over' : ''}`}
                data-testid="prepared-count"
                title={
                  over
                    ? `${c.name} prepares ${c.limit} at this level. Spells a feature keeps always prepared count here too.`
                    : `${c.name} prepares ${c.limit} spells at this level`
                }
              >
                <span className="k">{prepared.length > 1 ? `${c.name} prepared` : 'Prepared'}</span>
                <span className="num">
                  {c.prepared} of {c.limit}
                </span>
              </span>
            );
          })}
          <AddButton api={api} kind="spell" />
          {/* Which spells show, said in words with the lit one pressed, and Prepared
                      wearing the rows' own Prepare icon. */}
          {unprepared && (
            <span className="seg" role="group" aria-label="Show spells">
              <button
                type="button"
                className="btn small"
                aria-pressed={!prepOnly}
                title="Every spell the character knows"
                onClick={() => setPrepOnly(false)}
              >
                Known
              </button>
              <button
                type="button"
                className="btn small"
                aria-pressed={prepOnly}
                title="Only the spells prepared today"
                onClick={() => setPrepOnly(true)}
              >
                <Icon name="checklist" />
                Prepared
              </button>
            </span>
          )}
        </>
      }
    >
      {adding === 'spell' && !listFull(sheet, 'spells') && (
        <AddPanel kind="spell" onAdd={addSpell} onClose={() => setAdding(null)} />
      )}
      {sheet.spells.length === 0 && <p className="muted small">No spells on this sheet yet.</p>}
      {(() => {
        const blocks = levels.map((level) => {
          const all = sheet.spells
            .filter((s) => s.level === level)
            .sort(
              (a, b) =>
                (level > 0 ? Number(b.prepared) - Number(a.prepared) : 0) ||
                a.name.localeCompare(b.name),
            );
          const list = prepOnly && level > 0 ? all.filter((s) => s.prepared) : all;
          const hidden = all.length - list.length;
          // A Pact Magic pool beside another class's slots shows as its own (ADR 0085 item 6).
          const { other, pact } = slotPools(sheet, level);
          const rows = list.length + (hidden > 0 ? 1 : 0) + (other && pact ? 1 : 0);
          const block = (
            <div key={level} className="sh-lvl" data-testid={`spell-level-${level}`}>
              <div className="sh-lvl-head">
                <h4>{level === 0 ? 'Cantrips' : `Level ${level}`}</h4>
                {level === 0 ? (
                  <span className="sh-lvl-count">At will</span>
                ) : (
                  (other ?? pact) && (
                    <>
                      <span className="sh-lvl-count">
                        <OffNum off={offAt({ type: 'slots' })}>
                          {(other ?? pact)!.left} of {(other ?? pact)!.max} slots
                          {!other && ' (Pact Magic)'}
                        </OffNum>
                      </span>
                      <Pips
                        label={other ? `Level ${level} slot` : `Level ${level} Pact Magic slot`}
                        max={(other ?? pact)!.max}
                        used={(other ?? pact)!.max - (other ?? pact)!.left}
                        onChange={save && ((u) => setSlots(level, u, other ? 'other' : 'pact'))}
                      />
                    </>
                  )
                )}
              </div>
              {other && pact && (
                <div
                  className="sh-lvl-head sh-pact"
                  data-testid="pact-pool"
                  title="Pact Magic: these come back on a short rest"
                >
                  <span className="sh-lvl-count">
                    Pact Magic: {pact.left} of {pact.max} slots
                  </span>
                  <Pips
                    label={`Level ${level} Pact Magic slot`}
                    max={pact.max}
                    used={pact.max - pact.left}
                    onChange={save && ((u) => setSlots(level, u, 'pact'))}
                  />
                </div>
              )}
              {list.map((s) => {
                const name = s.name || 'Spell';
                const unready = level > 0 && !s.prepared;
                // One click casts with the lowest slot free at the spell's level or above;
                // a cantrip casts too, and spends nothing.
                const choices = slotChoices(sheet, level);
                const lowest = level === 0 ? 0 : (choices.find((c) => c.left > 0)?.level ?? null);
                const why =
                  level === 0
                    ? ''
                    : unready
                      ? 'Not prepared'
                      : lowest === null
                        ? `No slot of level ${level} or higher left`
                        : '';
                const known = facts.get(s.id);
                const ability = spellAbility(sheet, s);
                const ends =
                  known?.concentration && sheet.concentrating
                    ? `; ends concentration on ${sheet.concentrating.name}`
                    : '';
                return (
                  <SheetRow
                    key={s.id}
                    name={name}
                    sheetRef={s.ref}
                    muted={unready}
                    // With only prepared spells shown, every row would be marked.
                    marked={level > 0 && s.prepared && !prepOnly}
                    // A spell's roll buttons give way to Cast at, which has the same
                    // dice by level with the caster's modifier in them; a cantrip keeps
                    // its roll, the one for the character's level.
                    rolls={level === 0 ? (all) => spellRollsFor(all, 0, sheet) : () => []}
                    opened={
                      level > 0 && (
                        <CastAt
                          name={name}
                          level={level}
                          choices={choices}
                          rolls={known ? spellRollsFor(known.rolls, level, sheet) : []}
                          modifier={ability ? n.modifiers[ability] : null}
                          upcasts={known?.upcasts ?? true}
                          why={unready ? 'Not prepared' : ''}
                          ends={ends}
                          onCast={save && ((slot) => void cast(s, slot))}
                          onRoll={roll}
                        />
                      )
                    }
                    after={
                      <>
                        {byClass.length > 0 && s.class && (
                          <span className="sh-src" title={`Cast as a ${s.class} spell`}>
                            {s.class}
                          </span>
                        )}
                        {known && (known.time || known.range) && (
                          <span
                            className="sh-src sh-spell-meta"
                            title={known.when ? `${known.time}, ${known.when}` : undefined}
                          >
                            {[known.time, known.range].filter(Boolean).join(' · ')}
                          </span>
                        )}
                        {known?.concentration && (
                          <span className="sh-flag" title="Needs concentration">
                            C<span className="sr-only">oncentration</span>
                          </span>
                        )}
                        {known?.ritual && (
                          <span className="sh-flag" title="Can be cast as a ritual">
                            R<span className="sr-only">itual</span>
                          </span>
                        )}
                        {/* The row says it by its look; a screen reader hears it. */}
                        {unready && <span className="sr-only">not prepared</span>}
                      </>
                    }
                    actions={
                      save && (
                        <>
                          {/* No class prepares cantrips: the slot stays empty. */}
                          {level === 0 ? (
                            <span className="row-slot" aria-hidden="true" />
                          ) : (
                            <PrepareButton
                              name={name}
                              prepared={s.prepared}
                              onToggle={() => togglePrepared(s.id)}
                            />
                          )}
                          <button
                            type="button"
                            className="chrome-btn xs"
                            disabled={!!why}
                            aria-label={
                              level === 0
                                ? `Cast ${name}`
                                : `Cast ${name} with a level ${lowest ?? level} slot`
                            }
                            title={
                              why ||
                              (level === 0
                                ? `Cast: a cantrip uses no slot${ends}`
                                : `Cast: uses a level ${lowest} slot${
                                    lowest !== level ? ` (none of level ${level} left)` : ''
                                  }${ends}`)
                            }
                            onClick={() => void cast(s, lowest ?? 0)}
                          >
                            <Icon name="cast" />
                          </button>
                          <button
                            type="button"
                            className="chrome-btn xs"
                            aria-label={`Remove ${name}`}
                            title="Remove from the sheet"
                            onClick={() => removeFrom('spells', s.id, name)}
                          >
                            <Icon name="close" />
                          </button>
                        </>
                      )
                    }
                  />
                );
              })}
              {hidden > 0 && <p className="sh-lvl-hidden">{hidden} more not prepared</p>}
            </div>
          );
          return { rows, block };
        });
        const split = spellColumnSplit(blocks.map((b) => b.rows));
        return (
          <div className="sh-lvls">
            <div className="sh-lvl-col">{blocks.slice(0, split).map((b) => b.block)}</div>
            {split < blocks.length && (
              <div className="sh-lvl-col">{blocks.slice(split).map((b) => b.block)}</div>
            )}
          </div>
        );
      })()}
    </Section>
  );
}
