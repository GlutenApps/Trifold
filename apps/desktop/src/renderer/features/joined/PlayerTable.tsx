import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { JoinedSummary, LastTableView } from '@trifold/api';
import { formatDate, formatTime, isToday } from '../../format';
import { useCharacterStore } from '../../stores/characterStore';
import { useCompendiumStore } from '../../stores/compendiumStore';
import { joinedChanged, useJoinedStore } from '../../stores/joinedStore';
import { useShellStore } from '../../stores/shellStore';
import { useSourcesStore } from '../../stores/sourcesStore';
import { logTableRoll, useTableRollStore } from '../../stores/tableRollStore';
import { useConnection, type Connection } from '../../../playerUi/connection';
import { createBridgeClient, withTableUrls } from './bridgeClient';
import { useCampaignCharacters } from './campaignCharacters';
import { usePictureSync } from './pictureSync';
import { useSheetSync } from './sheetSync';
import { useItemHandoffs } from './itemHandoffs';
import { useTableConcentration } from './tableConcentration';

/**
 * The open joined campaign's table, for every panel of the player console
 * (docs/PLAYER-MODE.md, "Player console"): one connection, held here above the stage, the dock
 * and the strip, so the VTT tab, My characters and Initiative all show the same view and send
 * through the same link. It lasts as long as the console is mounted, the Library included, and
 * closes when the campaign is closed.
 */
interface PlayerTable {
  campaign: JoinedSummary;
  conn: Connection;
  /**
   * The creature picked in My characters, as `kind:id`: the VTT tab frames its token and Sheets
   * shows it. Null until the player picks one; then the player's own character stands in.
   */
  selected: string | null;
  select(key: string): void;
  /**
   * Take another character (ADR 0091): the VTT tab shows the picker and Bringing a new
   * character? while the player keeps what they hold, until a new PC is theirs or they cancel.
   */
  taking: boolean;
  setTaking(on: boolean): void;
  /**
   * While the player is not at the table: what it last showed them and when, from this run of
   * the app or from main's cache (docs/PLAYER-MODE.md, "Not live"). Read-only: nothing in it
   * can be changed until the table is back. Null at the table, and when it was never seen.
   */
  last: LastTableView | null;
}

const Context = createContext<PlayerTable | null>(null);

export function PlayerTableProvider({
  campaign,
  children,
}: {
  campaign: JoinedSummary;
  children: ReactNode;
}) {
  const client = useMemo(() => createBridgeClient(campaign.campaignId), [campaign.campaignId]);
  // Rolls made at the table land in this console's roll log, the player's own among them.
  const conn = useConnection(client, {
    onRolled: logTableRoll,
    // The GM took a character out (ADR 0093): it is in no campaign now, so it is not brought
    // straight back. One the player took out is in no campaign, or another, already.
    onRemoved: ({ character }) => {
      const characters = useCharacterStore.getState();
      const had = character ? characters.characters.find((c) => c.id === character) : undefined;
      if (had?.campaign?.campaignId === campaign.campaignId) {
        characters.change(had.id, { campaign: undefined });
      }
    },
  });
  const { campaignId } = campaign;
  const [selected, select] = useState<string | null>(null);
  const [taking, setTakingState] = useState(false);
  // The PCs held when taking began: one not among them is the one taken, and taking ends.
  const heldAtTake = useRef<ReadonlySet<string>>(new Set());
  const pcsHeld = (conn.view?.mine ?? []).filter((c) => c.kind === 'pc').map((c) => c.id);
  const pcsNow = useRef(pcsHeld);
  pcsNow.current = pcsHeld;
  const setTaking = useCallback((on: boolean) => {
    heldAtTake.current = new Set(pcsNow.current);
    setTakingState(on);
  }, []);
  const pcsKey = pcsHeld.join(' ');
  useEffect(() => {
    if (taking && pcsHeld.some((id) => !heldAtTake.current.has(id))) setTakingState(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taking, pcsKey]);
  // The tracker is waiting for one of the player's creatures to roll initiative: the Initiative
  // tool comes forward, as a section or a flyout, so the box to enter it is never out of sight.
  const rollWanted = conn.link === 'open' && !!conn.view?.mine.some((c) => c.needsInitiative);
  useEffect(() => {
    if (rollWanted && useShellStore.getState().role === 'player') {
      useShellStore.getState().showTool('initiative');
    }
  }, [rollWanted]);
  // At the table and holding a character, a roll can be asked of the GM's Trifold (ADR 0059).
  // Otherwise there is nobody to ask, and every roll is private.
  const canRollAtTable = conn.link === 'open' && (conn.view?.mine.length ?? 0) > 0;
  const { send } = conn;
  // Every character in the campaign brought to the table, and each paired one kept in step with
  // its PC card (ADR 0093).
  useCampaignCharacters(conn, campaign.displayName);
  useSheetSync(conn);
  // Items given and taken in messages, on this Library's sheets (ADR 0103).
  useItemHandoffs(conn);
  // Each paired character's picture, for its PC's portrait and token (ADR 0101).
  usePictureSync(conn);
  // Damage at the table while concentrating (ADR 0083).
  useTableConcentration(conn);
  useEffect(() => {
    if (!canRollAtTable) return;
    useTableRollStore.getState().setSend((expression, extra) =>
      send({
        type: 'roll',
        expression,
        ...(extra?.for ? { for: extra.for } : {}),
        ...(extra?.initiative ? { initiative: extra.initiative } : {}),
        ...(extra?.as ? { as: extra.as } : {}),
      }),
    );
    return () => useTableRollStore.getState().setSend(null);
    // `send` is a new function each render and always sends through the same client.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRollAtTable, client]);
  // Whether the GM keeps each player's rolls to them (ADR 0099), for the roll log's Table tab.
  const rollsPrivate = conn.link === 'open' && !!conn.view?.rollsPrivate;
  useEffect(() => {
    useTableRollStore.getState().setRollsPrivate(rollsPrivate);
    return () => useTableRollStore.getState().setRollsPrivate(false);
  }, [rollsPrivate]);

  // What the GM shares arrived, changed or went (ADR 0060): the compendium's list, its source
  // filter and its counts are read again, so the player sees it without doing anything.
  useEffect(
    () =>
      window.trifold.on('joinedShared', (event) => {
        if (event.campaignId !== campaignId) return;
        useJoinedStore.setState({
          sharedRecords: event.records,
          ownCopies: event.ownCopies ?? 0,
        });
        void useSourcesStore.getState().load();
        void useCompendiumStore.getState().search();
        void useCompendiumStore.getState().loadFacets();
      }),
    [campaignId],
  );

  // The conversations main kept (ADR 0103), shown until the table sends its own.
  const { seedTalk } = conn;
  const seed = useRef(seedTalk);
  seed.current = seedTalk;
  useEffect(() => {
    let wanted = true;
    void window.trifold.joined
      .messages(campaignId)
      .then((kept) => {
        if (wanted && kept) seed.current(kept);
      })
      .catch(() => undefined);
    return () => {
      wanted = false;
    };
  }, [campaignId]);

  // A pairing given the PC just held (ADR 0091): My characters and Sheets show it at once.
  useEffect(() => window.trifold.on('joinedChanged', joinedChanged), []);

  // What the table last showed: the newest view of this run, else what main kept from the last.
  const [kept, setKept] = useState<LastTableView | null>(null);
  const [seen, setSeen] = useState<LastTableView | null>(null);
  useEffect(() => {
    let wanted = true;
    void window.trifold.joined
      .lastView(campaignId)
      .then((last) => {
        if (wanted && last) setKept({ view: withTableUrls(last.view, campaignId), at: last.at });
      })
      .catch(() => undefined);
    return () => {
      wanted = false;
    };
  }, [campaignId]);
  useEffect(() => {
    if (conn.view) setSeen({ view: conn.view, at: new Date().toISOString() });
  }, [conn.view]);
  const last = conn.link === 'open' ? null : (seen ?? kept);
  const value = useMemo(
    () => ({ campaign, conn, selected, select, last, taking, setTaking }),
    [campaign, conn, selected, last, taking, setTaking],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** The player console's table when there is one: for shell chrome that serves both consoles. */
export function usePlayerTableIfAny(): PlayerTable | null {
  return useContext(Context);
}

/** The player console's table. Only for components inside a player console. */
export function usePlayerTable(): PlayerTable {
  const table = useContext(Context);
  if (!table) throw new Error('usePlayerTable outside a player console');
  return table;
}

/** The link's state as a sentence, to lead into another: no full stop after an ellipsis. */
export function linkSentence(link: Connection['link']): string {
  const text = linkText(link);
  return text.endsWith('…') ? text : `${text}.`;
}

/** When the table was last seen, as the offline view says it: a time today, else a date. */
export function lastSeenText(at: string): string {
  return isToday(at) ? `at ${formatTime(at)}` : `on ${formatDate(at)}`;
}

/** What the link is doing, in the player's words. */
export function linkText(link: Connection['link']): string {
  switch (link) {
    case 'open':
      return 'At the table';
    case 'connecting':
      return 'Looking for your GM’s table…';
    case 'reconnecting':
      return 'Your GM’s table isn’t up right now';
    case 'stopped':
      return 'Your GM closed the table';
    case 'otherCampaign':
      return 'Your GM is running another campaign';
    case 'refused':
      return 'That address is not on your local network';
    // Another protocol (ADR 0076): nothing is sent until one side updates.
    case 'gmUpdate':
      return 'Your GM’s Trifold needs an update before you can play';
    case 'playerUpdate':
      return 'Update Trifold to play at your GM’s table';
    case 'tooLarge':
      return 'Your GM’s table sent more than this Trifold can take at once. Ask your GM to update, or to remove the large handout or record';
  }
}

/**
 * Why a table cannot be joined from here (ADR 0076): the side that has to update, with the
 * table's version when it says. Null when it can.
 */
export function updateText(update: 'gm' | 'player' | undefined, version?: string): string | null {
  if (update === 'gm') {
    return `This table runs an older Trifold${version ? ` (${version})` : ''}. Your GM needs to update it before you can join.`;
  }
  if (update === 'player') {
    return `This table runs a newer Trifold${version ? ` (${version})` : ''}. Update yours to join.`;
  }
  return null;
}
