import type { CombatState } from '@trifold/schema';
import { comboOf } from '../../hotkeys';
import { useCombatStore } from '../../stores/combatStore';
import { Icon } from '../shell/icons';
import { hk } from '../../platform';

/**
 * The tracker's top bar: back to the list, the round and whose turn it is, setting initiative or
 * moving the turn, Add to fight and End combat.
 */
export function CombatBar({
  state,
  adding,
  onToggleAdding,
  onEnd,
}: {
  state: CombatState;
  adding: boolean;
  onToggleAdding(): void;
  onEnd(): Promise<void>;
}) {
  const store = useCombatStore();
  const unrolled = state.combatants.filter((c) => c.initiative === null);
  const active = state.combatants[state.turnIndex];
  return (
    <div className="row combat-bar">
      <span className="icon-toolbar" role="group" aria-label="Navigation">
        <button
          type="button"
          className="chrome-btn"
          aria-label="Back to encounters"
          title="Back to list (the fight stays in progress)"
          onClick={() => void store.pause()}
        >
          <Icon name="left" />
        </button>
      </span>
      <h2>
        {state.turnIndex < 0 ? 'Set initiative' : `Round ${state.round}`}
        {active && state.turnIndex >= 0 ? <span className="muted"> · {active.name}</span> : null}
      </h2>
      {state.turnIndex < 0 ? (
        <>
          <button
            type="button"
            className="btn"
            disabled={unrolled.length === 0}
            onClick={() => store.rollMissingInitiatives()}
          >
            Roll remaining ({unrolled.length})
          </button>
          <button type="button" className="btn" onClick={() => store.sortByInitiative()}>
            Sort
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={unrolled.length > 0}
            onClick={() => {
              store.sortByInitiative();
              store.next();
            }}
          >
            Begin
          </button>
        </>
      ) : (
        <>
          <span className="icon-toolbar" role="group" aria-label="Turn">
            <button
              type="button"
              className="chrome-btn"
              aria-label="Previous"
              title={`Previous turn (${hk(comboOf('combat.previous'))})`}
              onClick={() => store.previous()}
            >
              <Icon name="prev" />
            </button>
          </span>
          <button type="button" className="btn primary" onClick={() => store.next()}>
            Next turn ({hk(comboOf('combat.next'))})
          </button>
        </>
      )}
      <span className="icon-toolbar" role="group" aria-label="Fight">
        <button
          type="button"
          className={`chrome-btn${adding ? ' on' : ''}`}
          aria-label="Add to fight"
          aria-pressed={adding}
          title={`Add PCs, NPCs or creatures to the fight (${hk(comboOf('combat.add'))})`}
          onClick={onToggleAdding}
        >
          <Icon name="plus" />
        </button>
      </span>
      <button
        type="button"
        className="btn danger"
        title="End the fight: HP carries to PC cards and tracked NPCs"
        onClick={() => void onEnd()}
      >
        End combat
      </button>
    </div>
  );
}
