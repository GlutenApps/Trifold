import { useEffect, useMemo, useState } from 'react';
import { MEDIA_SCHEME, mediaUrl } from '@trifold/api';
import { messagePicturePath, tablePaths, unreadFor, unreadTotal } from '@trifold/rules';
import { Messages, prepareTablePicture, tableMessageSend } from '../../../playerUi/Messages';
import { useCampaignStore } from '../../stores/campaignStore';
import { useMessagesStore } from '../../stores/messagesStore';
import { useShellStore } from '../../stores/shellStore';
import { useTableStore } from '../../stores/tableStore';
import { partyOf } from '../campaign/party';
import { pcOffered } from '../players/claimFlag';
import { useJoinedStore } from '../../stores/joinedStore';
import { useLibraryCharacters } from '../joined/CharacterLink';
import { useItemNotices } from '../joined/itemHandoffs';
import type { Speaker } from '@trifold/schema';
import { linkSentence, usePlayerTable, usePlayerTableIfAny } from '../joined/PlayerTable';
import {
  findGmRecord,
  findPlayerRecord,
  PLAYER_PICKERS,
  shareForMessage,
  useGmPickers,
} from './Pickers';
import { errorMessage } from '@trifold/schema';

/**
 * Messages (ADR 0103): the dock tool of both consoles. The GM's reads and writes through main,
 * as `gm`; the player's through the table, as the PCs they hold, with what main kept shown
 * while the table is down.
 */
export function MessagesTool() {
  const role = useShellStore((s) => s.role);
  return role === 'player' ? <PlayerMessages /> : <GmMessages />;
}

/** A focus request from the hotkey, as a number that changes. */
function useFocusKey(): number {
  const pending = useMessagesStore((s) => s.pendingFocus);
  const [key, setKey] = useState(0);
  useEffect(() => {
    if (!pending) return;
    setKey((k) => k + 1);
    useMessagesStore.getState().focusTaken();
  }, [pending]);
  return key;
}

function GmMessages() {
  const store = useMessagesStore();
  const pcs = useCampaignStore((s) => s.current?.pcs);
  const slug = useCampaignStore((s) => s.current?.campaign.slug);
  const status = useTableStore((s) => s.status);
  // Every card's name, for old conversations; only the PCs a player can hold are picked (ADR 0093).
  const party = useMemo(() => (pcs ?? []).map((p) => ({ id: p.id, name: p.name })), [pcs]);
  const pickable = useMemo(() => {
    const held = new Set(status?.devices.flatMap((d) => d.claims.map((c) => `${c.kind}:${c.id}`)));
    return partyOf(pcs ?? [])
      .filter((p) => pcOffered(p) || held.has(`pc:${p.id}`))
      .map((p) => ({ id: p.id, name: p.name }));
  }, [pcs, status]);
  const focusKey = useFocusKey();
  const pickers = useGmPickers();
  if (!store.campaignId) return <p className="muted">Open a campaign first.</p>;
  return (
    <Messages
      variant="console"
      list={store.list}
      party={party}
      pickable={pickable}
      readers={['gm']}
      offline={null}
      error={store.error}
      clearError={store.clearError}
      focusKey={focusKey}
      send={async ({ conversationId, text, picture, roll, sharedRoll, record, noteId, item }) => {
        // Share the book or the homebrew record first, as the Shared sources tab would (ADR 0103).
        const toShare = record ?? item?.record;
        if (toShare?.share) {
          await shareForMessage(toShare.share, toShare.record).catch((err: unknown) => {
            useMessagesStore.setState({ error: `Not shared: ${errorMessage(err)}` });
            throw err;
          });
        }
        await store.send({
          ...(conversationId ? { conversationId } : {}),
          text,
          ...(picture && 'file' in picture ? { picture: picture.file } : {}),
          ...(roll ? { roll } : {}),
          ...(sharedRoll ? { sharedRoll } : {}),
          ...(record ? { recordId: record.record.id } : {}),
          ...(noteId ? { noteId } : {}),
          ...(item
            ? {
                item: item.record
                  ? { recordId: item.record.record.id, quantity: item.quantity }
                  : { name: item.name, quantity: item.quantity },
              }
            : {}),
        });
      }}
      handItem={(conversationId, messageId, _as, action) =>
        store.handItem(conversationId, messageId, action)
      }
      pickers={pickers}
      findRecord={findGmRecord}
      rolls
      sharing={store.sharing}
      shareTaken={store.shareTaken}
      cancelShare={store.cancelShare}
      // The GM's picture is copied into the campaign as it is added, shrunk as a note's is.
      preparePicture={async (blob) => {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const file = await window.trifold.messages.addPicture({ bytes });
        return file && slug ? { file, preview: mediaUrl(slug, file.path) } : null;
      }}
      pictureUrl={(_id, m, index) => {
        const path = messagePicturePath(m, index);
        return slug && path ? mediaUrl(slug, path) : undefined;
      }}
      start={({ members, title, text }) => store.start({ members, title, text })}
      edit={(id, change) => void store.edit(id, change).catch(() => undefined)}
      read={(id, _as, upTo) => store.read(id, upTo)}
      // The GM's console is sent every conversation's latest messages whole: never empty.
      more={(id, before) => before && void store.more(id, before)}
    />
  );
}

function PlayerMessages() {
  const { campaign, conn, last } = usePlayerTable();
  const focusKey = useFocusKey();
  const sharing = useMessagesStore((s) => s.sharing);
  const giving = useMessagesStore((s) => s.giving);
  const itemNotices = useItemNotices((s) => s.notices);
  const clearItemNotices = useItemNotices((s) => s.clear);
  const pairings = useJoinedStore((s) => s.current?.sheets);
  const { characters } = useLibraryCharacters();
  /** The Trifold character a PC's items go onto here (ADR 0103), when it has one. */
  const sheetOf = (as: Speaker): string | undefined => {
    const id = pairings?.find((p) => p.pcId === as)?.characterId;
    const character = characters.find((c) => c.id === id);
    return character?.kind === 'trifold' && character.sheet ? character.id : undefined;
  };
  const talk = conn.talk;
  // Away from the table, the PCs the player last held still read their conversations.
  const readers = useMemo(
    () => playerReaders(conn.view?.mine ?? last?.view.mine),
    [conn.view, last],
  );
  const held = conn.link === 'open' ? readers : [];
  if (!talk) {
    return (
      <p className="muted">{conn.link === 'open' ? 'No messages yet.' : linkSentence(conn.link)}</p>
    );
  }
  const live = conn.link === 'open' && conn.messages;
  const offline =
    conn.link !== 'open'
      ? 'Not at the table: messages are read-only.'
      : !conn.messages
        ? 'Your GM’s Trifold needs an update for messages.'
        : held.length === 0
          ? 'Take a character to write as them.'
          : null;
  return (
    <Messages
      variant="console"
      list={talk.list}
      party={talk.names ? [...talk.party, ...talk.names] : talk.party}
      pickable={talk.party}
      readers={readers}
      offline={offline}
      error={conn.error}
      clearError={conn.clearError}
      notice={itemNotices.length > 0 ? itemNotices.join(' ') : null}
      clearNotice={clearItemNotices}
      focusKey={focusKey}
      send={(input) => conn.sendMessage(tableMessageSend(input))}
      {...(live ? { preparePicture: prepareTablePicture } : {})}
      rolls={!!live}
      {...(live ? { pickers: PLAYER_PICKERS } : {})}
      findRecord={findPlayerRecord}
      sharing={live ? sharing : null}
      shareTaken={useMessagesStore.getState().shareTaken}
      cancelShare={useMessagesStore.getState().cancelShare}
      giving={live ? giving : null}
      givingTaken={useMessagesStore.getState().givingTaken}
      cancelGiving={useMessagesStore.getState().cancelGiving}
      {...(live
        ? {
            handItem: (
              conversationId: string,
              messageId: string,
              as: Speaker,
              action: 'take' | 'return',
            ) => {
              const characterId = action === 'take' ? sheetOf(as) : undefined;
              return conn.sendMessage({
                type: 'messageItem',
                as,
                conversationId,
                messageId,
                action,
                ...(characterId ? { characterId } : {}),
              });
            },
          }
        : {})}
      takesToSheet={(as) => !!sheetOf(as)}
      // Through main, which fetches it from the table and keeps a copy (as the map's pictures).
      pictureUrl={(conversationId, m, index) =>
        `${MEDIA_SCHEME}://table/${encodeURIComponent(campaign.campaignId)}${tablePaths.messagePicture(conversationId, m.id, index)}`
      }
      start={({ as, members, title, text }) =>
        conn.sendMessage({
          type: 'conversationStart',
          as,
          members,
          text,
          ...(title ? { title } : {}),
        })
      }
      edit={(conversationId, change) => {
        const as = held.find(
          (h) => talk.list.find((c) => c.id === conversationId)?.startedBy === h,
        );
        if (as && change.members) {
          // A refusal shows in the tool's banner; the form has closed.
          conn
            .sendMessage({ type: 'conversationAdd', as, conversationId, members: change.members })
            .catch(() => undefined);
        }
      }}
      read={(id, as, upTo) => {
        if (live) conn.markRead(id, as, upTo);
      }}
      more={(conversationId, before) =>
        conn.send({ type: 'messageHistory', conversationId, ...(before ? { before } : {}) })
      }
      key={campaign.campaignId}
    />
  );
}

/** Unread messages for the dock's badge: the GM's, or the PCs the player holds. */
export function useMessagesUnread(): number {
  const role = useShellStore((s) => s.role);
  const gm = useMessagesStore((s) =>
    role === 'player' ? 0 : s.list.reduce((n, c) => n + unreadFor(c, 'gm'), 0),
  );
  const table = usePlayerTableIfAny();
  if (role !== 'player') return gm;
  const talk = table?.conn.talk;
  if (!talk) return 0;
  return unreadTotal(talk.list, playerReaders(table.conn.view?.mine ?? table.last?.view.mine));
}

/**
 * The PCs a player reads as: those they hold, or away from the table those they last held. One
 * reading for the tool and the dock's badge.
 */
function playerReaders(mine: readonly { kind: string; id: string }[] | undefined): string[] {
  return (mine ?? []).filter((c) => c.kind === 'pc').map((c) => c.id);
}
