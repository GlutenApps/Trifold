import { rolledBy, useRollLogStore } from '../../stores/rollLogStore';
import { Icon } from '../shell/icons';
import type { SheetEvent } from './Resources';

/**
 * The last thing rolled or done, in one line that never changes shape: the total in a fixed cell,
 * the roll's name, then the dice. A rest, a hit die or a cast says itself here too, with Undo.
 */
export function Readout({
  actor,
  actorId,
  event,
  onUndo,
}: {
  actor: string;
  actorId?: string | undefined;
  event: (SheetEvent & { at: number }) | null;
  onUndo: (() => void) | null;
}) {
  const last = useRollLogStore((s) => s.entries.find(rolledBy(actor, actorId)) ?? null);
  const showEvent = !!event && (!last || event.at >= last.at);
  if (showEvent) {
    const full = `${event.label}: ${event.detail}`;
    return (
      <div className="tb-roll" role="status" title={full} data-testid="sheet-last-roll">
        <span className="lr-total">{event.total ?? <Icon name="dice" size={14} />}</span>
        <span className="lr-label">{event.label}</span>
        <span className="lr-detail">{event.detail}</span>
        {event.undo && onUndo && (
          <button type="button" className="btn small lr-undo" onClick={onUndo}>
            Undo
          </button>
        )}
      </div>
    );
  }
  if (!last) {
    return (
      <div className="tb-roll empty" role="status" data-testid="sheet-last-roll">
        <span className="lr-total">
          <Icon name="dice" size={14} />
        </span>
        <span className="lr-label">No rolls yet</span>
      </div>
    );
  }
  // "Stealth check: 1d20+3 (advantage)" reads as the name, then the dice.
  const cut = last.label.indexOf(': ');
  const name = cut > 0 ? last.label.slice(0, cut) : last.label;
  const expr = cut > 0 ? last.label.slice(cut + 2) : last.expression;
  const detail = [expr, last.faces].filter(Boolean).join(' · ');
  const nat = last.outcome === 'crit' ? ' crit' : last.outcome === 'fumble' ? ' fumble' : '';
  return (
    <div
      key={last.id}
      className={`tb-roll fresh${nat}`}
      role="status"
      title={`${name} ${last.total}: ${detail}`}
      data-testid="sheet-last-roll"
    >
      <span className="lr-total">{last.total}</span>
      <span className="lr-label">{name}</span>
      <span className="lr-detail">
        {detail}
        {last.outcome === 'crit'
          ? ' · natural 20'
          : last.outcome === 'fumble'
            ? ' · natural 1'
            : ''}
      </span>
    </div>
  );
}
