import type { CombatState } from '@trifold/schema';
import { useCombatStore } from '../../stores/combatStore';

/**
 * The banners above the initiative list: an error, records not found, the concentration save
 * after damage, and end-of-turn saves against conditions.
 */
export function CombatBanners({ state }: { state: CombatState }) {
  const missing = useCombatStore((s) => s.missing);
  const savePrompts = useCombatStore((s) => s.savePrompts);
  const concentration = useCombatStore((s) => s.concentrationPrompts);
  const error = useCombatStore((s) => s.error);
  const store = useCombatStore();
  return (
    <>
      {error && (
        <div className="banner error" role="alert">
          <span>{error}</span>
          <button type="button" className="btn small" onClick={() => store.clearError()}>
            Dismiss
          </button>
        </div>
      )}
      {missing.length > 0 && (
        <div className="banner warn">
          Records not found (cached values used): {missing.join(', ')}
        </div>
      )}
      {concentration.map((p) => (
        <div key={p.combatantId} className="banner warn" role="alert">
          <span>
            {p.name} must make a DC {p.dc} Constitution save to keep concentrating.
          </span>
          <span className="row">
            <button
              type="button"
              className="btn"
              aria-label={`${p.name} failed, drop it`}
              onClick={() => {
                store.setConcentration(p.combatantId, null);
                store.dismissConcentration(p.combatantId);
              }}
            >
              Failed, drop it
            </button>
            <button
              type="button"
              className="btn"
              aria-label={`${p.name} kept it`}
              onClick={() => store.dismissConcentration(p.combatantId)}
            >
              Kept it
            </button>
          </span>
        </div>
      ))}
      {savePrompts.map((p, i) => (
        <div key={`${p.combatantId}-${p.conditionId}`} className="banner warn" role="alert">
          <span>
            End of turn: {state.combatants.find((c) => c.id === p.combatantId)?.name} saves against{' '}
            {p.conditionName} (DC {p.dc} {p.ability.toUpperCase()}).
          </span>
          <span className="row">
            <button
              type="button"
              className="btn"
              onClick={() => {
                store.removeCondition(p.combatantId, p.conditionId);
                store.dismissSavePrompt(i);
              }}
            >
              Saved, remove it
            </button>
            <button type="button" className="btn" onClick={() => store.dismissSavePrompt(i)}>
              Failed
            </button>
          </span>
        </div>
      ))}
    </>
  );
}
