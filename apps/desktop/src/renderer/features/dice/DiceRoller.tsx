import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { rollAndLog } from '../../stores/dicePoolStore';
import { useRollFloatStore } from '../../stores/rollFloatStore';
import { isMyRoll, useRollLogStore, type RollLogEntry } from '../../stores/rollLogStore';
import { useShellStore } from '../../stores/shellStore';
import { useTableRollStore } from '../../stores/tableRollStore';
import { Icon } from '../shell/icons';
import { DicePool } from './DicePool';
import { PinButton, PinnedRolls } from './PinnedRolls';
import { ShareRollButton } from './ShareRoll';
import { RollReveal, useRollReveal } from './RollReveal';
import { formatTime } from '../../format';

/**
 * The Dice tool (DESIGN.md §6.7), a pop-up above the strip's dice button (ADR 0009): the pool
 * builder, a typed expression for anything the chips cannot say, and the shared roll log. The
 * strip's chips are a mirror of this tool; the modifier, Adv/Dis, typed rolls and the log live
 * only here. Rolling itself is the pool store's `rollAndLog`.
 *
 * The log reads like a chat: oldest at the top, the newest roll at the bottom with the reveal,
 * and the list keeps itself scrolled to the bottom so each new roll lands in view. It has two
 * tabs (ADR 0099): Mine, every roll made here, and Table, the rolls made at the table, everyone's
 * that this console hears, a player's own in both.
 */

const isTableRoll = (e: RollLogEntry): boolean => e.source === 'table';

/** The pool builder with a typed fallback and the shared log (DESIGN.md §6.7). */
export function DiceRoller() {
  const all = useRollLogStore((s) => s.entries);
  const clear = useRollLogStore((s) => s.clear);
  const tab = useRollFloatStore((s) => s.logTab);
  const highlight = useRollFloatStore((s) => s.highlight);
  const onTable = tab === 'table';
  const inTab = onTable ? isTableRoll : isMyRoll;
  const entries = useMemo(() => all.filter(onTable ? isTableRoll : isMyRoll), [all, onTable]);
  const latest = entries[0] ?? null;
  const reveal = useRollReveal(latest);
  const logRef = useRef<HTMLOListElement>(null);
  // Whether the log sits at its end; scrolling up to read older rolls lets go of it.
  const atEnd = useRef(true);

  // Open at the newest roll, and follow each new one down; a roll a float asked for comes
  // into view instead.
  useLayoutEffect(() => {
    const log = logRef.current;
    if (!log) return;
    const picked = highlight
      ? log.querySelector<HTMLElement>(`[data-entry="${CSS.escape(highlight)}"]`)
      : null;
    if (picked && typeof picked.scrollIntoView === 'function') {
      picked.scrollIntoView({ block: 'nearest' });
      atEnd.current = log.scrollHeight - log.scrollTop - log.clientHeight < 4;
      return;
    }
    log.scrollTop = log.scrollHeight;
    atEnd.current = true;
  }, [latest?.id, tab, highlight]);

  // The pick lasts while the pop-up is open.
  useEffect(() => () => useRollFloatStore.getState().setHighlight(null), []);

  // A roll made here while Table shows, a private one, turns to Mine, where its reveal plays.
  // Only a roll just added: clearing a tab can leave an older one newest.
  const before = useRef(all);
  useEffect(() => {
    const newest = all[0];
    const added = !!newest && !before.current.includes(newest);
    before.current = all;
    if (added && onTable && !isTableRoll(newest)) useRollFloatStore.getState().setLogTab('mine');
  }, [all, onTable]);

  // Stay at the end when the log changes size (pins appearing above it, the pop-up resizing).
  useEffect(() => {
    const log = logRef.current;
    if (!log || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (atEnd.current) log.scrollTop = log.scrollHeight;
    });
    observer.observe(log);
    return () => observer.disconnect();
  }, []);
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="dice-roller">
      <TableRollSwitch />
      <DicePool />
      <form
        className="row typed-roll"
        onSubmit={(e) => {
          e.preventDefault();
          if (!input.trim()) return;
          const failed = rollAndLog(input);
          setError(failed);
          if (!failed) setInput('');
        }}
      >
        <span className="muted small">Or type</span>
        <input
          type="text"
          aria-label="Dice expression"
          placeholder="4d6kh3, 2d4x10, d20+5 adv"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <button type="submit" className="btn" disabled={!input.trim()}>
          Roll typed
        </button>
      </form>
      {error && (
        <div className="banner error" role="alert">
          <span>{error}</span>
        </div>
      )}
      <PinnedRolls />
      <div className="row roll-log-head">
        <RollLogTabs />
        <span className="spacer" />
        <span className="muted small">newest at the bottom</span>
        <button
          type="button"
          className="chrome-btn"
          aria-label={onTable ? 'Clear table rolls' : 'Clear my rolls'}
          title={onTable ? 'Clear table rolls' : 'Clear my rolls'}
          disabled={entries.length === 0}
          onClick={() => clear(inTab)}
        >
          <Icon name="trash" />
        </button>
      </div>
      <ol
        className="roll-log"
        id="roll-log"
        aria-label="Roll log"
        title={
          onTable
            ? 'Rolls made at the table, oldest first'
            : 'Pool, tracker, compendium and save rolls, oldest first'
        }
        ref={logRef}
        onScroll={(e) => {
          const log = e.currentTarget;
          atEnd.current = log.scrollHeight - log.scrollTop - log.clientHeight < 4;
        }}
      >
        {entries
          .slice()
          .reverse()
          .map((e) =>
            e === latest ? (
              <li
                key={e.id}
                className={`roll-entry kind-${e.kind} latest${e.id === highlight ? ' picked' : ''}`}
                data-entry={e.id}
                data-testid="latest-roll"
                aria-live="polite"
              >
                <RollReveal entry={e} reveal={reveal} className="roll-total" />
                <RollLabel entry={e} />
                <span
                  className={`muted roll-faces reveal-detail${reveal.settled ? ' settled' : ''}`}
                >
                  {e.faces}
                </span>
                <span className="muted roll-time">{formatTime(e.at)}</span>
                <span className="row-actions roll-actions">
                  <ShareRollButton entry={e} />
                  <PinButton entry={e} />
                </span>
              </li>
            ) : (
              <li
                key={e.id}
                className={`roll-entry kind-${e.kind}${e.id === highlight ? ' picked' : ''}`}
                data-entry={e.id}
              >
                <span className="roll-total">{e.total}</span>
                <RollLabel entry={e} />
                <span className="muted roll-faces">{e.faces}</span>
                <span className="muted roll-time">{formatTime(e.at)}</span>
                <span className="row-actions roll-actions">
                  <ShareRollButton entry={e} />
                  <PinButton entry={e} />
                </span>
              </li>
            ),
          )}
        {entries.length === 0 && (
          <li className="muted">{onTable ? <TableEmpty /> : 'Pick some dice and roll.'}</li>
        )}
      </ol>
    </div>
  );
}

/** Mine and Table (ADR 0099); Table counts the rolls that came while Mine was showing. */
function RollLogTabs() {
  const tab = useRollFloatStore((s) => s.logTab);
  const unseen = useRollFloatStore((s) => s.unseen);
  const setTab = useRollFloatStore((s) => s.setLogTab);
  return (
    <div className="subtablist roll-log-tabs" role="tablist" aria-label="Roll log">
      <button
        type="button"
        role="tab"
        className={`subtab${tab === 'mine' ? ' active' : ''}`}
        aria-selected={tab === 'mine'}
        aria-controls="roll-log"
        onClick={() => setTab('mine')}
      >
        Mine
      </button>
      <button
        type="button"
        role="tab"
        className={`subtab${tab === 'table' ? ' active' : ''}`}
        aria-selected={tab === 'table'}
        aria-controls="roll-log"
        onClick={() => setTab('table')}
      >
        Table
        {unseen > 0 && (
          <span className="badge" aria-label={`${unseen} new`}>
            {unseen}
          </span>
        )}
      </button>
    </div>
  );
}

/** What the Table tab says before anyone has rolled at the table. */
function TableEmpty() {
  const player = useShellStore((s) => s.role === 'player');
  const rollsPrivate = useTableRollStore((s) => s.rollsPrivate);
  if (!player) return <>Rolls your players make at the table land here.</>;
  return rollsPrivate ? (
    <>Your GM keeps each player’s rolls to themselves: your Table rolls land here.</>
  ) : (
    <>Everyone’s Table rolls land here, yours among them.</>
  );
}

/**
 * Table or Private (ADR 0059), in a player console only. Table asks the GM's Trifold to make
 * the roll, so everyone at the table sees the same result; Private rolls here and sends
 * nothing. Away from the table, or with no character, there is nobody to ask: Private.
 */
function TableRollSwitch() {
  const player = useShellStore((s) => s.role === 'player');
  const mode = useTableRollStore((s) => s.mode);
  const atTable = useTableRollStore((s) => !!s.send);
  const setMode = useTableRollStore((s) => s.setMode);
  if (!player) return null;
  const toTable = atTable && mode === 'table';
  return (
    <div className="row table-roll-switch" data-testid="table-roll-switch">
      <span className="seg" role="group" aria-label="Who sees your rolls">
        <button
          type="button"
          className="btn"
          aria-pressed={toTable}
          disabled={!atTable}
          onClick={() => setMode('table')}
        >
          Table
        </button>
        <button
          type="button"
          className="btn"
          aria-pressed={!toTable}
          onClick={() => setMode('private')}
        >
          Private
        </button>
      </span>
      <span className="muted small" role="status">
        {!atTable
          ? 'You are not at the table with a character, so every roll is private.'
          : toTable
            ? 'Rolled on your GM’s computer. Everyone at the table sees it.'
            : 'Rolled here. Nobody else sees it.'}
      </span>
    </div>
  );
}

function RollLabel({ entry }: { entry: RollLogEntry }) {
  return (
    <span className="roll-label">
      <span className={`badge roll-source src-${entry.source}`}>{entry.source}</span> {entry.label}
      {entry.actor ? <span className="muted"> · {entry.actor}</span> : null}
    </span>
  );
}
