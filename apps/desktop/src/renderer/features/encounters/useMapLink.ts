import { useState } from 'react';
import type { Combatant, Scene, Token } from '@trifold/schema';
import {
  creatureTypeText,
  DEFAULT_GRID,
  footprintForSize,
  mapSize,
  pixelToGrid,
  sceneInPlay,
  tokenCandidates,
} from '@trifold/rules';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { useIconStore } from '../../stores/iconStore';
import { usePresenterStore } from '../../stores/presenterStore';
import { useSceneStore } from '../../stores/sceneStore';
import { newToken } from '../presenter/tokenBuild';

const NO_SCENES: Scene[] = [];

/** The map the running fight is compared against, if any (ADR 0012). */
export function useMapInPlay(): Scene | null {
  const scenes = useCampaignStore((s) => s.current?.scenes ?? NO_SCENES);
  const encounterId = useCombatStore((s) => s.encounterId);
  const encounter = useCampaignStore(
    (s) => s.current?.encounters.find((e) => e.id === encounterId) ?? null,
  );
  const liveSceneId = usePresenterStore((s) => s.state.scene?.id ?? null);
  return sceneInPlay(scenes, liveSceneId, encounter);
}

/**
 * A combatant's tie to a token on the map in play (ADR 0012), for its drawer: whether it has one,
 * and Link to map, which may ask which of several free tokens it is.
 */
export function useMapLink(c: Combatant) {
  const store = useCombatStore();
  const map = useMapInPlay();
  const glyphFor = useIconStore((s) => s.glyphForCreature);
  /** Free tokens the DM must choose between when more than one could be this combatant. */
  const [tokenChoices, setTokenChoices] = useState<Token[] | null>(null);
  const onMap = !!map && !!c.tokenId && map.tokens.some((t) => t.id === c.tokenId);

  /** Ties the combatant to the one matching free token, asks when there are several, else
   * drops a new token for it in the middle of the map. */
  const placeOnMap = () => {
    if (!map || !store.state) return;
    const candidates = tokenCandidates(c, store.state.combatants, map.tokens);
    if (candidates.length === 1) {
      store.linkToken(c.id, candidates[0]!.id);
      return;
    }
    if (candidates.length > 1) {
      setTokenChoices(candidates);
      return;
    }
    const record = c.recordId ? store.records[c.recordId] : undefined;
    const size = mapSize(map);
    const cell = pixelToGrid(size.width / 2, size.height / 2, map.grid ?? DEFAULT_GRID);
    const type =
      record?.kind === 'monster' ? creatureTypeText(record.data.type, record.data.subtype) : '';
    const glyph =
      c.ref.kind === 'pc'
        ? null
        : glyphFor({ name: c.name, ...(type ? { type } : {}) }, 'creature');
    const token = newToken({
      kind: c.ref.kind === 'pc' ? 'pc' : 'creature',
      ref: c.ref,
      label: c.name,
      maskedLabel: c.maskedName,
      at: { x: Math.round(cell.x), y: Math.round(cell.y) },
      footprint: footprintForSize(record?.kind === 'monster' ? record.data.size : undefined),
      role: c.role,
      hidden: c.hidden,
      nameMasked: c.ref.kind !== 'pc' && !c.revealed,
      dead: c.dead,
      glyph,
    });
    useSceneStore.getState().patchScene(map.id, (s) => ({ ...s, tokens: [...s.tokens, token] }));
    store.linkToken(c.id, token.id);
  };

  /** Links the combatant to the token the DM picked from the choices, and closes them. */
  const chooseToken = (tokenId: string) => {
    store.linkToken(c.id, tokenId);
    setTokenChoices(null);
  };

  return {
    map,
    onMap,
    tokenChoices,
    placeOnMap,
    chooseToken,
    cancelChoice: () => setTokenChoices(null),
  };
}
