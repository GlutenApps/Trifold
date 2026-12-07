import { useEffect, useState } from 'react';
import { combatantCandidates } from '@trifold/rules';
import {
  errorMessage,
  type Combatant,
  type NPC,
  type PCCard,
  type Scene,
  type Token,
} from '@trifold/schema';
import { useArtStore } from '../../stores/artStore';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { usePresenterStore } from '../../stores/presenterStore';
import type { IconName } from '../shell/icons';
import { DEFAULT_MASK } from './tokenBuild';
import type { ScenePatch } from './sceneUpdate';

/**
 * What can be done to a token on the console map, written once for its two homes: the
 * right-click menu (TokenMenu) and the inspector under the map (TokenInspector). The hook owns
 * which token is selected, the menu, the question when several fighters could be a token
 * (ADR 0012), and Set art… and Remove art… (ADR 0033).
 */

/** What the panel under the map is showing options for. */
export type Selection = { kind: 'token'; id: string } | null;

/** A token's on-or-off action, the same in the menu and the inspector. */
export interface TokenToggle {
  key: 'mask' | 'hidden' | 'dead';
  /** The menu item's text, and the inspector button's accessible name. */
  label: string;
  on: boolean;
  icon: IconName;
  /** The inspector button's tooltip. */
  title: string;
  run(): void;
}

export function useTokenActions({
  scene,
  patch,
  pcs,
  npcs,
  fighters,
  fighterByToken,
}: {
  scene: Scene;
  patch(p: ScenePatch): void;
  pcs: readonly PCCard[];
  npcs: readonly NPC[];
  fighters: readonly Combatant[];
  /** The combatant each token in the fight is, when this map is the one in play. */
  fighterByToken: ReadonlyMap<string, Combatant>;
}) {
  const linkToken = useCombatStore((s) => s.linkToken);
  const addFromToken = useCombatStore((s) => s.addFromToken);
  const toggleHidden = useCombatStore((s) => s.toggleHidden);
  const markDead = useCombatStore((s) => s.markDead);

  const [selection, setSelection] = useState<Selection>(null);
  const [menu, setMenu] = useState<{ tokenId: string; x: number; y: number } | null>(null);
  /** Combatants the DM must choose between when more than one could be the selected token. */
  const [fighterChoices, setFighterChoices] = useState<{
    tokenId: string;
    fighters: Combatant[];
  } | null>(null);
  /**
   * Set art… or Remove art… asking This token or Every <name> (ADR 0033), right where it was
   * clicked: inside the right-click menu, or above the inspector's button.
   */
  const [artAsk, setArtAsk] = useState<{
    mode: 'set' | 'remove';
    tokenId: string;
    where: 'menu' | 'inspector';
  } | null>(null);
  /** A picture that could not be set, shown above the map until dismissed. */
  const [artError, setArtError] = useState<string | null>(null);

  const selectedTokenId = selection?.kind === 'token' ? selection.id : null;
  const selectedToken = scene.tokens.find((t) => t.id === selectedTokenId) ?? null;
  const selectToken = (id: string) => setSelection({ kind: 'token', id });

  // The art question goes with whatever held it: the menu closing, another token, a click away.
  const artAskStale =
    !!artAsk && (artAsk.where === 'menu' ? !menu : selectedTokenId !== artAsk.tokenId);
  useEffect(() => {
    if (artAskStale) setArtAsk(null);
  }, [artAskStale]);
  useEffect(() => {
    if (artAsk?.where !== 'inspector') return;
    const away = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest('.art-anchor')) setArtAsk(null);
    };
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [artAsk?.where]);

  const patchToken = (id: string, p: Partial<Token>) =>
    patch((latest) => ({ tokens: latest.tokens.map((t) => (t.id === id ? { ...t, ...p } : t)) }));
  const removeToken = (id: string) => {
    patch((latest) => ({ tokens: latest.tokens.filter((t) => t.id !== id) }));
    if (selectedTokenId === id) setSelection(null);
    setMenu(null);
  };

  /** The inspector's Link button: the one match, a choice of several, or a newcomer. */
  const linkSelected = (token: Token) => {
    const candidates = combatantCandidates(token, fighters, scene.tokens);
    if (candidates.length === 1) linkToken(candidates[0]!.id, token.id);
    else if (candidates.length === 0) void addFromToken(token);
    else setFighterChoices({ tokenId: token.id, fighters: candidates });
  };

  /** Hidden and dead on a token in the fight belong to its combatant; the token follows. */
  const setTokenHidden = (t: Token, hidden: boolean) => {
    const fighter = fighterByToken.get(t.id);
    if (fighter) {
      if (fighter.hidden !== hidden) toggleHidden(fighter.id);
    } else patchToken(t.id, { hidden });
  };
  const setTokenDead = (t: Token, dead: boolean) => {
    const fighter = fighterByToken.get(t.id);
    if (fighter) markDead(fighter.id, dead);
    else patchToken(t.id, { dead });
  };

  /**
   * Mask name, Hide from players and Mark dead, with the words each home shows. A creature has a
   * name to mask; a marker is scenery, so it cannot die.
   */
  const toggles = (t: Token): TokenToggle[] => [
    ...(t.kind === 'creature'
      ? [
          {
            key: 'mask' as const,
            label: t.nameMasked ? 'Reveal name' : 'Mask name',
            on: t.nameMasked,
            icon: (t.nameMasked ? 'mask' : 'maskOff') as IconName,
            title: t.nameMasked
              ? `Players see "${t.maskedLabel ?? DEFAULT_MASK}". Reveal "${t.label}"`
              : `Players see "${t.label}". Mask it as "${t.maskedLabel ?? DEFAULT_MASK}"`,
            run: () => patchToken(t.id, { nameMasked: !t.nameMasked }),
          },
        ]
      : []),
    {
      key: 'hidden',
      label: t.hidden ? 'Show to players' : 'Hide from players',
      on: t.hidden,
      icon: t.hidden ? 'eyeOff' : 'eye',
      title: t.hidden
        ? 'Show to the players (map and initiative strip)'
        : 'Hide from the players (map and initiative strip)',
      run: () => setTokenHidden(t, !t.hidden),
    },
    ...(t.kind === 'marker'
      ? []
      : [
          {
            key: 'dead' as const,
            label: t.dead ? 'Revive' : 'Mark dead',
            on: t.dead,
            icon: (t.dead ? 'skull' : 'skullOff') as IconName,
            title: t.dead ? 'Revive' : 'Mark dead',
            run: () => setTokenDead(t, !t.dead),
          },
        ]),
  ];

  // ---------- art (ADR 0033) ----------
  /** What "every" means for a token: its creature, PC or NPC; markers have none. */
  const everyName = (t: Token) => (t.ref.kind === 'custom' ? null : t.ref.name);
  /** The picture every token of it shares: the creature's art, or the PC's or NPC's portrait. */
  const sharedArt = (t: Token): boolean => {
    const ref = t.ref;
    if (ref.kind === 'record') return !!useArtStore.getState().byKey[`monster:${ref.ref.key}`];
    if (ref.kind === 'pc') return !!pcs.find((p) => p.id === ref.pcId)?.portrait;
    if (ref.kind === 'npc') return !!npcs.find((n) => n.id === ref.npcId)?.portrait;
    return false;
  };
  /** Sets or clears a token's own art, on the token as it is after the picture dialog. */
  const replaceToken = (t: Token, art: string | null) =>
    patch((latest) => ({
      tokens: latest.tokens.map((x) => {
        if (x.id !== t.id) return x;
        const { art: _own, ...rest } = x;
        return art === null ? rest : { ...rest, art };
      }),
    }));
  const failed = (err: unknown) => setArtError(errorMessage(err));

  /**
   * Set art…: where it goes first (This token or Every <name>, asked where it was clicked), then
   * the picture. A marker has only itself, so it goes straight to the picture.
   */
  const startSetArt = (t: Token, where: 'menu' | 'inspector') => {
    selectToken(t.id);
    if (everyName(t)) {
      setArtAsk({ mode: 'set', tokenId: t.id, where });
      if (where === 'inspector') setMenu(null);
    } else void applySetArt(t, 'one');
  };
  const applySetArt = async (t: Token, scope: 'one' | 'every') => {
    setArtAsk(null);
    setMenu(null);
    try {
      const file = await window.trifold.art.chooseImage();
      if (!file) return;
      if (scope === 'one') {
        const path = await window.trifold.art.setToken(file);
        if (path) replaceToken(t, path);
        return;
      }
      const campaign = useCampaignStore.getState().current;
      let done = false;
      if (t.ref.kind === 'record') {
        done = await useArtStore.getState().setCreature('monster', t.ref.ref.key, file);
      } else if ((t.ref.kind === 'pc' || t.ref.kind === 'npc') && campaign) {
        const id = t.ref.kind === 'pc' ? t.ref.pcId : t.ref.npcId;
        done = !!(await window.trifold.art.setCharacter(
          campaign.campaign.id,
          t.ref.kind,
          id,
          file,
        ));
        if (done) await useCampaignStore.getState().refreshCharacters();
      }
      // This token shows the shared picture now, so its own art goes.
      if (done && t.art !== undefined) replaceToken(t, null);
      usePresenterStore.getState().setLiveOptions({});
    } catch (err) {
      failed(err);
    }
  };

  /**
   * Remove art…: asks This token or Every <name> when there is a shared picture to remove too;
   * otherwise only this token's own art goes.
   */
  const startRemoveArt = (t: Token, where: 'menu' | 'inspector') => {
    selectToken(t.id);
    if (everyName(t) && sharedArt(t)) {
      setArtAsk({ mode: 'remove', tokenId: t.id, where });
      if (where === 'inspector') setMenu(null);
    } else void applyRemoveArt(t, 'one');
  };
  const applyRemoveArt = async (t: Token, scope: 'one' | 'every') => {
    setArtAsk(null);
    setMenu(null);
    try {
      if (scope === 'one') {
        // With a shared picture still there, this token keeps none rather than showing it.
        replaceToken(t, sharedArt(t) ? '' : null);
        return;
      }
      const campaign = useCampaignStore.getState().current;
      if (t.ref.kind === 'record') {
        await useArtStore.getState().removeCreature('monster', t.ref.ref.key);
      } else if ((t.ref.kind === 'pc' || t.ref.kind === 'npc') && campaign) {
        const id = t.ref.kind === 'pc' ? t.ref.pcId : t.ref.npcId;
        await window.trifold.art.removeCharacter(campaign.campaign.id, t.ref.kind, id);
        await useCampaignStore.getState().refreshCharacters();
      }
      if (t.art !== undefined) replaceToken(t, null);
      usePresenterStore.getState().setLiveOptions({});
    } catch (err) {
      failed(err);
    }
  };

  /** The question's choices, as menu items; Set art… opens the picture dialog after the choice. */
  const artChoices = (t: Token, mode: 'set' | 'remove') => {
    const apply = (scope: 'one' | 'every') =>
      void (mode === 'set' ? applySetArt(t, scope) : applyRemoveArt(t, scope));
    const dots = mode === 'set' ? '…' : '';
    return (
      <>
        <span className="art-menu-head muted small">
          {mode === 'set' ? 'Set art for' : 'Remove art from'}
        </span>
        <button type="button" role="menuitem" onClick={() => apply('one')}>
          This token{dots}
        </button>
        <button
          type="button"
          role="menuitem"
          title={
            t.ref.kind === 'record'
              ? 'Every token of it in every campaign, and its compendium page'
              : 'Their portrait: their card and every token of them'
          }
          onClick={() => apply('every')}
        >
          Every {everyName(t)}
          {dots}
        </button>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setArtAsk(null);
            setMenu(null);
          }}
        >
          Cancel
        </button>
      </>
    );
  };

  return {
    selection,
    setSelection,
    selectedTokenId,
    selectedToken,
    selectToken,
    menu,
    setMenu,
    fighterChoices,
    setFighterChoices,
    artAsk,
    setArtAsk,
    artError,
    setArtError,
    failed,
    patchToken,
    removeToken,
    linkSelected,
    toggles,
    startSetArt,
    startRemoveArt,
    artChoices,
  };
}

export type TokenActions = ReturnType<typeof useTokenActions>;
