import type { PointerEvent as ReactPointerEvent, MouseEvent as ReactMouseEvent } from 'react';
import { cellCentre, squaresBetween } from '@trifold/rules';
import type { Scene, Token } from '@trifold/schema';
import { usePresenterStore } from '../../stores/presenterStore';
import { RulerLayer } from '../../../playerUi/MapLayer';
import { TokenDisc } from '../../../playerUi/TokenDisc';
import { tokenArtUrl } from './tokenArt';

/**
 * The tokens on the console map, in map pixels: each disc in its slot with its turn-order or
 * not-in-the-fight badge (ADR 0012), where a player's finger is while they drag it on their
 * phone (ADR 0043), and the ruler of that move. MapEditor handles the pointer.
 */
export function MapTokenLayer({
  tokens,
  grid,
  size,
  zoom,
  slug,
  activeTokenId,
  selectedTokenId,
  deadTokens,
  turnOrder,
  inPlay,
  onTokenDown,
  onTokenMove,
  onTokenUp,
  onTokenContext,
}: {
  tokens: readonly Token[];
  grid: NonNullable<Scene['grid']>;
  size: { width: number; height: number };
  zoom: number;
  slug: string;
  activeTokenId: string | null;
  selectedTokenId: string | null;
  /** Tokens whose combatant is dead in the fight. */
  deadTokens: ReadonlySet<string | undefined>;
  /** Each token's place in the turn order, while this map is in play. */
  turnOrder: ReadonlyMap<string, number>;
  inPlay: boolean;
  onTokenDown(e: ReactPointerEvent<HTMLDivElement>, token: Token): void;
  onTokenMove(e: ReactPointerEvent<HTMLDivElement>): void;
  onTokenUp(): void;
  onTokenContext(e: ReactMouseEvent<HTMLDivElement>, token: Token): void;
}) {
  const moving = usePresenterStore((s) => s.moving);
  const tokenStyle = usePresenterStore((s) => s.liveOptions.tokenStyle);
  return (
    <>
      {tokens.map((token) => {
        const px = token.footprint * grid.cellPx;
        // A player's drag in progress shows where their finger is.
        const playerDrag = moving[token.id];
        return (
          <div
            key={token.id}
            className={`token-slot${playerDrag ? ' player-moving' : ''}`}
            data-testid="console-token"
            style={{
              left: grid.offsetX + (playerDrag?.x ?? token.x) * grid.cellPx,
              top: grid.offsetY + (playerDrag?.y ?? token.y) * grid.cellPx,
              width: px,
              height: px,
            }}
            onPointerDown={(e) => onTokenDown(e, token)}
            onPointerMove={onTokenMove}
            onPointerUp={onTokenUp}
            onPointerCancel={onTokenUp}
            onContextMenu={(e) => onTokenContext(e, token)}
          >
            <TokenDisc
              token={{
                ...token,
                artUrl: tokenArtUrl(token, slug),
                dead: token.dead || deadTokens.has(token.id),
              }}
              style={tokenStyle}
              size={px}
              active={token.id === activeTokenId}
              selected={token.id === selectedTokenId}
              hidden={token.hidden}
            />
            {playerDrag && (
              <span className="token-mover" data-testid="token-mover">
                {playerDrag.label}
              </span>
            )}
            {turnOrder.has(token.id) && (
              <span
                className="token-order"
                data-testid="token-order"
                title="Place in the turn order"
              >
                {turnOrder.get(token.id)}
              </span>
            )}
            {inPlay && !turnOrder.has(token.id) && token.kind !== 'marker' && (
              <span
                className="token-order unlinked"
                data-testid="token-unlinked"
                role="img"
                aria-label={`${token.label} is not in the fight`}
                title="Not in the fight. Select the token to link it."
              >
                ?
              </span>
            )}
          </div>
        );
      })}
      {/* A player's move from their phone: the DM sees its ruler whatever the fog. */}
      {tokens.map((token) => {
        const drag = moving[token.id];
        if (!drag?.from) return null;
        const squares = squaresBetween(drag.from, drag);
        if (!squares) return null;
        return (
          <RulerLayer
            key={`player-ruler-${token.id}`}
            width={size.width}
            height={size.height}
            from={cellCentre(drag.from, grid, token.footprint)}
            to={cellCentre(drag, grid, token.footprint)}
            squares={squares}
            zoom={zoom}
          />
        );
      })}
    </>
  );
}
