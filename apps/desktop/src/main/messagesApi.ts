import type { TrifoldApi } from '@trifold/api';
import { latestFirst, tableConversation, TALK_RECENT } from '@trifold/rules';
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
        const { conversation } = await talk.send(campaignId(), {
          from: 'gm',
          text: input.text,
          ...(input.conversationId ? { conversationId: input.conversationId } : {}),
          ...(input.pcId ? { pcId: input.pcId } : {}),
        });
        return tableConversation(conversation);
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
