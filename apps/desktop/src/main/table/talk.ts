import type { ClientMessage, ServerMessage } from '@trifold/api';
import {
  TALK_RECENT,
  TALK_SENDS,
  TALK_WINDOW_MS,
  conversationsOf,
  latestFirst,
  latestWithin,
  messagesBytes,
  TALK_RECORD_BYTES,
  PICTURE_BUDGET_BYTES,
  PICTURE_BUDGET_MS,
  recordBytes,
  TALK_SEND_BYTES,
  tableConversation,
  type TalkMember,
  pageMessage,
  PICTURE_BYTES,
  PICTURE_TYPES,
  pictureTypeOf,
  messageRecord,
  messageRoll,
  rollForTable,
  type TableRoll,
} from '@trifold/rules';
import type { Conversation, MessageAttachment, MessageItem } from '@trifold/schema';
import type { Logger } from '../log';
import { TalkError, type TalkChange } from '../messages/conversations';
import type { TalkService } from '../messages/service';
import type { Client } from './client';
import { Pace } from './pace';
import { ulid } from 'ulid';

/** How many of a device's sends the table remembers, and for how long (audit msg-gm#9). */
export const SENT_REMEMBERED = 100;
/** Devices whose last list the table remembers, for a reconnect (audit msg-gm#4). */
const RESUMES_KEPT = 200;
export const SENT_REMEMBERED_MS = 10 * 60_000;

type TalkMessage = Extract<
  ClientMessage,
  {
    type:
      | 'messageSend'
      | 'messageRead'
      | 'conversationStart'
      | 'conversationAdd'
      | 'messageHistory'
      | 'messageItem';
  }
>;

export interface TableTalkHost {
  talk: TalkService | undefined;
  campaignId(): string | null;
  clients(): Iterable<Client>;
  /** The PCs the client's device holds now. */
  held(client: Client): string[];
  /** The campaign's PCs, for a player to name and to add to a group. */
  party(): TalkMember[];
  /** The campaign's other PCs, by name, for old conversations (audit msg-player#14). */
  otherPcs?(): TalkMember[];
  /** The player's character a PC's card is for (ADR 0093), when the card has learned it. */
  characterOf(pcId: string): string | undefined;
  send(client: Client, msg: ServerMessage): void;
  /** Refuses what the page sent; `clientId` names a message that carried one. */
  reject(client: Client, message: string, clientId?: string): void;
  labelOf(client: Client): string;
  /**
   * Keeps a picture's bytes in the campaign's `messages/pictures/` and gives back the path the
   * message names it by; `forget` takes one away again when its message was not kept.
   */
  pictures: {
    keep(bytes: Buffer, ext: string): Promise<string>;
    forget(path: string): Promise<void>;
  };
  /** A table roll this client's device made (ADR 0059), from the table's own record of them. */
  tableRoll(client: Client, id: string): TableRoll | undefined;
  logger: Logger;
}

/**
 * Messages at the table (ADR 0103): what each page is sent of the campaign's conversations, and
 * what a player sends, checked here and kept by `TalkService`. A page gets the conversations of
 * the PCs its device holds, and nothing of any other. Each page is sent the whole list when what
 * it holds changes, and every change after that as it happens.
 */
/** What a page is told when the table could not do what it asked, by what it asked. */
const NOT_DONE = {
  messageRead:
    'Could not mark the conversation read. It will be tried again when you next open it.',
  messageSend: 'Your message was not kept. Try again.',
  conversationStart: 'The conversation was not started. Try again.',
  conversationAdd: 'Nobody was added to the conversation. Try again.',
  messageItem: 'The item was not handed over. Try again.',
} as const;

/** The least time between two read marks kept for one device, conversation and PC. */
const READ_MS = 1_000;

export class TableTalk {
  /** What each page was last sent the list for: the PCs it held and the party's names. */
  private sentFor = new WeakMap<Client, string>();
  /**
   * The last list each device was sent, by device: its `resume` and how many times each of its
   * conversations had changed, so a page that reconnects is sent only what changed since.
   */
  private resumes = new Map<
    string,
    { token: string; epoch: string; campaignId: string; held: string; revs: Map<string, number> }
  >();
  /** The party each page was last sent, with its list or alone (`talkParty`). */
  private partyFor = new WeakMap<Client, string>();
  /** Each device's recent sends, for `TALK_SENDS` in `TALK_WINDOW_MS`. */
  private sends = new Map<string, number[]>();
  /** Each device's message pictures, when and how large, for `PICTURE_BUDGET_BYTES`. */
  private pictureBytes = new Map<string, Array<{ at: number; bytes: number }>>();
  /**
   * Each device's recent sends by the `clientId` its page gave them (audit msg-gm#9): whether
   * each was kept, settled once the table is done with it. A page whose answer was lost sends the
   * same message again under the same id, and is answered without a second copy being kept.
   */
  private sent = new Map<string, Map<string, { at: number; kept: Promise<boolean> }>>();
  /** Older messages: a page scrolling back asks now and then, never many times a second. */
  private history = new Pace(5, 1_000);
  /**
   * Read marks being paced (audit msg-gm#15), by device, conversation and PC: one is kept at
   * once, and the latest that came in the next READ_MS after it.
   */
  private reads = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; next?: { client: Client; msg: TalkMessage } }
  >();
  /** Each device's last send still being done, for the next to wait on, by device id. */
  private inOrder = new Map<string, Promise<void>>();
  /**
   * Pages whose list is being read: changes for them wait here and go right after the list, so a
   * message kept while the list was read is not sent first, to a page without its conversation.
   * `token` is the newest read; an older one finishing leaves the waiting changes to it.
   */
  private reading = new WeakMap<Client, { token: object; waiting: ServerMessage[] }>();
  private stopListening: (() => void) | null = null;

  constructor(private readonly host: TableTalkHost) {
    this.stopListening = host.talk?.listen((id, change) => this.changed(id, change)) ?? null;
  }

  dispose(): void {
    this.stopListening?.();
    this.stopListening = null;
    this.clearReads();
  }

  clear(): void {
    this.sends.clear();
    this.sent.clear();
    this.pictureBytes.clear();
    this.resumes.clear();
    this.history.clear();
    this.clearReads();
  }

  private clearReads(): void {
    for (const r of this.reads.values()) clearTimeout(r.timer);
    this.reads.clear();
  }

  /**
   * A read mark, at most one a READ_MS for each device, conversation and PC (audit msg-gm#15):
   * each one kept rewrites the conversation and goes to all its members. One that comes sooner
   * waits, and only the latest of those is kept.
   */
  private paced(client: Client, msg: Extract<TalkMessage, { type: 'messageRead' }>): boolean {
    const key = `${client.deviceId}\n${msg.conversationId}\n${msg.as}`;
    const pending = this.reads.get(key);
    if (pending) {
      pending.next = { client, msg };
      return true;
    }
    const entry: {
      timer: ReturnType<typeof setTimeout>;
      next?: { client: Client; msg: TalkMessage };
    } = {
      timer: setTimeout(() => {
        this.reads.delete(key);
        if (entry.next) void this.receive(entry.next.client, entry.next.msg);
      }, READ_MS),
    };
    this.reads.set(key, entry);
    return false;
  }

  /**
   * Sends the page its conversations when what it holds changed since. A change to the party
   * alone (a PC renamed, or offered or not) goes as `talkParty` to a page that said `accepts` in
   * its hello, and so knows it; an older page gets its whole list again (audit msg-gm#5).
   */
  sync(client: Client): void {
    const talk = this.host.talk;
    const campaignId = this.host.campaignId();
    if (!talk || !campaignId || !client.deviceId) return;
    const held = this.host.held(client);
    const party = this.host.party();
    const others = this.host.otherPcs?.() ?? [];
    const partyKey = JSON.stringify([party, others]);
    const key = client.accepts ? JSON.stringify(held) : JSON.stringify([held, party]);
    if (this.sentFor.get(client) === key) {
      if (this.partyFor.get(client) === partyKey) return;
      this.partyFor.set(client, partyKey);
      // With every other PC's name: one that just left the party is still named (msg-player#14).
      return this.deliver(client, {
        type: 'talkParty',
        party,
        ...(others.length ? { names: others } : {}),
      });
    }
    this.sentFor.set(client, key);
    this.partyFor.set(client, partyKey);
    void this.sendList(client, campaignId, held, party);
  }

  /** Sends the page its whole list again, as soon as it can. */
  private resend(client: Client): void {
    this.sentFor.delete(client);
    this.sync(client);
  }

  private async sendList(
    client: Client,
    campaignId: string,
    held: string[],
    party: TalkMember[],
  ): Promise<void> {
    const token = {};
    this.reading.set(client, { token, waiting: this.reading.get(client)?.waiting ?? [] });
    try {
      const store = await this.host.talk?.of(campaignId);
      if (!store || this.host.campaignId() !== campaignId) return;
      const mine = latestFirst(conversationsOf(store.list(), held));
      // A page that reconnected with the last list's `resume` is sent only what changed since
      // (audit msg-gm#4), when the table still knows that list: the same reading of the
      // campaign's messages, and the same PCs held. Its first list on this socket only.
      const asked = client.talkResume;
      delete client.talkResume;
      const heldKey = JSON.stringify(held);
      const was = asked && client.deviceId ? this.resumes.get(client.deviceId) : undefined;
      const resuming =
        !!was &&
        was.token === asked &&
        was.epoch === store.epoch &&
        was.campaignId === campaignId &&
        was.held === heldKey;
      const changed = resuming
        ? mine.filter((c) => was.revs.get(c.id) !== store.revOf(c.id))
        : mine;
      // One budget across the list: it goes as one message, which a player's Trifold must take.
      let left = TALK_SEND_BYTES;
      const list = changed.map((c) => {
        const sent = tableConversation(c, held, Math.max(0, left), client.accepts);
        left -= messagesBytes(sent.messages);
        return sent;
      });
      const resume = ulid();
      if (client.deviceId) {
        this.resumes.delete(client.deviceId);
        this.resumes.set(client.deviceId, {
          token: resume,
          epoch: store.epoch,
          campaignId,
          held: heldKey,
          revs: new Map(mine.map((c) => [c.id, store.revOf(c.id)])),
        });
        if (this.resumes.size > RESUMES_KEPT) {
          this.resumes.delete(this.resumes.keys().next().value!);
        }
      }
      // Which list a page was sent and how large, for a problem report (audit msg-gm#16).
      const bytes = TALK_SEND_BYTES - left;
      if (bytes > TALK_SEND_BYTES / 4) {
        this.host.logger.info(
          `table server: ${this.host.labelOf(client)} was sent ${list.length} of ${mine.length} conversations (${resuming ? 'changed since it was last here' : 'in full'}), ${Math.round(bytes / 1024)} KiB of messages`,
        );
      }
      // Names for PCs the conversations name that the party does not (audit msg-player#14).
      const inParty = new Set(party.map((p) => p.id));
      const named = new Set<string>();
      for (const c of mine) {
        for (const id of [...c.members, c.startedBy, ...c.messages.map((m) => m.from)]) {
          if (!inParty.has(id)) named.add(id);
        }
      }
      const others = (this.host.otherPcs?.() ?? []).filter((p) => named.has(p.id));
      const names = others.length ? { names: others } : {};
      if (resuming) {
        const sentIds = new Set(changed.map((c) => c.id));
        const keep = mine.filter((c) => !sentIds.has(c.id)).map((c) => c.id);
        this.host.send(client, {
          type: 'conversationsResume',
          party,
          list,
          keep,
          resume,
          ...names,
        });
      } else {
        this.host.send(client, { type: 'conversations', party, list, resume, ...names });
      }
    } catch (err) {
      this.sentFor.delete(client);
      this.host.logger.warn(`table server: could not read messages (${String(err)})`);
    } finally {
      const now = this.reading.get(client);
      if (now?.token === token) {
        this.reading.delete(client);
        for (const msg of now.waiting) this.host.send(client, msg);
      }
    }
  }

  /** A change for a page, now or, while its list is being read, right after it. */
  private deliver(client: Client, msg: ServerMessage): void {
    const read = this.reading.get(client);
    if (read) read.waiting.push(msg);
    else this.host.send(client, msg);
  }

  /**
   * A change the GM or a player made: to every page holding one of its members. A read mark goes
   * only to the reader's own pages, as a page shows no other read marks; the GM's goes to none.
   */
  private changed(campaignId: string, change: TalkChange): void {
    if (campaignId !== this.host.campaignId()) return;
    const c = change.conversation;
    for (const client of this.host.clients()) {
      if (!client.deviceId) continue;
      const held = this.host.held(client);
      if (change.kind === 'read') {
        if (change.who !== 'gm' && held.includes(change.who)) {
          this.deliver(client, {
            type: 'conversationRead',
            conversationId: c.id,
            reader: change.who,
            upTo: change.upTo,
          });
        }
        continue;
      }
      const member = c.members.some((m) => held.includes(m));
      if (change.kind === 'message' || change.kind === 'changed') {
        if (member) {
          this.deliver(client, {
            type: 'messageNew',
            conversationId: c.id,
            message: pageMessage(change.message, client.accepts),
          });
        }
      } else if (change.kind === 'conversation') {
        const was = change.before.some((m) => held.includes(m));
        // A page that lost the conversation gets its list again, without it.
        if (was && !member) this.resend(client);
        else if (member) this.sendOne(client, c, held);
      }
    }
  }

  private sendOne(client: Client, c: Conversation, held: string[]): void {
    this.deliver(client, {
      type: 'conversation',
      conversation: tableConversation(c, held, undefined, client.accepts),
    });
  }

  /**
   * A player's message, read mark, new group, added members, history request, or an item taken
   * or taken back.
   */
  receive(client: Client, msg: TalkMessage): Promise<void> {
    const deviceId = client.deviceId;
    if (!deviceId || msg.type === 'messageHistory') return this.handle(client, msg);
    // One device's sends are kept in the order they came (audit msg-gm#10): text sent just after
    // a picture waits for the picture, rather than being kept above it.
    const run = (this.inOrder.get(deviceId) ?? Promise.resolve()).then(() =>
      this.handle(client, msg),
    );
    const tail = run.catch(() => undefined);
    this.inOrder.set(deviceId, tail);
    void tail.then(() => {
      if (this.inOrder.get(deviceId) === tail) this.inOrder.delete(deviceId);
    });
    return run;
  }

  private async handle(client: Client, msg: TalkMessage): Promise<void> {
    const talk = this.host.talk;
    const campaignId = this.host.campaignId();
    if (!talk || !campaignId || !client.deviceId) {
      // A send that names itself waits for its answer (audit msg-gm#8): it gets one.
      if (msg.type === 'messageSend' && msg.clientId) {
        this.host.reject(client, 'Messages are not open at this table.', msg.clientId);
      }
      return;
    }
    const held = this.host.held(client);
    if (msg.type === 'messageHistory') {
      if (!this.history.allow(client.deviceId)) return;
      let store: Awaited<ReturnType<typeof talk.of>>;
      try {
        store = await talk.of(campaignId);
      } catch (err) {
        // A conversation from a newer Trifold, or a folder that cannot be read: the page is told.
        this.host.logger.warn(`table server: could not read older messages (${String(err)})`);
        return this.host.reject(client, 'Older messages could not be read.');
      }
      const c = store.get(msg.conversationId);
      if (!c || !c.members.some((m) => held.includes(m))) return;
      const page = store.history(msg.conversationId, msg.before, TALK_RECENT);
      const messages = latestWithin(
        page.messages.map((m) => pageMessage(m, client.accepts)),
        TALK_SEND_BYTES,
        true,
      );
      this.host.send(client, {
        type: 'messageHistory',
        conversationId: msg.conversationId,
        messages,
        more: page.more || messages.length < page.messages.length,
      });
      return;
    }
    // A send the page named (`confirmsSends`, `confirmsAll`): its answer names it back.
    const sentAs = msg.type === 'messageRead' ? undefined : msg.clientId;
    const reject = (message: string) => this.host.reject(client, message, sentAs);
    // A player never speaks as the GM, even through a card whose id is `gm`.
    if (msg.as === 'gm' || !held.includes(msg.as)) {
      // A read mark asks nothing of the player: one that comes after its character was let go
      // (one paced past Switch character, or sent just before it) is dropped, not refused, so
      // the page shows no error for it.
      if (msg.type === 'messageRead') return;
      return reject('You no longer hold that character.');
    }
    if ('members' in msg) {
      const party = new Set(this.host.party().map((p) => p.id));
      if (!msg.members.every((m) => party.has(m))) {
        return reject('That character is not in this campaign.');
      }
    }
    try {
      switch (msg.type) {
        case 'messageRead':
          if (this.paced(client, msg)) return;
          return await talk.read(campaignId, msg.conversationId, msg.as, msg.upTo);
        case 'messageSend':
          return await this.once(client, sentAs, () =>
            this.keepMessage(talk, client, msg, campaignId, reject),
          );
        case 'conversationStart':
          return await this.once(client, sentAs, async () => {
            await talk.start(campaignId, {
              from: msg.as,
              members: msg.members,
              text: msg.text,
              deviceLabel: this.host.labelOf(client),
              ...(msg.title?.trim() ? { title: msg.title } : {}),
            });
            return true;
          });
        case 'conversationAdd':
          return await this.once(client, sentAs, async () => {
            await talk.edit(campaignId, msg.conversationId, msg.as, { members: msg.members });
            return true;
          });
        case 'messageItem':
          return await this.once(client, sentAs, async () => {
            await talk.handItem(
              campaignId,
              msg.conversationId,
              msg.messageId,
              msg.as,
              msg.action,
              msg.action === 'take' ? this.ownCharacter(msg.as, msg.characterId) : undefined,
            );
            return true;
          });
      }
    } catch (err) {
      if (err instanceof TalkError) return reject(err.message);
      this.host.logger.warn(`table server: ${msg.type} from a page failed (${String(err)})`);
      // Said for what was asked (audit msg-gm#14): opening a thread is not sending a message.
      reject(NOT_DONE[msg.type]);
    }
  }

  /**
   * Does what a page sent, once for its `clientId` (audit msg-gm#9, msg-player#9): the same send
   * again, its answer lost, is answered without being done twice. `act` is true when done, false
   * when it said why not; done, a named send is answered `messageSent`. Paced as sends are.
   */
  private async once(
    client: Client,
    clientId: string | undefined,
    act: () => Promise<boolean>,
  ): Promise<void> {
    const deviceId = client.deviceId!;
    const before = clientId ? this.sentBefore(deviceId, clientId) : undefined;
    if (before && clientId && (await before)) {
      return this.host.send(client, { type: 'messageSent', clientId });
    }
    if (!this.allowSend(deviceId)) return this.slowDown(client, clientId);
    const settle = clientId ? this.sending(deviceId, clientId) : undefined;
    let done = false;
    try {
      done = await act();
    } finally {
      settle?.(done);
    }
    if (done && clientId) this.host.send(client, { type: 'messageSent', clientId });
  }

  /**
   * A player's message, checked and kept: true once it is kept, false when `reject` said why
   * not. A failure to keep it throws.
   */
  private async keepMessage(
    talk: TalkService,
    client: Client,
    msg: Extract<TalkMessage, { type: 'messageSend' }>,
    campaignId: string,
    reject: (message: string) => void,
  ): Promise<boolean> {
    const no = (message: string) => {
      reject(message);
      return false;
    };
    if (msg.conversationId) {
      const c = (await talk.of(campaignId)).get(msg.conversationId);
      if (!c) return no('That conversation is gone.');
      if (!c.members.includes(msg.as)) return no('That character is not in this conversation.');
    }
    if ([msg.picture, msg.roll, msg.sharedRoll, msg.record, msg.item].filter(Boolean).length > 1) {
      return no('A message carries one thing beside its text.');
    }
    const by = this.host.party().find((p) => p.id === msg.as)?.name ?? 'Someone';
    let attachment: MessageAttachment | undefined;
    if (msg.roll) {
      // Made here, as a table roll is (ADR 0059), and shown only in the conversation.
      const made = rollForTable(msg.roll);
      if (!made.ok) return no(made.problem);
      attachment = messageRoll({ ...made.roll, by }, 'table');
    } else if (msg.sharedRoll) {
      // A table roll this device made is shared as the table made it; anything else is the
      // player's own roll, and its card says so.
      const { tableId, ...own } = msg.sharedRoll;
      const table = tableId ? this.host.tableRoll(client, tableId) : undefined;
      attachment = table ? messageRoll(table, 'table') : messageRoll({ ...own, by }, 'private');
    } else if (msg.record) {
      // A record the player can open (ADR 0103), as it is: the message keeps it, and every
      // page in the conversation is sent it again, so it is held to a size.
      if (recordBytes(msg.record) > TALK_RECORD_BYTES) {
        return no('That record is too large to send in a message.');
      }
      attachment = messageRecord(msg.record);
    } else if (msg.item) {
      // An item from the player's sheet (ADR 0103): offered, whatever the page said, and
      // from a row of the sender's own character only.
      attachment = offeredItem(msg.item, this.host.characterOf(msg.as));
    } else if (msg.picture) {
      const bytes = Buffer.from(msg.picture.data, 'base64');
      // Checked as a character picture is (ADR 0101): its first bytes must say what it is.
      if (bytes.length > PICTURE_BYTES || pictureTypeOf(bytes) !== msg.picture.type) {
        return no('That picture can’t be used.');
      }
      if (client.deviceId && !this.allowPicture(client.deviceId, bytes.length)) {
        return no('That is a lot of pictures for now. Send more in a while.');
      }
      const path = await this.host.pictures.keep(bytes, PICTURE_TYPES[msg.picture.type]);
      attachment = {
        kind: 'picture',
        path,
        ...(msg.picture.width ? { width: msg.picture.width } : {}),
        ...(msg.picture.height ? { height: msg.picture.height } : {}),
      };
    }
    try {
      await talk.send(campaignId, {
        from: msg.as,
        text: msg.text,
        ...(attachment ? { attachment } : {}),
        deviceLabel: this.host.labelOf(client),
        ...(msg.conversationId ? { conversationId: msg.conversationId } : { pcId: msg.as }),
      });
    } catch (err) {
      if (attachment?.kind === 'picture' && attachment.path) {
        await this.host.pictures.forget(attachment.path).catch(() => {});
      }
      throw err;
    }
    return true;
  }

  /**
   * The character a page says a PC's item goes onto, when it can be that PC's: a card that knows
   * its character (ADR 0093) settles it, and one that does not leaves it to the player's own
   * Trifold, which acts only for the PC paired with it (`handoffsDue`).
   */
  private ownCharacter(pcId: string, stated: string | undefined): string | undefined {
    const known = this.host.characterOf(pcId);
    return stated && (!known || known === stated) ? stated : undefined;
  }

  /** Whether this device's send `clientId` was kept, while the table remembers it. */
  private sentBefore(deviceId: string, clientId: string): Promise<boolean> | undefined {
    const one = this.sent.get(deviceId)?.get(clientId);
    return one && Date.now() - one.at < SENT_REMEMBERED_MS ? one.kept : undefined;
  }

  /**
   * Notes that this device's send `clientId` is being kept; the function given back says whether
   * it was. A device's last `SENT_REMEMBERED` sends are remembered, for `SENT_REMEMBERED_MS`.
   */
  private sending(deviceId: string, clientId: string): (kept: boolean) => void {
    let settle: (kept: boolean) => void = () => undefined;
    const kept = new Promise<boolean>((resolve) => (settle = resolve));
    const now = Date.now();
    const mine =
      this.sent.get(deviceId) ?? new Map<string, { at: number; kept: Promise<boolean> }>();
    mine.delete(clientId);
    mine.set(clientId, { at: now, kept });
    for (const [id, one] of mine) {
      if (mine.size <= SENT_REMEMBERED && now - one.at < SENT_REMEMBERED_MS) break;
      mine.delete(id);
    }
    this.sent.set(deviceId, mine);
    return settle;
  }

  /** Whether a device may send a picture this large, within its hour's budget (audit msg-gm#11). */
  private allowPicture(deviceId: string, bytes: number): boolean {
    const now = Date.now();
    const recent = (this.pictureBytes.get(deviceId) ?? []).filter(
      (p) => now - p.at < PICTURE_BUDGET_MS,
    );
    const sent = recent.reduce((n, p) => n + p.bytes, 0);
    if (sent + bytes > PICTURE_BUDGET_BYTES) {
      this.pictureBytes.set(deviceId, recent);
      return false;
    }
    recent.push({ at: now, bytes });
    this.pictureBytes.set(deviceId, recent);
    return true;
  }

  private allowSend(deviceId: string): boolean {
    const now = Date.now();
    const recent = (this.sends.get(deviceId) ?? []).filter((t) => now - t < TALK_WINDOW_MS);
    if (recent.length >= TALK_SENDS) {
      this.sends.set(deviceId, recent);
      return false;
    }
    recent.push(now);
    this.sends.set(deviceId, recent);
    return true;
  }

  private slowDown(client: Client, clientId?: string): void {
    this.host.reject(
      client,
      'That is a lot of messages at once. Wait a moment and send again.',
      clientId,
    );
  }
}

/**
 * An item a player gives, as the table keeps it: offered, with nothing of who took it, and no
 * record (a player's item names its record by `ref`). The row it came from stays only when it
 * can be the sender's: not when their card knows another character (`character`).
 */
function offeredItem(item: MessageItem, character: string | undefined): MessageItem {
  const { taken: _taken, returnedAt: _returnedAt, record: _record, from, ...kept } = item;
  const own = from && (!character || from.characterId === character);
  return { ...kept, ...(own ? { from } : {}), state: 'offered' };
}
