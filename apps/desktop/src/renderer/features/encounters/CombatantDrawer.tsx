import type { Combatant } from '@trifold/schema';
import { useCombatStore } from '../../stores/combatStore';
import { editFighter } from './creatureEdits';
import { signed } from '../compendium/formatting';
import { Icon } from '../shell/icons';
import { useMapLink } from './useMapLink';
import { ConcentrationLane, ConditionsLane, HpLane, ResourcesLane, SlotsLane } from './drawerLanes';

/**
 * The selected combatant's controls, opened under its row in the initiative list: HP first,
 * then conditions, concentration and resources, with the row-level toggles in one toolbar.
 */
export function CombatantDrawer({
  c,
  onAssign,
}: {
  c: Combatant;
  onAssign(amount: number, type: string): void;
}) {
  const store = useCombatStore();
  const { map, onMap, tokenChoices, placeOnMap, chooseToken, cancelChoice } = useMapLink(c);

  return (
    <div className="combatant-drawer" data-testid="combatant-drawer">
      <div className="drawer-body" role="region" aria-label={`${c.name} controls`}>
        <div className="row drawer-head">
          <span className="muted">
            {c.ac !== undefined ? `AC ${c.ac} · ` : ''}init {signed(c.initiativeBonus)}
          </span>
          <span className="spacer" />
          <span className="icon-toolbar state-toolbar" role="group" aria-label="Combatant actions">
            {c.ref.kind !== 'pc' && (
              <button
                type="button"
                className={`chrome-btn${c.revealed ? '' : ' on'}`}
                aria-label={c.revealed ? 'Mask name' : 'Reveal name'}
                aria-pressed={!c.revealed}
                title={
                  c.revealed
                    ? `Players see "${c.name}". Mask it as "${c.maskedName}"`
                    : `Players see "${c.maskedName}". Reveal "${c.name}"`
                }
                onClick={() => store.reveal(c.id, !c.revealed)}
              >
                <Icon name={c.revealed ? 'maskOff' : 'mask'} />
              </button>
            )}
            <button
              type="button"
              className={`chrome-btn${c.hidden ? ' on' : ''}`}
              aria-label={c.hidden ? 'Show to players' : 'Hide from players'}
              aria-pressed={c.hidden}
              title={
                c.hidden
                  ? 'Show to the players (initiative strip and map)'
                  : 'Hide from the players (initiative strip and map)'
              }
              onClick={() => store.toggleHidden(c.id)}
            >
              <Icon name={c.hidden ? 'eyeOff' : 'eye'} />
            </button>
            {!c.isLair && (
              <button
                type="button"
                className={`chrome-btn${c.dead ? ' on' : ''}`}
                aria-label={c.dead ? 'Revive' : 'Mark dead'}
                aria-pressed={c.dead}
                title={c.dead ? 'Revive' : 'Mark dead'}
                onClick={() => store.markDead(c.id, !c.dead)}
              >
                <Icon name={c.dead ? 'skull' : 'skullOff'} />
              </button>
            )}
            {(c.ref.kind === 'record' || c.ref.kind === 'custom') && !c.isLair && (
              <button
                type="button"
                className="chrome-btn"
                aria-label="Track as NPC"
                title="Make this a named NPC whose HP carries to the next fight"
                onClick={() => void store.trackAsNpc(c.id)}
              >
                <Icon name="person" />
              </button>
            )}
            {c.ref.kind === 'record' && c.templateId && !c.isLair && (
              <button
                type="button"
                className="chrome-btn"
                aria-label={`Edit ${c.name}`}
                title="Edit this creature: change anything, then Save asks where it lives and where to use it"
                onClick={() => void editFighter(c.id)}
              >
                <Icon name="pencil" />
              </button>
            )}
            {map && !c.isLair && (
              <button
                type="button"
                className={`chrome-btn${onMap ? ' on' : ''}`}
                aria-label={onMap ? 'Unlink from map' : 'Link to map'}
                aria-pressed={onMap}
                title={
                  onMap
                    ? 'Linked to a token on the map in play. Unlink it'
                    : 'Link to a token on the map in play, or drop one there'
                }
                onClick={onMap ? () => store.linkToken(c.id, null) : placeOnMap}
              >
                <Icon name={onMap ? 'link' : 'linkOff'} />
              </button>
            )}
            <button
              type="button"
              className="chrome-btn"
              aria-label={`Remove ${c.name}`}
              title="Remove from the fight"
              onClick={() => store.remove(c.id)}
            >
              <Icon name="close" />
            </button>
          </span>
        </div>
        {tokenChoices && (
          <div className="row" role="group" aria-label="Which token">
            <span className="muted">Which token is {c.name}?</span>
            {tokenChoices.map((t) => (
              <button
                key={t.id}
                type="button"
                className="btn small"
                onClick={() => chooseToken(t.id)}
              >
                {t.label}
              </button>
            ))}
            <button type="button" className="btn small" onClick={cancelChoice}>
              Cancel
            </button>
          </div>
        )}

        <div className="lanes">
          {!c.isLair && <HpLane c={c} onAssign={onAssign} />}
          <ConditionsLane c={c} />
          <ConcentrationLane c={c} />
          <SlotsLane c={c} />
          <ResourcesLane c={c} />
        </div>
      </div>
    </div>
  );
}
