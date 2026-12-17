import { readdir, stat } from 'node:fs/promises';
import { ulid } from 'ulid';
import {
  CAMPAIGN_CONVERSATIONS_MAX,
  CONVERSATION_MEMBERS_MAX,
  CONVERSATION_SCHEMA_VERSION,
  CONVERSATION_TITLE_MAX,
  Conversation,
  ConversationEnvelope,
  errorMessage,
  MESSAGE_TEXT_MAX,
  nowIso,
  PC_GROUPS_MAX,
  readConversation,
  isApart,
  joinedMessage,
  MessageAttachmentFile,
  storedMessage,
  type Message,
  type MessageAttachment,
  type Speaker,
  type UnreadMessage,
} from '@trifold/schema';

import {
  messageTextProblem,
  returnProblem,
  takeProblem,
  withItemReturned,
  withItemTaken,
} from '@trifold/rules';
import type { LibraryStore } from '../library/LibraryStore';

/** What stands in a conversation for a message this Trifold could not read. */
export const UNREADABLE_MESSAGE_TEXT =
  'This message could not be read. What it held is kept beside the conversation’s file.';

/** A message id that is safe as a file name, as `SafeId` says. */
const SAFE_ID = /^[0-9A-Za-z_-]{1,64}$/;

/**
 * What a campaign keeps of message attachments and pictures (DESIGN §10 item 79): over it, the
 * oldest are removed down to `MESSAGE_MEDIA_TRIM_TO` of it, sparing each conversation's latest
 * messages (what a page is sent when it connects) and anything under 30 days old.
 */
export const MESSAGE_MEDIA_BUDGET = 256 * 1024 * 1024;
export const MESSAGE_MEDIA_TRIM_TO = 0.8;
export const MESSAGE_MEDIA_KEEP_LATEST = 200;
export const MESSAGE_MEDIA_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/** A message whose attachment `trim` removed, and its conversation as it is now. */
export interface TrimmedMessage {
  conversation: Conversation;
  message: Message;
}

/**
 * A message with its attachment removed to save space (DESIGN §10 item 79), on `day`: an item
 * keeps all but its record copy; anything else becomes its text and a line saying what it held,
 * which every version of Trifold reads.
 */
export function withoutAttachment(m: Message, day: string): Message {
  const a = m.attachment;
  if (!a) return m;
  if (a.kind === 'item') {
    const { record: _record, ...item } = a;
    return { ...m, attachment: item };
  }
  const what =
    a.kind === 'picture'
      ? 'A picture'
      : a.kind === 'handout'
        ? `Handout “${a.title}”`
        : a.kind === 'record'
          ? `“${a.record.displayName || a.record.name}”`
          : 'What this message carried';
  const note = `${what} is no longer kept: removed on ${day} to save space.`;
  const before = m.text ? `${m.text.slice(0, MESSAGE_TEXT_MAX - note.length - 2)}\n\n` : '';
  const { attachment: _attachment, ...rest } = m;
  return { ...rest, text: `${before}${note}` };
}

/** A change a player or the GM asked for that cannot be made; its message is for them. */
export class TalkError extends Error {}

/**
 * What a conversation changed by: a new message, one that changed (an item taken or taken back),
 * its members or name, or a read mark.
 */
export type TalkChange =
  | { kind: 'message'; conversation: Conversation; message: Message }
  | { kind: 'changed'; conversation: Conversation; message: Message }
  | { kind: 'conversation'; conversation: Conversation; before: readonly string[] }
  | { kind: 'read'; conversation: Conversation; who: Speaker; upTo: string };

const unique = (ids: readonly string[]) => [...new Set(ids)];

/**
 * Members are PCs, never `gm`: a card given that id (by a campaign file made to) would otherwise
 * read and write as the GM, as a speaker cannot tell them apart.
 */
function notTheGm(members: readonly string[]): void {
  if (members.includes('gm')) throw new TalkError('A character called “gm” cannot be in messages.');
}

/**
 * One campaign's conversations (ADR 0103): `campaigns/<slug>/messages/<id>.json`, one file a
 * conversation, read once and then kept in memory. Every change goes through here, one after
 * another, and is written through `LibraryStore`'s atomic write before it is handed back. Who may
 * do what is checked here: the GM may do anything; a PC only in its own conversations.
 */
export class ConversationStore {
  private readonly byId = new Map<string, Conversation>();
  /**
   * Messages whose attachment file is written (ADR 0105), as `<conversation>/<message>`: what a
   * message keeps apart never changes once sent, so it is written once.
   */
  private readonly apart = new Set<string>();
  /** The sizes of message files read so far, for `trim`. */
  private readonly sizes = new Map<string, number>();
  /**
   * How many times each conversation changed since this store was read, for a page that
   * reconnects (audit msg-gm#4): only one changed since it was last sent its list is sent again.
   * Memory only; `epoch` tells one reading of the folder from the next.
   */
  private readonly revs = new Map<string, number>();
  readonly epoch = ulid();
  /** Changes, one at a time, in the order they came. */
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly store: LibraryStore,
    /** `campaigns/<slug>/messages`. */
    private readonly dir: string,
  ) {}

  /** Reads every conversation in `dir`; a damaged file is set aside and `warn` told. */
  static async open(
    store: LibraryStore,
    dir: string,
    warn: (message: string) => void = () => undefined,
  ): Promise<ConversationStore> {
    const out = new ConversationStore(store, dir);
    let names: string[] = [];
    try {
      names = await readdir(store.resolvePath(dir));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    for (const name of names.filter((n) => n.endsWith('.json')).sort()) {
      const path = `${dir}/${name}`;
      const envelope = await store.readJsonOrSetAside(
        path,
        ConversationEnvelope,
        'conversation',
        warn,
      );
      if (!envelope || `${envelope.id}.json` !== name) continue;
      const messages = await out.joined(envelope.id, envelope.messages, warn);
      const read = readConversation({ ...envelope, messages }, UNREADABLE_MESSAGE_TEXT);
      if (!read) continue;
      if (read.unread.length) {
        await out.keepUnread(path, read.conversation, read.unread, warn);
      } else if (out.holdsInline(read.conversation)) {
        // Written before attachments were kept apart (ADR 0105): moved out now, files first.
        try {
          await out.write(read.conversation);
        } catch (err) {
          warn(
            `${path}: its attachments could not be moved to their own files: ${errorMessage(err)}`,
          );
        }
      }
      out.byId.set(read.conversation.id, read.conversation);
    }
    return out;
  }

  /**
   * Messages of a conversation that no longer read (audit msg-gm#1): each is kept as it was,
   * beside the conversation as `<id>.json.unread-<time>`, where the unused-media sweep still sees
   * a picture it names, and the conversation is written again with a placeholder in its place.
   */
  private async keepUnread(
    path: string,
    conversation: Conversation,
    unread: readonly UnreadMessage[],
    warn: (message: string) => void,
  ): Promise<void> {
    const aside = `${path}.unread-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    const why = unread.map((u) => u.why).join('; ');
    try {
      await this.store.writeJson(aside, { from: path, messages: unread });
      await this.write(conversation);
      warn(
        `${unread.length} message(s) in ${path} could not be read and were kept as ${aside}: ${why}`,
      );
    } catch (err) {
      warn(
        `${unread.length} message(s) in ${path} could not be read (${why}) or kept aside: ${errorMessage(err)}`,
      );
    }
  }

  list(): Conversation[] {
    return [...this.byId.values()];
  }

  /** How many times a conversation changed since this store was read (`epoch`). */
  revOf(id: string): number {
    return this.revs.get(id) ?? 0;
  }

  get(id: string): Conversation | undefined {
    return this.byId.get(id);
  }

  /** A PC's own conversation with the GM, once either side has written. */
  directOf(pcId: string): Conversation | undefined {
    return this.list().find((c) => c.kind === 'direct' && c.members[0] === pcId);
  }

  /**
   * A message from `from`: to a conversation they are in, or, without `conversationId`, to
   * `pcId`'s own conversation with the GM, started by this message when it has none yet.
   */
  send(input: {
    from: Speaker;
    conversationId?: string;
    pcId?: string;
    /** May be empty when the message carries a picture. */
    text: string;
    attachment?: MessageAttachment;
    deviceLabel?: string;
  }): Promise<{ conversation: Conversation; message: Message; created: boolean }> {
    return this.run(async () => {
      const text = input.attachment && !input.text.trim() ? undefined : checkedText(input.text);
      let c: Conversation | undefined;
      let created = false;
      if (input.conversationId) {
        c = this.byId.get(input.conversationId);
        if (!c) throw new TalkError('That conversation is gone.');
      } else {
        const pcId = input.pcId ?? (input.from === 'gm' ? undefined : input.from);
        if (!pcId) throw new TalkError('Say who the message is for.');
        c = this.directOf(pcId);
        if (!c) {
          c = this.fresh('direct', [pcId], input.from);
          created = true;
        }
      }
      mayWrite(c, input.from);
      const message: Message = {
        id: messageIdAfter(c.messages.at(-1)?.id),
        at: nowIso(),
        from: input.from,
        ...(input.deviceLabel ? { deviceLabel: input.deviceLabel.slice(0, 60) } : {}),
        ...(text !== undefined ? { text } : {}),
        ...(input.attachment ? { attachment: input.attachment } : {}),
      };
      const next: Conversation = {
        ...c,
        messages: [...c.messages, message],
        // What you wrote, you have read.
        read: { ...c.read, [input.from]: message.id },
      };
      await this.save(next);
      return { conversation: next, message, created };
    });
  }

  /**
   * A conversation started by `from` with `members` (PCs). The GM with one PC is that PC's own
   * conversation; anything else is a group, which a player is always in. With `text`, its first
   * message.
   */
  start(input: {
    from: Speaker;
    members: readonly string[];
    title?: string;
    text?: string;
    deviceLabel?: string;
  }): Promise<{ conversation: Conversation; message: Message | null }> {
    return this.run(async () => {
      const members = unique(input.from === 'gm' ? input.members : [input.from, ...input.members]);
      if (!members.length) throw new TalkError('Choose who the conversation is with.');
      notTheGm(members);
      if (members.length > CONVERSATION_MEMBERS_MAX) {
        throw new TalkError(
          `A conversation can have up to ${CONVERSATION_MEMBERS_MAX} characters.`,
        );
      }
      const text = input.text?.trim() ? checkedText(input.text) : null;
      const direct = members.length === 1;
      let c: Conversation =
        (direct ? this.directOf(members[0]!) : undefined) ??
        this.fresh(direct ? 'direct' : 'group', members, input.from);
      const title = input.title?.trim().slice(0, CONVERSATION_TITLE_MAX);
      if (!direct && title) c = { ...c, title };
      let message: Message | null = null;
      if (text) {
        message = {
          id: messageIdAfter(c.messages.at(-1)?.id),
          at: nowIso(),
          from: input.from,
          ...(input.deviceLabel ? { deviceLabel: input.deviceLabel.slice(0, 60) } : {}),
          text,
        };
        c = {
          ...c,
          messages: [...c.messages, message],
          read: { ...c.read, [input.from]: message.id },
        };
      }
      await this.save(c);
      return { conversation: c, message };
    });
  }

  /**
   * A group's name or members changed. The GM may rename it and set its members; the player
   * who started it may add members while still in it (a starter the GM took out is not let
   * back in by their own hand).
   */
  edit(
    id: string,
    by: Speaker,
    change: { title?: string | null; members?: readonly string[] },
  ): Promise<{ conversation: Conversation; before: readonly string[]; changed: boolean }> {
    return this.run(async () => {
      const c = this.byId.get(id);
      if (!c) throw new TalkError('That conversation is gone.');
      if (c.kind !== 'group') throw new TalkError('Only a group can change its name or members.');
      mayWrite(c, by);
      const gm = by === 'gm';
      if (!gm && (c.startedBy !== by || change.title !== undefined)) {
        throw new TalkError('Only your GM can change this conversation.');
      }
      let next = c;
      if (change.title !== undefined) {
        const title = change.title?.trim().slice(0, CONVERSATION_TITLE_MAX);
        const { title: _old, ...rest } = next;
        next = title ? { ...rest, title } : rest;
      }
      if (change.members) {
        const members = unique(gm ? change.members : [...c.members, ...change.members]);
        if (!members.length) throw new TalkError('A conversation needs someone in it.');
        notTheGm(members);
        if (members.length > CONVERSATION_MEMBERS_MAX) {
          throw new TalkError(
            `A conversation can have up to ${CONVERSATION_MEMBERS_MAX} characters.`,
          );
        }
        // A member taken out keeps no read mark.
        const read = Object.fromEntries(
          Object.entries(next.read).filter(([who]) => who === 'gm' || members.includes(who)),
        );
        next = { ...next, members, read };
      }
      // The same name and members again: nothing to write, and nothing to send anyone.
      const same =
        next.title === c.title &&
        next.members.length === c.members.length &&
        next.members.every((m, i) => m === c.members[i]);
      if (same) return { conversation: c, before: c.members, changed: false };
      await this.save(next);
      return { conversation: next, before: c.members, changed: true };
    });
  }

  /**
   * `who` has read up to a message. A mark only moves forward, to a message that is there;
   * anything else changes nothing and gives null.
   */
  read(id: string, who: Speaker, upTo: string): Promise<Conversation | null> {
    return this.run(async () => {
      const c = this.byId.get(id);
      if (!c) return null;
      if (who !== 'gm' && !c.members.includes(who)) return null;
      if (!c.messages.some((m) => m.id === upTo)) return null;
      const mark = c.read[who];
      if (mark && mark >= upTo) return null;
      const next = { ...c, read: { ...c.read, [who]: upTo } };
      await this.save(next);
      return next;
    });
  }

  /**
   * A message's item taken by `by` (anyone in the conversation but its giver), onto
   * `characterId`'s sheet when a player's Trifold says which; or taken back by its giver
   * (ADR 0103). Each item changes once: an item taken or taken back stays so.
   */
  handItem(
    id: string,
    messageId: string,
    by: Speaker,
    action: 'take' | 'return',
    characterId?: string,
  ): Promise<{ conversation: Conversation; message: Message }> {
    return this.run(async () => {
      const c = this.byId.get(id);
      if (!c) throw new TalkError('That conversation is gone.');
      mayWrite(c, by);
      const found = c.messages.find((m) => m.id === messageId);
      if (!found) throw new TalkError('That message is gone.');
      const problem = action === 'take' ? takeProblem(found, by) : returnProblem(found, by);
      if (problem) throw new TalkError(problem);
      const message =
        action === 'take'
          ? withItemTaken(found, by, nowIso(), characterId)
          : withItemReturned(found, nowIso());
      const next: Conversation = {
        ...c,
        messages: c.messages.map((m) => (m.id === messageId ? message : m)),
      };
      await this.save(next);
      return { conversation: next, message };
    });
  }

  /** Messages before `before`, the latest `count` of them, oldest first. */
  /** The `count` messages before `before`, or the latest `count` without it. */
  history(
    id: string,
    before: string | undefined,
    count: number,
  ): { messages: Message[]; more: boolean } {
    const all = this.byId.get(id)?.messages ?? [];
    const older = before === undefined ? all : all.filter((m) => m.id < before);
    const messages = older.slice(-count);
    return { messages, more: older.length > messages.length };
  }

  /** A new conversation, within what a campaign keeps and a PC may start (audit msg-gm#11). */
  private fresh(kind: Conversation['kind'], members: string[], from: Speaker): Conversation {
    if (this.byId.size >= CAMPAIGN_CONVERSATIONS_MAX) {
      throw new TalkError(
        `This campaign has ${CAMPAIGN_CONVERSATIONS_MAX} conversations, the most it keeps.`,
      );
    }
    if (kind === 'group' && from !== 'gm') {
      const started = this.list().filter((c) => c.kind === 'group' && c.startedBy === from);
      if (started.length >= PC_GROUPS_MAX) {
        throw new TalkError(`A character can start up to ${PC_GROUPS_MAX} groups.`);
      }
    }
    return {
      schemaVersion: CONVERSATION_SCHEMA_VERSION,
      id: ulid(),
      kind,
      members,
      startedBy: from,
      createdAt: nowIso(),
      messages: [],
      read: {},
    };
  }

  private async save(c: Conversation): Promise<void> {
    // Checked before it is written (audit msg-gm#1): a value the schema refuses would otherwise
    // be written and only fail when the file is next read, taking the conversation with it.
    const checked = Conversation.safeParse(c);
    if (!checked.success) {
      const issue = checked.error.issues[0];
      throw new Error(
        `A conversation that would not read back was not saved (${issue?.path.join('.')}: ${issue?.message})`,
      );
    }
    await this.write(c);
    this.byId.set(c.id, c);
    this.revs.set(c.id, (this.revs.get(c.id) ?? 0) + 1);
  }

  /**
   * Keeps a campaign's message attachments and pictures within `budget` bytes (ADR 0105, DESIGN
   * §10 item 79): over it, the oldest are removed until they come to `MESSAGE_MEDIA_TRIM_TO` of
   * it. Never an item still offered, a conversation's latest `MESSAGE_MEDIA_KEEP_LATEST`
   * messages, or one younger than `MESSAGE_MEDIA_KEEP_MS`. A removed attachment leaves a line in
   * its message saying so, which every version reads; an item keeps all but its record copy. The
   * conversation is written first, then the files go: a crash between leaves a file nothing names.
   */
  trim(
    budget: number = MESSAGE_MEDIA_BUDGET,
    now: number = Date.now(),
    keepLatest: number = MESSAGE_MEDIA_KEEP_LATEST,
  ): Promise<{ changed: TrimmedMessage[]; removed: number; bytes: number }> {
    return this.run(async () => {
      // Each file once, with the messages that use it: a GM may send one picture twice.
      const users = new Map<string, number>();
      const cuttable: Array<{ conversationId: string; message: Message; files: string[] }> = [];
      for (const c of this.byId.values()) {
        const latest = new Set(c.messages.slice(-keepLatest).map((m) => m.id));
        for (const m of c.messages) {
          const files = this.filesOf(c.id, m);
          if (!files.length) continue;
          for (const f of files) users.set(f, (users.get(f) ?? 0) + 1);
          if (latest.has(m.id) || now - Date.parse(m.at) < MESSAGE_MEDIA_KEEP_MS) continue;
          if (m.attachment?.kind === 'item' && m.attachment.state === 'offered') continue;
          cuttable.push({ conversationId: c.id, message: m, files });
        }
      }
      let total = 0;
      for (const f of users.keys()) total += await this.sizeOf(f);
      const out = { changed: [] as TrimmedMessage[], removed: 0, bytes: 0 };
      if (total <= budget) return out;
      cuttable.sort((a, b) => a.message.at.localeCompare(b.message.at));
      const target = budget * MESSAGE_MEDIA_TRIM_TO;
      const cut = new Map<string, Set<string>>();
      const unused: string[] = [];
      // Messages that share a file are cut together, or not at all: one alone would lose what it
      // shows and free nothing.
      let pending: typeof cuttable = [];
      for (const one of cuttable) {
        if (total <= target) break;
        pending.push(one);
        let freed = false;
        for (const f of one.files) {
          const left = users.get(f)! - 1;
          users.set(f, left);
          if (left) continue;
          freed = true;
          unused.push(f);
          total -= await this.sizeOf(f);
          out.bytes += await this.sizeOf(f);
        }
        if (!freed) continue;
        for (const { conversationId, message } of pending) {
          cut.set(conversationId, (cut.get(conversationId) ?? new Set()).add(message.id));
        }
        pending = [];
      }
      const day = new Date(now).toISOString().slice(0, 10);
      for (const [conversationId, ids] of cut) {
        const c = this.byId.get(conversationId);
        if (!c) continue;
        const next: Conversation = {
          ...c,
          messages: c.messages.map((m) => (ids.has(m.id) ? withoutAttachment(m, day) : m)),
        };
        await this.save(next);
        for (const message of next.messages) {
          if (!ids.has(message.id)) continue;
          this.apart.delete(`${conversationId}/${message.id}`);
          out.removed += 1;
          out.changed.push({ conversation: next, message });
        }
      }
      // Only once every conversation that named them is saved without them.
      for (const f of unused) {
        await this.store.removeFile(f).catch(() => undefined);
        this.sizes.delete(f);
      }
      return out;
    });
  }

  /** The files a message's attachment is kept in: its own file, and its pictures. */
  private filesOf(conversationId: string, m: Message): string[] {
    const a = m.attachment;
    if (!a) return [];
    const files: string[] = [];
    if (storedMessage(m).file) files.push(this.attachmentFile(conversationId, m.id));
    const pictures =
      a.kind === 'picture' ? [a.path] : a.kind === 'handout' ? a.pictures.map((p) => p.path) : [];
    for (const path of pictures) {
      if (path?.startsWith('messages/'))
        files.push(`${this.dir}/${path.slice('messages/'.length)}`);
    }
    return files;
  }

  /** A file's size, read once: what a message keeps apart never changes. Gone is none. */
  private async sizeOf(path: string): Promise<number> {
    const known = this.sizes.get(path);
    if (known !== undefined) return known;
    const bytes = (await stat(this.store.resolvePath(path)).catch(() => null))?.size ?? 0;
    this.sizes.set(path, bytes);
    return bytes;
  }

  /**
   * Writes a conversation (ADR 0105): each message's attachment file first, once, then the
   * conversation with what it keeps inline. A crash in between leaves a file nothing names yet,
   * never a message naming a file that is not there.
   */
  private async write(c: Conversation): Promise<void> {
    const stored: unknown[] = [];
    for (const m of c.messages) {
      const split = storedMessage(m);
      if (split.file) {
        const key = `${c.id}/${m.id}`;
        if (!this.apart.has(key)) {
          await this.store.writeJson(this.attachmentFile(c.id, m.id), split.file);
          this.apart.add(key);
        }
      }
      stored.push(split.stored);
    }
    await this.store.writeJson(`${this.dir}/${c.id}.json`, { ...c, messages: stored });
  }

  /** Whether a conversation holds an attachment not yet in its own file. */
  private holdsInline(c: Conversation): boolean {
    return c.messages.some((m) => storedMessage(m).file && !this.apart.has(`${c.id}/${m.id}`));
  }

  /** `messages/attachments/<conversation>/<message>.json`, in this store's terms. */
  private attachmentFile(conversationId: string, messageId: string): string {
    return `${this.dir}/attachments/${conversationId}/${messageId}.json`;
  }

  /**
   * A conversation file's messages with what each keeps apart read back in (ADR 0105). One whose
   * file cannot be read is left as it is stored, for `readConversation` to keep aside as a
   * message that does not read; an item's record copy is only dropped.
   */
  private async joined(
    conversationId: string,
    raw: unknown,
    warn: (message: string) => void,
  ): Promise<unknown> {
    if (!Array.isArray(raw)) return raw;
    const out: unknown[] = [];
    for (const m of raw) {
      const id = (m as { id?: unknown } | null)?.id;
      if (!isApart(m) || typeof id !== 'string' || !SAFE_ID.test(id)) {
        out.push(m);
        continue;
      }
      const path = this.attachmentFile(conversationId, id);
      try {
        const file = await this.store.readJson(path, MessageAttachmentFile, 'messageAttachment');
        this.apart.add(`${conversationId}/${id}`);
        out.push(joinedMessage(m, file));
      } catch (err) {
        warn(`${path} could not be read: ${errorMessage(err)}`);
        out.push(joinedMessage(m, null));
      }
    }
    return out;
  }

  private run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.catch(() => undefined);
    return result;
  }
}

function checkedText(text: string): string {
  const problem = messageTextProblem(text, MESSAGE_TEXT_MAX);
  if (problem) throw new TalkError(problem);
  return text.trim();
}

function mayWrite(c: Conversation, from: Speaker): void {
  if (from !== 'gm' && !c.members.includes(from)) {
    throw new TalkError('That conversation isn’t yours.');
  }
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * A new message's id, always above the conversation's last: pages order messages and count them
 * unread by id, and a plain ulid() is not ordered within a millisecond, nor after the computer's
 * clock is set back. When a fresh id is not above the last, the last's random part goes up one.
 */
export function messageIdAfter(last: string | undefined): string {
  const fresh = ulid();
  if (!last || fresh > last) return fresh;
  const chars = last.split('');
  for (let i = chars.length - 1; i >= 10; i -= 1) {
    const v = CROCKFORD.indexOf(chars[i]!);
    if (v < CROCKFORD.length - 1) {
      chars[i] = CROCKFORD[v + 1]!;
      return chars.join('');
    }
    chars[i] = '0';
  }
  return fresh;
}
