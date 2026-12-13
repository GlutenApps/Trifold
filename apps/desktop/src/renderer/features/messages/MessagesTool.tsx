import { useEffect, useMemo, useState } from 'react';
import { MEDIA_SCHEME, mediaUrl } from '@trifold/api';
import { messagePicturePath, tablePaths, unreadFor, unreadTotal } from '@trifold/rules';
import { Messages, prepareTablePicture, tableMessageSend } from '../../../playerUi/Messages';
import { useCampaignStore } from '../../stores/campaignStore';
import { useMessagesStore } from '../../stores/messagesStore';
import { useShellStore } from '../../stores/shellStore';
import { linkSentence, usePlayerTable, usePlayerTableIfAny } from '../joined/PlayerTable';
import '../../../playerUi/web.css';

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
  const party = useMemo(() => (pcs ?? []).map((p) => ({ id: p.id, name: p.name })), [pcs]);
  const focusKey = useFocusKey();
  if (!store.campaignId) return <p className="muted">Open a campaign first.</p>;
  return (
    <Messages
      variant="console"
      list={store.list}
      party={party}
      readers={['gm']}
      offline={null}
      error={store.error}
      clearError={store.clearError}
      focusKey={focusKey}
      send={({ conversationId, text, picture, roll, sharedRoll }) =>
        store.send({
          ...(conversationId ? { conversationId } : {}),
          text,
          ...(picture && 'file' in picture ? { picture: picture.file } : {}),
          ...(roll ? { roll } : {}),
          ...(sharedRoll ? { sharedRoll } : {}),
        })
      }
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
      pictureUrl={(_id, m) => {
        const path = messagePicturePath(m);
        return slug && path ? mediaUrl(slug, path) : undefined;
      }}
      start={({ members, title, text }) => store.start({ members, title, text })}
      edit={(id, change) => void store.edit(id, change).catch(() => undefined)}
      read={(id, _as, upTo) => store.read(id, upTo)}
      more={(id, before) => void store.more(id, before)}
    />
  );
}

function PlayerMessages() {
  const { campaign, conn, last } = usePlayerTable();
  const focusKey = useFocusKey();
  const sharing = useMessagesStore((s) => s.sharing);
  const talk = conn.talk;
  // Away from the table, the PCs the player last held still read their conversations.
  const mine = conn.view?.mine ?? last?.view.mine;
  const readers = useMemo(
    () => (mine ?? []).filter((c) => c.kind === 'pc').map((c) => c.id),
    [mine],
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
      party={talk.party}
      readers={readers}
      offline={offline}
      error={conn.error}
      clearError={conn.clearError}
      focusKey={focusKey}
      send={(input) => conn.send(tableMessageSend(input))}
      {...(live ? { preparePicture: prepareTablePicture } : {})}
      rolls={!!live}
      sharing={live ? sharing : null}
      shareTaken={useMessagesStore.getState().shareTaken}
      cancelShare={useMessagesStore.getState().cancelShare}
      // Through main, which fetches it from the table and keeps a copy (as the map's pictures).
      pictureUrl={(conversationId, m) =>
        `${MEDIA_SCHEME}://table/${encodeURIComponent(campaign.campaignId)}${tablePaths.messagePicture(conversationId, m.id)}`
      }
      start={({ as, members, title, text }) =>
        conn.send({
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
          conn.send({ type: 'conversationAdd', as, conversationId, members: change.members });
        }
      }}
      read={(id, as, upTo) => {
        if (live) conn.markRead(id, as, upTo);
      }}
      more={(conversationId, before) =>
        conn.send({ type: 'messageHistory', conversationId, before })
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
  const held = (table.conn.view?.mine ?? []).filter((c) => c.kind === 'pc').map((c) => c.id);
  return unreadTotal(talk.list, held);
}
