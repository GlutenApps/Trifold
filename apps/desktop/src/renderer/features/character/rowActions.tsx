import { MAX_ATTUNED } from '@trifold/rules';
import { Icon } from '../shell/icons';

/**
 * Row actions the sheet and its editing state both show (ADR 0082, ADR 0084): Prepare on a spell,
 * Equip and Attune on an item, and the count of attuned items. Each says what it does in its
 * name and what pressing it will do in its tooltip; what a press changes is the caller's.
 */

/** Prepare or unprepare a spell; pressed while it is prepared. */
export function PrepareButton({
  name,
  prepared,
  onToggle,
}: {
  name: string;
  prepared: boolean;
  onToggle(): void;
}) {
  return (
    <button
      type="button"
      className="chrome-btn xs"
      aria-pressed={prepared}
      aria-label={`Prepare ${name}`}
      title={prepared ? 'Prepared: press to unprepare' : 'Prepare'}
      onClick={onToggle}
    >
      <Icon name="checklist" />
    </button>
  );
}

/** Equip an item or take it off; pressed while it is equipped. */
export function EquipButton({
  name,
  equipped,
  onToggle,
}: {
  name: string;
  equipped: boolean;
  onToggle(): void;
}) {
  return (
    <button
      type="button"
      className="chrome-btn xs"
      aria-pressed={equipped}
      aria-label={`Equip ${name}`}
      title={equipped ? 'Equipped: press to take it off' : 'Equip'}
      onClick={onToggle}
    >
      <Icon name="hand" />
    </button>
  );
}

/** Attune to an item or end it; off for an item that does not need attunement. */
export function AttuneButton({
  name,
  attuned,
  canAttune,
  onToggle,
}: {
  name: string;
  attuned: boolean;
  canAttune: boolean;
  onToggle(): void;
}) {
  return (
    <button
      type="button"
      className="chrome-btn xs"
      aria-pressed={attuned}
      disabled={!canAttune}
      aria-label={`Attune to ${name}`}
      title={
        !canAttune ? 'It does not need attunement' : attuned ? 'Attuned: press to end it' : 'Attune'
      }
      onClick={onToggle}
    >
      <Icon name="gem" />
    </button>
  );
}

/**
 * How many items the character is attuned to, of the most there can be; marked when over.
 * `explain` adds the rule as a tooltip when over.
 */
export function AttunedCount({ attuned, explain }: { attuned: number; explain?: boolean }) {
  const over = attuned > MAX_ATTUNED;
  return (
    <span
      className={`sh-kv${over ? ' over' : ''}`}
      title={explain && over ? 'A character attunes to at most three items' : undefined}
    >
      <span className="k">Attuned</span>
      <span className="num">
        {attuned}
        {` of ${MAX_ATTUNED}`}
      </span>
    </span>
  );
}
