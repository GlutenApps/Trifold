import { combatantCandidates } from '@trifold/rules';
import type { Combatant, Token } from '@trifold/schema';
import { useCombatStore } from '../../stores/combatStore';
import { tokenArtUrl } from './tokenArt';
import type { TokenActions } from './useTokenActions';

/**
 * A token's right-click menu on the console map: linking it to the fight (ADR 0012), its
 * toggles, art (ADR 0033) and Remove. Set art… or Remove art… turns the menu into its question,
 * in the same place.
 */
export function TokenMenu({
  actions: a,
  tokens,
  slug,
  inPlay,
  fighters,
  fighterByToken,
}: {
  actions: TokenActions;
  tokens: readonly Token[];
  slug: string;
  inPlay: boolean;
  fighters: readonly Combatant[];
  fighterByToken: ReadonlyMap<string, Combatant>;
}) {
  const linkToken = useCombatStore((s) => s.linkToken);
  const addFromToken = useCombatStore((s) => s.addFromToken);
  const menu = a.menu;
  if (!menu) return null;
  const t = tokens.find((x) => x.id === menu.tokenId);
  const close = () => a.setMenu(null);
  return (
    <div
      className="context-menu"
      role="menu"
      style={{ left: menu.x, top: menu.y }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {(() => {
        if (!t) return null;
        // Set art… or Remove art… turns this menu into its question, in the same place.
        if (a.artAsk?.where === 'menu' && a.artAsk.tokenId === t.id) {
          return a.artChoices(t, a.artAsk.mode);
        }
        const fighter = fighterByToken.get(t.id);
        const candidates = inPlay && !fighter ? combatantCandidates(t, fighters, tokens) : [];
        return (
          <>
            {inPlay && !fighter && t.kind !== 'marker' && (
              <>
                {candidates.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      linkToken(c.id, t.id);
                      close();
                    }}
                  >
                    Link to {c.name}
                  </button>
                ))}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    void addFromToken(t);
                    close();
                  }}
                >
                  {candidates.length ? 'Add to fight as a newcomer' : 'Add to fight'}
                </button>
              </>
            )}
            {fighter && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  linkToken(fighter.id, null);
                  close();
                }}
              >
                Unlink from {fighter.name}
              </button>
            )}
            {a.toggles(t).map((toggle) => (
              <button
                key={toggle.key}
                type="button"
                role="menuitem"
                onClick={() => {
                  toggle.run();
                  close();
                }}
              >
                {toggle.label}
              </button>
            ))}
            <button type="button" role="menuitem" onClick={() => a.startSetArt(t, 'menu')}>
              Set art…
            </button>
            {tokenArtUrl(t, slug) && (
              <button type="button" role="menuitem" onClick={() => a.startRemoveArt(t, 'menu')}>
                Remove art…
              </button>
            )}
            <button type="button" role="menuitem" onClick={() => a.removeToken(t.id)}>
              Remove
            </button>
          </>
        );
      })()}
    </div>
  );
}
