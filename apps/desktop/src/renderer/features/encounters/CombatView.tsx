import { useCombatStore } from '../../stores/combatStore';
import { AddToFight } from './AddToFight';
import { CombatantDrawer } from './CombatantDrawer';
import { CombatantRow } from './CombatantRow';
import { CombatBanners } from './CombatBanners';
import { CombatBar } from './CombatBar';
import { CombatInspector } from './CombatInspector';
import { CombatLog } from './CombatLog';
import { DamagePopup } from './DamagePopup';
import { useCombatActions } from './useCombatActions';
import { useMapInPlay } from './useMapLink';

/**
 * The combat tracker (DESIGN.md §6.4), which the Encounters tab shows while a fight runs
 * (ADR 0005): the top bar, the banners, the initiative list with the selected combatant's drawer,
 * the side pane with notes and stat block, the log, and the damage pop-up. Its state and actions
 * are in `useCombatActions`. Rows link to tokens on the map in play by identity, and a
 * combatant's hidden and dead flags write through to its token (ADR 0012).
 */
export function CombatView() {
  const state = useCombatStore((s) => s.state);
  const selectedId = useCombatStore((s) => s.selectedId);
  const map = useMapInPlay();
  const mapTokenIds = new Set(map?.tokens.map((t) => t.id) ?? []);
  const actions = useCombatActions();

  if (!state) return null;
  const selected = state.combatants.find((c) => c.id === selectedId) ?? null;
  const { request, queued } = actions;

  return (
    <section className="combat">
      <CombatBar
        state={state}
        adding={actions.adding}
        onToggleAdding={actions.toggleAdding}
        onEnd={actions.endCombat}
      />

      {actions.adding && <AddToFight onClose={actions.closeAdding} />}
      <CombatBanners state={state} />

      <div className="combat-split">
        <div className="initiative-list" role="group" aria-label="Initiative order">
          {state.combatants.map((c, i) => {
            const isSelected = c.id === selectedId;
            const open = isSelected && actions.drawerOpen;
            return (
              <div key={c.id} className="combatant-item">
                <CombatantRow
                  c={c}
                  active={i === state.turnIndex}
                  selected={isSelected}
                  open={open}
                  onMap={!!c.tokenId && mapTokenIds.has(c.tokenId)}
                  onToggle={() => actions.toggleRow(c.id)}
                />
                {open && (
                  <CombatantDrawer
                    c={c}
                    onAssign={(amount, type) => actions.assign(c.id, amount, type)}
                  />
                )}
              </div>
            );
          })}
        </div>
        <CombatInspector
          selected={selected}
          notesOpen={actions.notesOpen}
          onToggleNotes={actions.toggleNotes}
        />
      </div>
      <CombatLog state={state} show={actions.showLog} onToggle={actions.toggleLog} />

      {request && (
        <div className="damage-anchor">
          <DamagePopup key={request.key} request={request} queued={queued} />
        </div>
      )}
    </section>
  );
}
