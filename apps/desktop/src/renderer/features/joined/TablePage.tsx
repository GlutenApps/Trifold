import type { ClientView } from '@trifold/api';
import type { Connection } from '../../../playerUi/connection';
import { creatureKey } from '../../../playerUi/creatures';
import { MapView } from '../../../playerUi/MapView';
import { Picker } from '../../../playerUi/Picker';
import { TableStage, tvOverlays } from '../../../playerUi/TableStage';
import { TvBottom, TvTop } from '../../../playerUi/TvOverlays';
import { useMovePlan } from '../../../playerUi/useMovePlan';
import { offeredStatus, rulerLabel, tableNumbers } from '@trifold/rules';
import { ChangeAddress } from './ChangeAddress';
import { useState } from 'react';
import { usePairedCharacter } from './CharacterLink';
import { useJoinedStore } from '../../stores/joinedStore';
import { SheetSetup } from './SheetSetup';
import { lastSeenText, linkSentence, linkText, usePlayerTable } from './PlayerTable';
import '../../../playerUi/web.css';

/**
 * The player console's VTT tab (docs/PLAYER-MODE.md, "Panels"): what the table shows this
 * player. The map with its fog and the tokens they may see, or the TV's title, image or break
 * screen, with the TV's overlays; the character picker while they hold nothing or take another
 * (ADR 0091); and, while the table is not up, the map as they last saw it, to look at only. It is
 * drawn with the phone page's own map and picker, from the same per-device view, so nothing here
 * knows more than a phone would.
 */
export function TablePage() {
  const { campaign, conn, last, taking, setTaking } = usePlayerTable();
  const { view } = conn;
  // Not at the table: the last map this player saw, if they held a character on one.
  const lastMap =
    last && last.view.mine.length > 0 && last.view.screen?.kind !== 'break' ? last.view.map : null;
  return (
    <div className="player-table pc-host" data-testid="player-table">
      {conn.error && (
        <div className="banner error" role="alert">
          <span>{conn.error}</span>
          <button type="button" className="btn small" onClick={conn.clearError}>
            Dismiss
          </button>
        </div>
      )}
      {/* Not at the table, and not because it is running another campaign: the search may be blocked. */}
      {conn.link !== 'open' && conn.link !== 'otherCampaign' && <ChangeAddress />}
      {conn.link !== 'open' && last && lastMap ? (
        <MapView
          map={lastMap}
          selectedTokenId={null}
          onSelectToken={() => undefined}
          centerOn={last.view.mine.find((c) => c.tokenId)?.tokenId ?? null}
          overlay={
            <div className="pc-overlay-top">
              <div className="pc-movebanner locked player-last" role="status">
                {linkSentence(conn.link)} This is the map as you last saw it,{' '}
                {lastSeenText(last.at)}.
              </div>
            </div>
          }
        />
      ) : !view || conn.link !== 'open' ? (
        <div className="player-table-wait" role="status">
          <p>{linkText(conn.link)}</p>
          <p className="muted small">
            This tab fills in by itself when your GM lets players join and you are on the same
            network.
          </p>
        </div>
      ) : view.mine.length === 0 || taking ? (
        <>
          {view.mine.length > 0 && <Taking view={view} onCancel={() => setTaking(false)} />}
          <Picker view={view} conn={conn} deviceName={campaign.displayName} host="panel" />
          {!conn.waiting && <BringNewCharacter conn={conn} label={campaign.displayName} />}
        </>
      ) : (
        <>
          <SetUpSheet campaignId={campaign.campaignId} view={view} />
          <Table view={view} conn={conn} />
        </>
      )}
    </div>
  );
}

/**
 * Take another character (ADR 0091): over the picker, what the player keeps, and the way back to
 * the map. An older GM's Trifold sends no picker to a device holding a character: then only
 * Bringing a new character? is offered, and the GM can open a PC to the player from their side.
 */
function Taking({ view, onCancel }: { view: ClientView; onCancel(): void }) {
  const kept = view.mine.filter((c) => c.kind === 'pc').map((c) => c.name);
  return (
    <div className="banner" role="status" data-testid="taking-another">
      <span className="grow">
        Taking another character.
        {kept.length > 0 && ` You keep ${kept.join(' and ')}.`}
      </span>
      <button type="button" className="btn small" onClick={onCancel}>
        Back to the map
      </button>
    </div>
  );
}

/** Whether the player said Not now to setting up a sheet in this campaign, this session. */
const skipKey = (campaignId: string) => `trifold.sheetSetupSkipped.${campaignId}`;
function skippedSetup(campaignId: string): boolean {
  try {
    return sessionStorage.getItem(skipKey(campaignId)) === '1';
  } catch {
    return false;
  }
}

/**
 * Holding a PC with no sheet linked (ADR 0078): the player is asked for one above the map, until
 * they link one or say Not now. With several PCs held, each without a sheet is asked for in turn
 * (ADR 0091). My characters keeps the same choices for later.
 */
function SetUpSheet({ campaignId, view }: { campaignId: string; view: ClientView }) {
  const sheets = useJoinedStore((s) => s.current?.sheets);
  const [skipped, setSkipped] = useState(() => skippedSetup(campaignId));
  const pc = view.mine.find((c) => c.kind === 'pc' && !sheets?.some((p) => p.pcId === c.id));
  const { loaded } = usePairedCharacter(pc?.id ?? null);
  if (!pc || !loaded || skipped) return null;
  return (
    <SheetSetup
      key={pc.id}
      pcId={pc.id}
      pcName={pc.name}
      onNotNow={() => {
        try {
          sessionStorage.setItem(skipKey(campaignId), '1');
        } catch {
          // Not remembered: it is asked again next time the tab opens.
        }
        setSkipped(true);
      }}
    />
  );
}

/**
 * Holding nothing (ADR 0072, ADR 0078): a player bringing their own character links or makes it,
 * then asks the GM to add it as a new PC. The GM makes the card from its numbers and hands it
 * over.
 */
function BringNewCharacter({ conn, label }: { conn: Connection; label: string }) {
  // The character for the next PC held (ADR 0091): the card the GM makes from it gets it.
  const { character, loaded } = usePairedCharacter(null);
  if (!character) return loaded ? <SheetSetup /> : null;
  return (
    <div className="row ask-new-pc" data-testid="ask-new-pc">
      <span className="muted small grow">Not on the list?</span>
      <button
        type="button"
        className="btn"
        onClick={() =>
          conn.send({
            type: 'sheetOffer',
            label,
            offer: {
              name: character.name,
              numbers: tableNumbers(character),
              ...(character.sheetUrl ? { sheetUrl: character.sheetUrl } : {}),
              // Played away from a table first (ADR 0090): the new card starts where it is.
              ...(offeredStatus(character) ? { status: offeredStatus(character)! } : {}),
            },
          })
        }
      >
        Ask your GM to add {character.name}
      </button>
    </div>
  );
}

/** The table while the player holds a character: the map or screen, and moving their tokens. */
function Table({ view, conn }: { view: ClientView; conn: Connection }) {
  const { selected, select } = usePlayerTable();
  const { plan, drag, cancelMove, confirmMove, planSquares } = useMovePlan({
    view,
    conn,
    // Moving a token selects its creature, as picking its row in My characters does.
    onBegin: (tokenId) => {
      const hit = view.mine.find((c) => c.tokenId === tokenId);
      if (hit) select(creatureKey(hit));
    },
  });
  // The map frames the creature picked in My characters; until one is, the player's character.
  const me =
    view.mine.find((c) => creatureKey(c) === selected) ??
    view.mine.find((c) => !c.companionOf && c.kind !== 'summon') ??
    view.mine[0]!;
  const moving = plan ? view.mine.find((c) => c.tokenId === plan.tokenId) : undefined;
  const tv = tvOverlays(view);
  const stop = (e: React.PointerEvent) => e.stopPropagation();

  const overlay = (
    <>
      <div className="pc-overlay-top" onPointerDown={stop} onPointerUp={stop}>
        {tv && <TvTop overlays={tv} />}
        {me.movementLocked && me.tokenId && !plan && (
          <div className="pc-movebanner locked" role="status">
            Movement locked by the GM
          </div>
        )}
        {plan && (
          <div className="pc-movebanner player-move" role="status">
            <span>
              Moving {moving?.name ?? 'your token'}: {rulerLabel(planSquares)}
            </span>
            <button type="button" className="btn small" onClick={cancelMove}>
              Cancel
            </button>
            <button
              type="button"
              className="btn small primary"
              disabled={plan.sending}
              onClick={confirmMove}
            >
              {plan.sending ? 'Moving…' : 'Move here'}
            </button>
          </div>
        )}
      </div>
      {tv && <TvBottom overlays={tv} />}
    </>
  );

  return (
    <TableStage
      view={view}
      map={{
        selectedTokenId: me.tokenId ?? null,
        onSelectToken: (tokenId) => {
          const hit = view.mine.find((c) => c.tokenId === tokenId);
          if (hit) select(creatureKey(hit));
        },
        drag,
        centerOn: me.tokenId ?? null,
      }}
      overlay={overlay}
    />
  );
}
