import type { Combatant, NPC, PCCard, Token } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { hk } from '../../platform';
import { npcOffered, pcOffered } from '../players/claimFlag';
import { GiveTo } from '../players/GiveTo';
import { Icon } from '../shell/icons';
import { tokenArtUrl } from './tokenArt';
import type { TokenActions } from './useTokenActions';

const TOKEN_KIND_LABEL: Record<Token['kind'], string> = {
  pc: 'Player character',
  creature: 'Creature',
  marker: 'Marker',
};

/**
 * The selected token's panel under the map: label, role and size, then its actions as an icon
 * toolbar (offer to players, Give to…, the toggles, the fight link, art, remove), and the
 * question when several fighters could be it (ADR 0012).
 */
export function TokenInspector({
  token: selectedToken,
  actions: a,
  slug,
  pcs,
  npcs,
  inPlay,
  fighterByToken,
}: {
  token: Token;
  actions: TokenActions;
  slug: string;
  pcs: readonly PCCard[];
  npcs: readonly NPC[];
  inPlay: boolean;
  fighterByToken: ReadonlyMap<string, Combatant>;
}) {
  const savePc = useCampaignStore((s) => s.savePc);
  const saveNpc = useCampaignStore((s) => s.saveNpc);
  const linkToken = useCombatStore((s) => s.linkToken);
  const addFromToken = useCombatStore((s) => s.addFromToken);
  const { artAsk, fighterChoices, patchToken } = a;
  return (
    <div className="map-inspector" data-testid="token-inspector">
      <h3>{TOKEN_KIND_LABEL[selectedToken.kind]}</h3>
      {selectedToken.summon && (
        <p className="muted small" data-testid="summon-source">
          {`Summoned for ${
            (selectedToken.summon.ownerKind === 'pc'
              ? pcs.find((p) => p.id === selectedToken.summon!.ownerId)?.name
              : npcs.find((n) => n.id === selectedToken.summon!.ownerId)?.name) ?? 'a character'
          }${selectedToken.summon.spawnedBy ? ` by ${selectedToken.summon.spawnedBy}` : ''}`}
        </p>
      )}
      <label className="field inline">
        Label
        <input
          type="text"
          value={selectedToken.label}
          onChange={(e) => patchToken(selectedToken.id, { label: e.target.value })}
        />
      </label>
      <label className="field inline">
        Role
        <select
          value={selectedToken.role}
          onChange={(e) => patchToken(selectedToken.id, { role: e.target.value as Token['role'] })}
        >
          <option value="enemy">Enemy</option>
          <option value="ally">Ally</option>
          <option value="neutral">Neutral</option>
        </select>
      </label>
      <label className="field inline">
        Size
        <select
          value={selectedToken.footprint}
          onChange={(e) =>
            patchToken(selectedToken.id, {
              footprint: Number(e.target.value) as Token['footprint'],
            })
          }
        >
          <option value={1}>1 cell</option>
          <option value={2}>2 cells</option>
          <option value={3}>3 cells</option>
          <option value={4}>4 cells</option>
        </select>
      </label>
      <span className="icon-toolbar state-toolbar" role="group" aria-label="Token actions">
        {(() => {
          // The player connector (ADR 0043): offer this PC or friendly NPC to players.
          const ref = selectedToken.ref;
          const pc = ref.kind === 'pc' ? pcs.find((p) => p.id === ref.pcId) : undefined;
          const npc =
            ref.kind === 'npc' && selectedToken.role !== 'enemy'
              ? npcs.find((n) => n.id === ref.npcId)
              : undefined;
          if (!pc && !npc) return null;
          const name = pc?.name ?? npc!.name;
          const offered = pc ? pcOffered(pc) : npcOffered(npc!);
          return (
            <button
              type="button"
              className={`chrome-btn${offered ? ' on' : ''}`}
              aria-label={`Players can claim ${name}`}
              aria-pressed={offered}
              title={
                offered
                  ? `Players can pick ${name} on their phones. Click to stop offering`
                  : `Let players pick ${name} on their phones`
              }
              onClick={() =>
                void (pc
                  ? savePc({ ...pc, playerControllable: !offered })
                  : saveNpc({ ...npc!, playerControllable: !offered }))
              }
            >
              <Icon name="phone" />
            </button>
          );
        })()}
        {(() => {
          // Give to…: any PC or NPC, enemy or not; the DM's call.
          const ref = selectedToken.ref;
          if (ref.kind !== 'pc' && ref.kind !== 'npc') return null;
          const id = ref.kind === 'pc' ? ref.pcId : ref.npcId;
          const name =
            (ref.kind === 'pc'
              ? pcs.find((p) => p.id === id)?.name
              : npcs.find((n) => n.id === id)?.name) ?? ref.name;
          return <GiveTo kind={ref.kind} id={id} name={name} variant="icon" />;
        })()}
        {a
          .toggles(selectedToken)
          .filter((toggle) => toggle.inInspector)
          .map((toggle) => (
            <button
              key={toggle.key}
              type="button"
              className={`chrome-btn${toggle.on ? ' on' : ''}`}
              aria-label={toggle.label}
              aria-pressed={toggle.on}
              title={toggle.title}
              onClick={toggle.run}
            >
              <Icon name={toggle.icon} />
            </button>
          ))}
        {inPlay &&
          selectedToken.kind !== 'marker' &&
          (() => {
            const fighter = fighterByToken.get(selectedToken.id);
            return fighter ? (
              <button
                type="button"
                className="chrome-btn on"
                aria-label={`Unlink from ${fighter.name}`}
                aria-pressed
                title={`In the fight as ${fighter.name}. Unlink it`}
                onClick={() => linkToken(fighter.id, null)}
              >
                <Icon name="link" />
              </button>
            ) : (
              <button
                type="button"
                className="chrome-btn"
                aria-label={`Link ${selectedToken.label} to the fight`}
                title="Link to a combatant in the fight, or add it as a newcomer"
                onClick={() => a.linkSelected(selectedToken)}
              >
                <Icon name="linkOff" />
              </button>
            );
          })()}
        <span className="map-pop-anchor art-anchor">
          <button
            type="button"
            className="chrome-btn"
            aria-label="Set art"
            aria-expanded={artAsk?.where === 'inspector' && artAsk.mode === 'set'}
            title="Set art…: this token or every one of it, then choose a picture"
            onClick={() => a.startSetArt(selectedToken, 'inspector')}
          >
            <Icon name="image" />
          </button>
          {tokenArtUrl(selectedToken, slug) && (
            <button
              type="button"
              className="chrome-btn"
              aria-label="Remove art"
              aria-expanded={artAsk?.where === 'inspector' && artAsk.mode === 'remove'}
              title="Remove art…: from this token, or from every one of it"
              onClick={() => a.startRemoveArt(selectedToken, 'inspector')}
            >
              <Icon name="imageOff" />
            </button>
          )}
          {artAsk?.where === 'inspector' && artAsk.tokenId === selectedToken.id && (
            <div
              className="context-menu art-menu"
              role="menu"
              aria-label={artAsk.mode === 'set' ? 'Set art for' : 'Remove art from'}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  a.setArtAsk(null);
                }
              }}
            >
              {a.artChoices(selectedToken, artAsk.mode)}
            </div>
          )}
        </span>
        <button
          type="button"
          className="chrome-btn"
          aria-label="Remove token"
          title={`Remove token from the map (${hk('Delete')})`}
          onClick={() => a.removeToken(selectedToken.id)}
        >
          <Icon name="close" />
        </button>
      </span>
      {inPlay && fighterByToken.has(selectedToken.id) && (
        <span className="muted small">
          In the fight as {fighterByToken.get(selectedToken.id)!.name}
        </span>
      )}
      {fighterChoices && fighterChoices.tokenId === selectedToken.id && (
        <span className="row" role="group" aria-label="Which combatant">
          <span className="muted">Which combatant is {selectedToken.label}?</span>
          {fighterChoices.fighters.map((c) => (
            <button
              key={c.id}
              type="button"
              className="btn small"
              onClick={() => {
                linkToken(c.id, selectedToken.id);
                a.setFighterChoices(null);
              }}
            >
              {c.name}
            </button>
          ))}
          <button
            type="button"
            className="btn small"
            onClick={() => {
              void addFromToken(selectedToken);
              a.setFighterChoices(null);
            }}
          >
            Newcomer
          </button>
          <button type="button" className="btn small" onClick={() => a.setFighterChoices(null)}>
            Cancel
          </button>
        </span>
      )}
    </div>
  );
}
