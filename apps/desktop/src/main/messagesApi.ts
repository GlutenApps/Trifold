import { stat } from 'node:fs/promises';
import { dialog } from 'electron';
import type { TrifoldApi } from '@trifold/api';
import { MESSAGE_PICTURE_FOLDER, MessagePicture, type MessageAttachment } from '@trifold/schema';
import { importNotePicture, type PictureInput } from './campaign/pictures';
import { pickedPath } from './dialogs';
import { TalkError } from './messages/conversations';
import {
  latestFirst,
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
      async send(input) {
        if ([input.picture, input.roll, input.sharedRoll].filter(Boolean).length > 1) {
          throw new TalkError('A message carries one thing beside its text.');
        }
        let attachment: MessageAttachment | undefined;
        if (input.roll) {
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
          const slug = session.requireCampaigns().current;
          const file =
            picture.success && picture.data.path && slug
              ? session.requireStore().resolvePath(`campaigns/${slug}/${picture.data.path}`)
              : null;
          if (!file || !(await stat(file).catch(() => null))?.isFile()) {
            throw new TalkError('That picture is gone. Add it again.');
          }
          attachment = picture.data;
        }
        const { conversation } = await talk.send(campaignId(), {
          from: 'gm',
          text: input.text,
          ...(attachment ? { attachment } : {}),
          ...(input.conversationId ? { conversationId: input.conversationId } : {}),
          ...(input.pcId ? { pcId: input.pcId } : {}),
        });
        return tableConversation(conversation);
      },
      async addPicture(input) {
        const slug = session.requireCampaigns().current;
        if (!slug) throw new Error('Open a campaign first.');
        let source: PictureInput;
        if (input) source = input;
        else {
          const result = await dialog.showOpenDialog({
            title: 'Send a picture',
            properties: ['openFile'],
            filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
          });
          const path = pickedPath(result);
          if (!path) return null;
          source = { path };
        }
        const { path, width, height } = await importNotePicture(
          session.requireStore(),
          slug,
          source,
          MESSAGE_PICTURE_FOLDER,
        );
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
    },
  };
}
