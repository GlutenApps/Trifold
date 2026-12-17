import { stat } from 'node:fs/promises';
import { dialog } from 'electron';
import type { TrifoldApi } from '@trifold/api';
import {
  MESSAGE_PICTURE_FOLDER,
  MessagePicture,
  type CompendiumRecord,
  type MessageAttachment,
} from '@trifold/schema';
import { importNotePicture, type PictureInput } from './campaign/pictures';
import { makeHandout } from './messages/handout';
import { pickedPath } from './dialogs';
import { TalkError } from './messages/conversations';
import {
  latestFirst,
  messageItemByName,
  messageItemFromRecord,
  messageRecord,
  GM_RECORD_BYTES,
  TALK_PICTURE_EDGE,
  recordBytes,
  messageRoll,
  rollForTable,
  tableConversation,
  TALK_RECENT,
} from '@trifold/rules';
import type { LibrarySession } from './library/session';
import type { TalkService } from './messages/service';

/**
 * The `messages` namespace (ADR 0103): the open campaign's conversations as the GM writes and
 * reads them, through `TalkService`, which also sends each change on to the table.
 */
export function createMessagesApi(
  session: LibrarySession,
  talk: TalkService,
): Pick<TrifoldApi, 'messages'> {
  const campaignId = () => {
    const id = session.openCampaignId();
    if (!id) throw new Error('Open a campaign first.');
    return id;
  };
  return {
    messages: {
      async list() {
        return latestFirst(await talk.list(campaignId())).map((c) => tableConversation(c));
      },
      async history(conversationId, before) {
        return (await talk.of(campaignId())).history(conversationId, before, TALK_RECENT);
      },
      // The console's sends are kept in the order they were made (audit msg-gm#10): a line typed
      // while a handout's pictures are copied comes after the handout.
      send: inOrder(async (input: Parameters<TrifoldApi['messages']['send']>[0]) => {
        const carried = [
          input.picture,
          input.roll,
          input.sharedRoll,
          input.recordId,
          input.noteId,
          input.item,
        ];
        if (carried.filter(Boolean).length > 1) {
          throw new TalkError('A message carries one thing beside its text.');
        }
        let attachment: MessageAttachment | undefined;
        /** Pictures copied for this message, taken away again if it is not kept. */
        let copied: string[] = [];
        const slug = session.requireCampaigns().current;
        if (input.recordId) {
          // The record as the Library holds it now: the message keeps it as it is.
          const record = await session.require().index.get(input.recordId);
          if (!record) throw new TalkError('That record is gone.');
          tooLarge(record);
          attachment = messageRecord(record);
        } else if (input.item) {
          // A compendium item as the Library holds it now, or one by name (ADR 0103).
          if (input.item.recordId) {
            const record = await session.require().index.get(input.item.recordId);
            if (!record) throw new TalkError('That item is gone from the compendium.');
            tooLarge(record);
            attachment = messageItemFromRecord(record, input.item.quantity);
          } else {
            const byName = messageItemByName(input.item.name ?? '', input.item.quantity);
            if (!byName) throw new TalkError('Name the item first.');
            attachment = byName;
          }
        } else if (input.noteId) {
          const note = (await session.requireCampaigns().notes()).find(
            (n) => n.id === input.noteId,
          );
          if (!note || !slug) throw new TalkError('That note is gone.');
          const store = session.requireStore();
          const made = await makeHandout(note, (src) =>
            importNotePicture(
              store,
              slug,
              { path: store.resolvePath(`campaigns/${slug}/${src}`) },
              MESSAGE_PICTURE_FOLDER,
            ),
          );
          attachment = made.handout;
          copied = made.copied;
        } else if (input.roll) {
          // The GM's machine is the table: a GM's roll is made as a table roll is (ADR 0059).
          const made = rollForTable(input.roll);
          if (!made.ok) throw new TalkError(made.problem);
          attachment = messageRoll({ ...made.roll, by: 'GM' }, 'table');
        } else if (input.sharedRoll) {
          // Every roll in the GM's log was made on this machine or at its table.
          const { tableId: _tableId, by, ...roll } = input.sharedRoll;
          attachment = messageRoll({ ...roll, by: by || 'GM' }, 'table');
        } else if (input.picture) {
          // Only a picture `addPicture` put in this campaign's messages/pictures/.
          const picture = MessagePicture.safeParse({ kind: 'picture', ...input.picture });
          const file =
            picture.success && picture.data.path && slug
              ? session.requireStore().resolvePath(`campaigns/${slug}/${picture.data.path}`)
              : null;
          if (!file || !(await stat(file).catch(() => null))?.isFile()) {
            throw new TalkError('That picture is gone. Add it again.');
          }
          attachment = picture.data;
        }
        try {
          const { conversation } = await talk.send(campaignId(), {
            from: 'gm',
            text: input.text,
            ...(attachment ? { attachment } : {}),
            ...(input.conversationId ? { conversationId: input.conversationId } : {}),
            ...(input.pcId ? { pcId: input.pcId } : {}),
          });
          return tableConversation(conversation);
        } catch (err) {
          const store = session.requireStore();
          for (const path of copied) {
            await store.removeFile(`campaigns/${slug}/${path}`).catch(() => {});
          }
          throw err;
        }
      }),
      async addPicture(input) {
        const slug = session.requireCampaigns().current;
        if (!slug) throw new Error('Open a campaign first.');
        let source: PictureInput;
        if (input) source = input;
        else {
          const result = await dialog.showOpenDialog({
            title: 'Send a picture',
            properties: ['openFile'],
            filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg'] }],
          });
          const path = pickedPath(result);
          if (!path) return null;
          source = { path };
        }
        const store = session.requireStore();
        let picture = await importNotePicture(store, slug, source, MESSAGE_PICTURE_FOLDER);
        // Every member's device fetches it (audit msg-gm#11): one still large once fitted, a
        // transparent map say, is fitted again at the edge a player's picture is.
        if (picture.bytes > GM_PICTURE_BYTES) {
          await store.removeFile(`campaigns/${slug}/${picture.path}`);
          picture = await importNotePicture(
            store,
            slug,
            source,
            MESSAGE_PICTURE_FOLDER,
            TALK_PICTURE_EDGE,
          );
          if (picture.bytes > GM_PICTURE_BYTES) {
            await store.removeFile(`campaigns/${slug}/${picture.path}`);
            throw new TalkError('That picture is too large to send, even made smaller.');
          }
        }
        const { path, width, height } = picture;
        return { path, width, height };
      },
      async start(input) {
        const conversation = await talk.start(campaignId(), {
          from: 'gm',
          members: input.members,
          ...(input.title ? { title: input.title } : {}),
          ...(input.text ? { text: input.text } : {}),
        });
        return tableConversation(conversation);
      },
      async edit(conversationId, change) {
        return tableConversation(await talk.edit(campaignId(), conversationId, 'gm', change));
      },
      async read(conversationId, upTo) {
        await talk.read(campaignId(), conversationId, 'gm', upTo);
      },
      async handItem(conversationId, messageId, action) {
        return tableConversation(
          await talk.handItem(campaignId(), conversationId, messageId, 'gm', action),
        );
      },
    },
  };
}

/**
 * Refuses a record too large to send (audit msg-gm#11): it rides in every list and resend of its
 * conversation, to every member's device.
 */
/** The most a picture the GM sends in a message may come to once fitted. */
export const GM_PICTURE_BYTES = 4 * 1024 * 1024;

function tooLarge(record: CompendiumRecord): void {
  if (recordBytes(record) > GM_RECORD_BYTES) {
    throw new TalkError(
      `That record is too large to send in a message (over ${GM_RECORD_BYTES / 1024} KB).`,
    );
  }
}

/** `run`, each call waiting for the one before it to be done. */
function inOrder<A, R>(run: (input: A) => Promise<R>): (input: A) => Promise<R> {
  let last: Promise<unknown> = Promise.resolve();
  return (input) => {
    const next = last.then(() => run(input));
    last = next.catch(() => undefined);
    return next;
  };
}
