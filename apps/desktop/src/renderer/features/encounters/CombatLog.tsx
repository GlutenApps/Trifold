import type { CombatState } from '@trifold/schema';
import { Icon } from '../shell/icons';

/** The fight's log, newest first, which the DM can hide. */
export function CombatLog({
  state,
  show,
  onToggle,
}: {
  state: CombatState;
  show: boolean;
  onToggle(): void;
}) {
  return (
    <div className="combat-log">
      <div className="row">
        <h2>Log</h2>
        <span className="spacer" />
        <button
          type="button"
          className="chrome-btn"
          aria-label={show ? 'Hide log' : 'Show log'}
          aria-expanded={show}
          title={show ? 'Hide the log' : 'Show the log'}
          onClick={onToggle}
        >
          <Icon name={show ? 'eyeOff' : 'eye'} />
        </button>
      </div>
      {show && (
        <ol aria-label="Combat log">
          {[...state.log].reverse().map((e) => (
            <li key={e.id} className={`log-${e.kind}`}>
              <span className="muted">R{e.round}</span> {e.text}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
