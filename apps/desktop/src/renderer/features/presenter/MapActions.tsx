import type { Point } from '@trifold/rules';
import type { Combatant, Encounter, Scene, Token } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { useIconStore } from '../../stores/iconStore';
import { useShellStore } from '../../stores/shellStore';
import { Icon } from '../shell/icons';
import { MapPop } from './MapPop';
import type { ScenePatch } from './sceneUpdate';
import { placeEncounterOnMap, startCombatFromMap, type MapFightDeps } from './mapFight';
import { useParty } from '../campaign/party';

const NO_ENCOUNTERS: Encounter[] = [];

/**
 * The action bar under the map: a failure's banner, Start combat (ADR 0012), Place encounter…
 * (ADR 0005), Remove party, Reveal creatures and Unlink. The fight itself is in mapFight.
 */
export function MapActions({
  scene,
  patch,
  fighterByToken,
  selectedToken,
  onDeselect,
  encounterPopOpen,
  onToggleEncounterPop,
  onCloseEncounterPop,
  viewCentre,
  error,
  onDismissError,
  onFailed,
}: {
  scene: Scene;
  patch(p: ScenePatch): void;
  fighterByToken: ReadonlyMap<string, Combatant>;
  selectedToken: Token | null;
  onDeselect(): void;
  encounterPopOpen: boolean;
  onToggleEncounterPop(): void;
  onCloseEncounterPop(): void;
  /** The grid cell in the middle of the DM's view, where a placed encounter goes. */
  viewCentre(): Point;
  /** A failure to show above the buttons until dismissed. */
  error: string | null;
  onDismissError(): void;
  onFailed(err: unknown): void;
}) {
  const pcs = useParty();
  const encounters = useCampaignStore((s) => s.current?.encounters ?? NO_ENCOUNTERS);
  const saveEncounter = useCampaignStore((s) => s.saveEncounter);
  const combatEncounterId = useCombatStore((s) => s.encounterId);
  const begin = useCombatStore((s) => s.begin);
  const resume = useCombatStore((s) => s.resume);
  const toggleHidden = useCombatStore((s) => s.toggleHidden);
  const openMajor = useShellStore((s) => s.openMajor);
  const glyphFor = useIconStore((s) => s.glyphForCreature);

  const linkedEncounter = encounters.find((e) => e.id === scene.encounterId) ?? null;
  const fightDeps: MapFightDeps = {
    pcs,
    saveEncounter,
    begin,
    resume,
    openEncounters: () => openMajor('encounters', { avoid: 'map' }),
    patch,
  };
  const startCombat = () =>
    startCombatFromMap(scene, linkedEncounter, combatEncounterId, fightDeps);
  /** Places a built encounter near the middle of the DM's view (see placeEncounterOnMap). */
  const placeEncounter = async (encounter: Encounter) => {
    onCloseEncounterPop();
    await placeEncounterOnMap(scene, encounter, viewCentre(), glyphFor, fightDeps);
  };

  const hiddenCreatures = scene.tokens.filter((t) => t.kind === 'creature' && t.hidden);
  const placeable = encounters.filter((e) => !e.state && e.id !== combatEncounterId);

  return (
    <div className="map-actions">
      {error && (
        <div className="banner error" role="alert">
          <span>{error}</span>
          <button type="button" className="btn small" onClick={onDismissError}>
            Dismiss
          </button>
        </div>
      )}
      <button
        type="button"
        className="btn primary"
        onClick={() => void startCombat().catch(onFailed)}
        disabled={!linkedEncounter && scene.tokens.every((t) => t.kind !== 'creature')}
      >
        {linkedEncounter
          ? combatEncounterId === linkedEncounter.id
            ? 'Go to combat'
            : linkedEncounter.state
              ? 'Resume linked combat'
              : 'Start linked encounter'
          : 'Start combat from tokens'}
      </button>
      <MapPop
        open={encounterPopOpen}
        onClose={onCloseEncounterPop}
        label="Place an encounter"
        side="up"
        trigger={
          <button
            type="button"
            className="btn"
            aria-haspopup="dialog"
            aria-expanded={encounterPopOpen}
            disabled={!!combatEncounterId}
            title={
              combatEncounterId
                ? 'End the current fight first'
                : "Drop a built encounter's creatures here, hidden from the players"
            }
            onClick={onToggleEncounterPop}
          >
            Place encounter…
          </button>
        }
      >
        <h3>Built encounters</h3>
        <ul className="picker-list">
          {placeable.length === 0 && <li className="muted">No built encounters to place.</li>}
          {placeable.map((e) => (
            <li key={e.id}>
              <span>
                {e.name}{' '}
                <span className="muted small">
                  {e.combatants
                    .filter((t) => t.ref.kind !== 'pc')
                    .reduce((n, t) => n + t.quantity, 0)}{' '}
                  creatures
                </span>
              </span>
              <button
                type="button"
                className="chrome-btn xs"
                aria-label={`Place ${e.name}`}
                title="Place it on the map, hidden from the players"
                onClick={() => void placeEncounter(e).catch(onFailed)}
              >
                <Icon name="plus" />
              </button>
            </li>
          ))}
        </ul>
      </MapPop>
      <button
        type="button"
        className="btn"
        disabled={!scene.tokens.some((t) => t.kind === 'pc')}
        title="Take every player character token off this map"
        onClick={() => {
          patch({ tokens: scene.tokens.filter((t) => t.kind !== 'pc') });
          if (selectedToken?.kind === 'pc') onDeselect();
        }}
      >
        Remove party
      </button>
      {hiddenCreatures.length > 0 && (
        <button
          type="button"
          className="btn"
          title="Show every hidden creature token to the players"
          onClick={() => {
            patch({
              tokens: scene.tokens.map((t) =>
                t.kind === 'creature' && t.hidden && !fighterByToken.has(t.id)
                  ? { ...t, hidden: false }
                  : t,
              ),
            });
            // Tokens in the fight follow their combatants, so those unhide through the tracker.
            for (const t of hiddenCreatures) {
              const fighter = fighterByToken.get(t.id);
              if (fighter?.hidden) toggleHidden(fighter.id);
            }
          }}
        >
          Reveal creatures ({hiddenCreatures.length})
        </button>
      )}
      {linkedEncounter && (
        <button
          type="button"
          className="btn"
          onClick={() => patch({ encounterId: undefined })}
          title="Forget the linked encounter so a new one is built from the tokens"
        >
          Unlink {linkedEncounter.name}
        </button>
      )}
    </div>
  );
}
