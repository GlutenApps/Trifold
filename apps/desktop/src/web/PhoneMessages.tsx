import { tablePaths, unreadTotal } from '@trifold/rules';
import type { Connection } from '../playerUi/connection';
import { Messages, prepareTablePicture, tableMessageSend } from '../playerUi/Messages';

/**
 * The phone page's Messages tool (ADR 0103): the conversations of the PCs this phone holds,
 * through its own link to the table. The phone keeps nothing; the table sends the conversations
 * each time it connects. A refusal shows where the page shows every other.
 */
export function PhoneMessages({ conn, pcIds }: { conn: Connection; pcIds: readonly string[] }) {
  const talk = conn.talk;
  if (!talk) return <p className="pc-hint">Loading messages…</p>;
  return (
    <Messages
      variant="phone"
      list={talk.list}
      party={talk.names ? [...talk.party, ...talk.names] : talk.party}
      pickable={talk.party}
      readers={pcIds}
      offline={conn.link === 'open' ? null : 'Reconnecting to your GM’s table…'}
      send={(input) => conn.sendMessage(tableMessageSend(input))}
      preparePicture={prepareTablePicture}
      // A roll is made on the GM's machine (ADR 0103), so the phone rolls in its conversations.
      rolls
      // The table serves it at an address only members are told, while a member is connected.
      pictureUrl={(conversationId, m, index) =>
        tablePaths.messagePicture(conversationId, m.id, index)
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
        const startedBy = talk.list.find((c) => c.id === conversationId)?.startedBy;
        const as = pcIds.find((id) => id === startedBy);
        if (as && change.members) {
          // A refusal shows in the page's banner; the form has closed.
          conn
            .sendMessage({ type: 'conversationAdd', as, conversationId, members: change.members })
            .catch(() => undefined);
        }
      }}
      read={(id, as, upTo) => {
        if (conn.link === 'open') conn.markRead(id, as, upTo);
      }}
      more={(conversationId, before) =>
        conn.send({ type: 'messageHistory', conversationId, ...(before ? { before } : {}) })
      }
      // An item is taken as written down: the phone keeps no sheet (ADR 0103).
      handItem={(conversationId, messageId, as, action) =>
        conn.sendMessage({ type: 'messageItem', as, conversationId, messageId, action })
      }
    />
  );
}

/** Unread messages for the phone's Messages badge. */
export function usePhoneUnread(conn: Connection, pcIds: readonly string[]): number {
  return conn.talk ? unreadTotal(conn.talk.list, pcIds) : 0;
}
