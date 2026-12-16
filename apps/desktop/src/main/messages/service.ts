import type { Conversation, Message, Speaker } from '@trifold/schema';
import type { LibraryStore } from '../library/LibraryStore';
import type { LibrarySession } from '../library/session';
import type { Logger } from '../log';
import { ConversationStore, type TalkChange } from './conversations';

export type TalkListener = (campaignId: string, change: TalkChange) => void;

/**
 * Messages for every campaign of the open Library (ADR 0103): each campaign's
 * `ConversationStore`, read the first time it is asked for, and the one way to change them. The
 * console (IPC) and the table server both go through here, so each change is written once, in
 * order, and everyone listening hears of it: the console to show it, the table to send it on.
 * A campaign's messages are there whether or not its table is on.
 */
export class TalkService {
  private readonly stores = new WeakMap<LibraryStore, Map<string, Promise<ConversationStore>>>();
  private readonly listeners = new Set<TalkListener>();

  constructor(
    private readonly session: LibrarySession,
    private readonly logger: Logger,
  ) {}

  /** Hears every change; gives back the way to stop. */
  listen(listener: TalkListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The campaign's conversations, read once per Library. */
  of(campaignId: string): Promise<ConversationStore> {
    const store = this.session.requireStore();
    const campaigns = this.session.requireCampaigns();
    let open = this.stores.get(store);
    if (!open) this.stores.set(store, (open = new Map()));
    let found = open.get(campaignId);
    if (!found) {
      found = campaigns
        .campaignDir(campaignId, 'messages')
        .then((dir) =>
          ConversationStore.open(store, dir, (m) => this.logger.warn(`messages: ${m}`)),
        );
      // A campaign that could not be read is tried again next time.
      found.catch(() => open.delete(campaignId));
      open.set(campaignId, found);
    }
    return found;
  }

  async list(campaignId: string): Promise<Conversation[]> {
    return (await this.of(campaignId)).list();
  }

  async send(
    campaignId: string,
    input: Parameters<ConversationStore['send']>[0],
  ): Promise<{ conversation: Conversation; message: Message }> {
    const { conversation, message, created } = await (await this.of(campaignId)).send(input);
    // A conversation this message started is told of first, so a page has it to add to.
    if (created) this.emit(campaignId, { kind: 'conversation', conversation, before: [] });
    this.emit(campaignId, { kind: 'message', conversation, message });
    return { conversation, message };
  }

  async start(
    campaignId: string,
    input: Parameters<ConversationStore['start']>[0],
  ): Promise<Conversation> {
    const { conversation, message } = await (await this.of(campaignId)).start(input);
    this.emit(campaignId, { kind: 'conversation', conversation, before: [] });
    if (message) this.emit(campaignId, { kind: 'message', conversation, message });
    return conversation;
  }

  async edit(
    campaignId: string,
    id: string,
    by: Speaker,
    change: Parameters<ConversationStore['edit']>[2],
  ): Promise<Conversation> {
    const { conversation, before, changed } = await (
      await this.of(campaignId)
    ).edit(id, by, change);
    if (changed) this.emit(campaignId, { kind: 'conversation', conversation, before });
    return conversation;
  }

  /** An item taken or taken back (ADR 0103): told to everyone as the message, changed. */
  async handItem(
    campaignId: string,
    id: string,
    messageId: string,
    by: Speaker,
    action: 'take' | 'return',
    characterId?: string,
  ): Promise<Conversation> {
    const { conversation, message } = await (
      await this.of(campaignId)
    ).handItem(id, messageId, by, action, characterId);
    this.emit(campaignId, { kind: 'changed', conversation, message });
    return conversation;
  }

  async read(campaignId: string, id: string, who: Speaker, upTo: string): Promise<void> {
    const conversation = await (await this.of(campaignId)).read(id, who, upTo);
    if (conversation) this.emit(campaignId, { kind: 'read', conversation, who, upTo });
  }

  private emit(campaignId: string, change: TalkChange): void {
    for (const listener of this.listeners) {
      try {
        listener(campaignId, change);
      } catch (err) {
        this.logger.warn(`messages: a listener failed: ${String(err)}`);
      }
    }
  }
}
