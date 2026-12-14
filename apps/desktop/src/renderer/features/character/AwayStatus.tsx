import { useState } from 'react';
import {
  changeSheetHp,
  setSheetConditions,
  setSheetDeathSaves,
  sheetConditions,
  sheetDeathSaves,
  sheetHp,
  type HpResult,
  type SheetHpChange,
} from '@trifold/rules';
import type { CharacterEdition, ConditionInstance, Sheet } from '@trifold/schema';
import { formatTime } from '../../format';
import { rolledBy, useRollLogStore } from '../../stores/rollLogStore';
import { HeldConditions } from '../campaign/HeldConditions';
import { HpChip, HpEditor, hpText } from '../campaign/HpBetweenFights';
import { Icon } from '../shell/icons';

/**
 * Playing from the Library (ADR 0090): the character's HP, conditions and death saves as the
 * sheet keeps them, in the turn bar where a table's would be, with the same HP editor and
 * condition picker. While the character is held at a connected table they are the table's, shown
 * read only.
 */
export function AwayStatus({
  name,
  sheet,
  latest,
  maxHp,
  edition,
  heldAt,
  onChange,
  onHp,
  onDeathSave,
  marked = false,
}: {
  name: string;
  /** The sheet as drawn. */
  sheet: Sheet;
  /** The sheet as it is now, which every change is made to (see ResourcesSection). */
  latest(): Sheet;
  maxHp: number;
  edition: CharacterEdition;
  /** The joined campaign holding the character at a connected table; null when away. */
  heldAt: string | null;
  onChange(next: Sheet): void;
  /** One HP change made, for the caller to say and to offer the concentration save. */
  onHp(result: HpResult, change: SheetHpChange, amount: number): void;
  /** Rolls a death save. */
  onDeathSave?: (() => void) | null;
  /** Marked dead by the player (ADR 0091): the mark beside the saves says so, not the saves. */
  marked?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const hp = sheetHp(sheet, maxHp);
  const conditions = sheetConditions(sheet);
  const saves = sheetDeathSaves(sheet, maxHp);
  const held = heldAt !== null;
  const asInstances: ConditionInstance[] = conditions.map((c) => ({ ...c, appliedRound: 0 }));
  const setDeathSaves = (patch: { successes: number } | { failures: number }) => {
    const now = latest();
    const was = sheetDeathSaves(now, maxHp);
    if (was) onChange(setSheetDeathSaves(now, { ...was, ...patch }));
  };

  return (
    <div className="sheet-live" data-testid="sheet-status">
      <div className="status-line">
        {held ? (
          <>
            <span className="small" data-testid="sheet-hp">
              {hpText(hp)}
            </span>
            {conditions.map((c) => (
              <span key={c.id} className="badge warn">
                {c.name}
                {c.level ? ` ${c.level}` : ''}
              </span>
            ))}
            <span
              className="muted small"
              title="While you’re at the table, HP and conditions are kept there; change them from the campaign"
            >
              At the table in {heldAt}
            </span>
          </>
        ) : (
          <>
            <HpChip
              name={name}
              hp={hp}
              open={open}
              title="Damage, heal, temporary HP or set HP"
              onToggle={() => setOpen((v) => !v)}
            />
            <HeldConditions
              name={name}
              conditions={asInstances}
              onChange={(next) =>
                onChange(
                  setSheetConditions(
                    latest(),
                    next.map((c) => ({
                      id: c.id,
                      name: c.name,
                      ...(c.level ? { level: c.level } : {}),
                    })),
                  ),
                )
              }
            />
          </>
        )}
      </div>
      {open && !held && (
        <HpEditor
          name={name}
          hp={hp}
          onChange={(change, amount) =>
            onHp(changeSheetHp(latest(), maxHp, change, amount, edition), change, amount)
          }
          onClose={() => setOpen(false)}
        />
      )}
      {saves && (
        <div className="tb-conc tb-death" role="group" aria-label="Death saves">
          <span className="tb-conc-name">Death saves</span>
          <DeathPips
            label="Success"
            count={saves.successes}
            onSet={held ? null : (n) => setDeathSaves({ successes: n })}
          />
          <DeathPips
            label="Failure"
            count={saves.failures}
            onSet={held ? null : (n) => setDeathSaves({ failures: n })}
          />
          {marked ? null : saves.failures >= 3 ? (
            <span className="badge warn" role="status">
              Dead
            </span>
          ) : saves.successes >= 3 ? (
            <span className="badge" role="status">
              Stable
            </span>
          ) : (
            onDeathSave &&
            !held && (
              <button type="button" className="btn small" onClick={onDeathSave}>
                <Icon name="dice" />
                Roll death save
              </button>
            )
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Three successes or three failures: pressing one sets the count to it, or back below it. Read
 * only without `onSet`, as at a table (the GM's tracker keeps them there).
 */
export function DeathPips({
  label,
  count,
  onSet,
}: {
  label: 'Success' | 'Failure';
  count: number;
  onSet: ((n: number) => void) | null;
}) {
  return (
    <span className="sh-kv">
      <span className="k">{label === 'Success' ? 'Successes' : 'Failures'}</span>
      <span
        className={`sh-pips death ${label === 'Success' ? 'ok' : 'bad'}${onSet ? '' : ' static'}`}
        role="group"
        aria-label={`${label === 'Success' ? 'Successes' : 'Failures'}: ${count} of 3`}
      >
        {[1, 2, 3].map((n) => {
          const on = n <= count;
          return onSet ? (
            <button
              key={n}
              type="button"
              className={`sh-pip${on ? ' on' : ''}`}
              aria-pressed={on}
              aria-label={`${label} ${n}`}
              onClick={() => onSet(on && n === count ? n - 1 : n)}
            />
          ) : (
            <span key={n} className={`sh-pip${on ? ' on' : ''}`} aria-hidden="true" />
          );
        })}
      </span>
    </span>
  );
}

/**
 * Recent rolls (ADR 0090): this character's last rolls, newest first, as the roll log has them.
 * In memory, like the roll log: gone when Trifold restarts.
 */
export function RecentRolls({ actor, actorId }: { actor: string; actorId?: string | undefined }) {
  const entries = useRollLogStore((s) => s.entries);
  const mine = entries.filter(rolledBy(actor, actorId)).slice(0, 10);
  if (!mine.length) return <p className="muted small tb-recent">No rolls yet.</p>;
  return (
    <ol className="tb-recent" aria-label="Recent rolls" data-testid="recent-rolls">
      {mine.map((e) => {
        const cut = e.label.indexOf(': ');
        const name = cut > 0 ? e.label.slice(0, cut) : e.label;
        const expr = cut > 0 ? e.label.slice(cut + 2) : e.expression;
        return (
          <li key={e.id} className={e.outcome ?? undefined}>
            <span className="lr-total">{e.total}</span>
            <span className="lr-label">{name}</span>
            <span className="lr-detail">{[expr, e.faces].filter(Boolean).join(' · ')}</span>
            <time className="muted small" dateTime={new Date(e.at).toISOString()}>
              {formatTime(e.at)}
            </time>
          </li>
        );
      })}
    </ol>
  );
}
