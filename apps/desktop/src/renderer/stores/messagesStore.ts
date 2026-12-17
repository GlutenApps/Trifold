import { create } from 'zustand';
import type { MessagePictureFile } from '@trifold/api';
import { applyTalk, markTalkRead, type SharedRoll, type TableConversation } from '@trifold/rules';
import { errorMessage } from '@trifold/schema';
import { useCampaignStore } from './campaignStore';
import { summonable, type Summonable } from './summonable';
import type { PendingItem } from '../../playerUi/Messages';

/**
 * The GM's messages (ADR 0103): the open campaign's conversations, as main keeps them, and every
 * change main hears of, from this console or a player's device. The GM reads as `gm`.
 */
interface MessagesState extends Summonable {
  campaignId: string | null;
  list: TableConversation[];
  error: string | null;
  clearError(): void;
  load(campaignId: string | null): Promise<void>;
  send(input: {
    conversationId?: string;
    text: string;
    picture?: MessagePictureFile;
    roll?: string;
    sharedRoll?: SharedRoll & { by?: string };
    recordId?: string;
    noteId?: string;
    item?: { recordId?: string; name?: string; quantity: number };
  }): Promise<void>;
  /** The GM takes an item a player gave, or takes back one the GM gave (ADR 0103). */
  handItem(conversationId: string, messageId: string, action: 'take' | 'return'): Promise<void>;
  /**
   * An item from a sheet's inventory on its way into a conversation (ADR 0103, a player's
   * console): `give` opens Messages to pick one, as `share` does for a roll.
   */
  giving: PendingItem | null;
  give(item: PendingItem): void;
  givingTaken(): void;
  cancelGiving(): void;
  /**
   * A roll from the roll log on its way into a conversation (ADR 0103), in either console:
   * `share` opens Messages to pick one, `shareTaken` and `cancelShare` let it go.
   */
  sharing: (SharedRoll & { by?: string }) | null;
  share(roll: SharedRoll & { by?: string }): void;
  shareTaken(): void;
  cancelShare(): void;
  start(input: { members: string[]; title: string; text: string }): Promise<void>;
  edit(
    conversationId: string,
    change: { title?: string | null; members?: string[] },
  ): Promise<void>;
  read(conversationId: string, upTo: string): void;
  more(conversationId: string, before: string): Promise<void>;
  /** A conversation main changed, with the message that changed it when there is one. */
  receive(campaignId: string, conversation: TableConversation): void;
}

export const useMessagesStore = create<MessagesState>((set, get) => {
  const upsert = (conversation: TableConversation) =>
    set((s) => ({
      list: applyTalk({ party: [], list: s.list }, { type: 'conversation', conversation }).list,
    }));
  /**
   * Runs a change and puts main's answer in the list; a refusal is shown, and rethrown so the
   * composer keeps its text. An answer that comes after another campaign opened is not this
   * list's: the next load reads it from that campaign.
   */
  const attempt = async (run: () => Promise<TableConversation>) => {
    const asked = get().campaignId;
    try {
      const conversation = await run();
      if (get().campaignId !== asked) return;
      upsert(conversation);
      set({ error: null });
    } catch (err) {
      if (get().campaignId === asked) set({ error: errorMessage(err) });
      throw err;
    }
  };
  return {
    campaignId: null,
    list: [],
    error: null,
    sharing: null,
    share(roll) {
      set({ sharing: roll, giving: null });
      get().summon();
    },
    giving: null,
    give(item) {
      set({ giving: item, sharing: null });
      get().summon();
    },
    givingTaken: () => set({ giving: null }),
    cancelGiving: () => set({ giving: null }),
    shareTaken: () => set({ sharing: null }),
    cancelShare: () => set({ sharing: null }),
    clearError: () => set({ error: null }),
    async load(campaignId) {
      // What waited to go into a conversation was the last campaign's.
      set({ campaignId, list: [], error: null, sharing: null, giving: null });
      if (!campaignId) return;
      try {
        const list = await window.trifold.messages.list();
        if (get().campaignId === campaignId) set({ list });
      } catch (err) {
        if (get().campaignId === campaignId) set({ error: errorMessage(err) });
      }
    },
    send: (input) => attempt(() => window.trifold.messages.send(input)),
    handItem: (conversationId, messageId, action) =>
      attempt(() => window.trifold.messages.handItem(conversationId, messageId, action)),
    start: (input) =>
      attempt(() =>
        window.trifold.messages.start({
          members: input.members,
          ...(input.title ? { title: input.title } : {}),
          ...(input.text ? { text: input.text } : {}),
        }),
      ),
    edit: (conversationId, change) =>
      attempt(() => window.trifold.messages.edit(conversationId, change)),
    read(conversationId, upTo) {
      set((s) => ({
        list: markTalkRead({ party: [], list: s.list }, conversationId, 'gm', upTo).list,
      }));
      const asked = get().campaignId;
      // Said, not swallowed (audit msg-gm#14): the mark would come back on the next reload.
      void window.trifold.messages.read(conversationId, upTo).catch((err: unknown) => {
        if (get().campaignId === asked) {
          set({ error: `Could not mark the conversation read: ${errorMessage(err)}` });
        }
      });
    },
    async more(conversationId, before) {
      const asked = get().campaignId;
      try {
        const { messages, more } = await window.trifold.messages.history(conversationId, before);
        if (get().campaignId !== asked) return;
        set((s) => ({
          list: applyTalk(
            { party: [], list: s.list },
            { type: 'messageHistory', conversationId, messages, more },
          ).list,
        }));
      } catch (err) {
        if (get().campaignId === asked) set({ error: errorMessage(err) });
      }
    },
    receive(campaignId, conversation) {
      if (campaignId === get().campaignId) upsert(conversation);
    },
    ...summonable(set, 'messages'),
  };
});

/** Keeps the store on the open campaign and hears every change main makes (AppShell). */
export function installMessagesFeed(): () => void {
  let campaignId = useCampaignStore.getState().current?.campaign.id ?? null;
  void useMessagesStore.getState().load(campaignId);
  const offCampaign = useCampaignStore.subscribe((s) => {
    const id = s.current?.campaign.id ?? null;
    if (id === campaignId) return;
    campaignId = id;
    void useMessagesStore.getState().load(id);
  });
  const offEvent = window.trifold.on('messages', (event) =>
    useMessagesStore.getState().receive(event.campaignId, event.conversation),
  );
  return () => {
    offCampaign();
    offEvent();
  };
}
