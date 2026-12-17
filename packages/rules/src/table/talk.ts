import {
  ACCEPTED_BEFORE_HELLO,
  MESSAGE_ROLL_LABEL_MAX,
  MESSAGE_TEXT_MAX,
  type CompendiumRecord,
  type Conversation,
  type Message,
  type MessageAttachment,
  type MessageRecord,
  type MessageRoll,
  type Speaker,
} from '@trifold/schema';

/**
 * Messages between the GM and the players (ADR 0103), as both sides see them: what the table
 * sends of a conversation, whose unread messages are whose, and what a conversation is called.
 * Pure: the GM's Trifold keeps the conversations, and every page shows them through these.
 */

/** How many of a conversation's latest messages the table sends; older ones on request. */
export const TALK_RECENT = 200;
/**
 * The long edge a player's picture in a message is fitted to (ADR 0103), within `PICTURE_BYTES`
 * like a character picture (ADR 0101), so the message stays inside the socket's limit.
 */
export const TALK_PICTURE_EDGE = 1024;
/**
 * The most the messages of one list, conversation or page of history the table sends may come
 * to, in bytes: half of what a player's Trifold takes in one message (8 MiB), so a campaign with
 * many large records and handouts still reaches it. Older messages wait for `messageHistory`.
 */
export const TALK_SEND_BYTES = 4 * 1024 * 1024;
/** The most a record a player sends in a message may come to, in bytes (the largest SRD's ~21 KB). */
export const TALK_RECORD_BYTES = 64 * 1024;
/**
 * The most a record the GM sends in a message, or gives as an item, may come to (audit
 * msg-gm#11): it rides in every list and resend of its conversation, so it is held to a size too.
 */
export const GM_RECORD_BYTES = 256 * 1024;
/** A player's message pictures, in bytes, one device may send in `PICTURE_BUDGET_MS`. */
export const PICTURE_BUDGET_BYTES = 20 * 1024 * 1024;
export const PICTURE_BUDGET_MS = 60 * 60_000;

/** A device may send this many messages in `TALK_WINDOW_MS`. */
export const TALK_SENDS = 10;
export const TALK_WINDOW_MS = 10_000;

/** A conversation as the table sends it, with its latest messages only. */
export interface TableConversation {
  id: string;
  kind: 'direct' | 'group';
  title?: string;
  members: string[];
  startedBy: Speaker;
  createdAt: string;
  /** The latest `TALK_RECENT`, oldest first. */
  messages: Message[];
  /** Whether older messages are kept. */
  more: boolean;
  /** The last message read, by `gm` and by member PC: a device gets only its own PCs' marks. */
  read: Record<string, string>;
}

/** A PC as a conversation names it. */
export interface TalkMember {
  id: string;
  name: string;
}

/**
 * A stored conversation as a page or the console gets it: its latest messages, and the read
 * marks of `readers` only (all of them when absent). A page's messages keep within `bytes`.
 */
export function tableConversation(
  c: Conversation,
  readers?: readonly string[],
  bytes: number = readers ? TALK_SEND_BYTES : Infinity,
  accepts?: ReadonlySet<string>,
): TableConversation {
  const recent = latestWithin(
    c.messages.slice(-TALK_RECENT).map((m) => (readers ? pageMessage(m, accepts) : m)),
    bytes,
  );
  // A page always gets a conversation's newest message when it is small (audit msg-gm#6), so a
  // conversation past the list's budget still shows what it last said, and sorts by it.
  const newest = c.messages.at(-1);
  if (readers && !recent.length && newest) {
    const page = pageMessage(newest, accepts);
    if (utf8Bytes(JSON.stringify(page)) <= TALK_NEWEST_BYTES) recent.push(page);
  }
  const read = readers
    ? Object.fromEntries(Object.entries(c.read).filter(([who]) => readers.includes(who)))
    : { ...c.read };
  return {
    id: c.id,
    kind: c.kind,
    ...(c.title ? { title: c.title } : {}),
    members: [...c.members],
    startedBy: c.startedBy,
    createdAt: c.createdAt,
    messages: recent,
    more: c.messages.length > recent.length,
    read,
  };
}

/**
 * The largest newest message a page is sent of a conversation past the list's budget: a text
 * message's size. 500 conversations of it come to 2 MiB beside the 4 MiB budget, within the
 * 8 MiB a player's Trifold takes in one message.
 */
export const TALK_NEWEST_BYTES = 4 * 1024;

/**
 * The latest of `messages` (oldest first) that fit in `bytes` as JSON, oldest first; with
 * `atLeastOne`, the latest even when it alone does not fit, so a page of history always moves on.
 */
export function latestWithin(
  messages: readonly Message[],
  bytes: number,
  atLeastOne = false,
): Message[] {
  let used = 0;
  let from = messages.length;
  while (from > 0) {
    const size = utf8Bytes(JSON.stringify(messages[from - 1]));
    if (used + size > bytes && !(atLeastOne && from === messages.length)) break;
    used += size;
    from -= 1;
  }
  return messages.slice(from);
}

/** What `messages` come to as JSON, in bytes. */
export function messagesBytes(messages: readonly Message[]): number {
  return messages.reduce((n, m) => n + utf8Bytes(JSON.stringify(m)), 0);
}

/** A string's length in UTF-8 bytes. */
export function utf8Bytes(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    // A surrogate pair is one 4-byte character: 2 for each half.
    else if (c >= 0xd800 && c <= 0xdfff) n += 2;
    else n += 3;
  }
  return n;
}

/**
 * A message as a page gets it: a picture's file, and a handout's, stay on the GM's Trifold, and
 * the page asks for each by the message (`tablePaths.messagePicture`). An attachment of a kind
 * the page does not show (`accepts`, ADR 0076) goes as a line of text after its own.
 */
export function pageMessage(
  m: Message,
  accepts: ReadonlySet<string> = ACCEPTED_BEFORE_HELLO,
): Message {
  const a = m.attachment;
  if (a && !accepts.has(a.kind)) {
    const { attachment: _attachment, ...rest } = m;
    const line = `${attachmentSummary(a)} (needs a newer Trifold to show)`;
    const before = m.text ? `${m.text.slice(0, MESSAGE_TEXT_MAX - line.length - 2)}\n\n` : '';
    return { ...rest, text: `${before}${line}` };
  }
  if (a?.kind === 'picture' && a.path) {
    const { path: _path, ...attachment } = a;
    return { ...m, attachment };
  }
  if (a?.kind === 'handout' && a.pictures.some((p) => p.path)) {
    return { ...m, attachment: { ...a, pictures: a.pictures.map(({ path: _path, ...p }) => p) } };
  }
  return m;
}

/**
 * Where a message's picture is kept in the campaign: its picture, or a handout's `index`-th
 * (`picture:index` in its text).
 */
export function messagePicturePath(m: Message, index = 0): string | undefined {
  const a = m.attachment;
  if (a?.kind === 'picture') return index === 0 ? a.path : undefined;
  if (a?.kind === 'handout') return a.pictures[index]?.path;
  return undefined;
}

/** How a handout's text names its `index`-th picture. */
export const handoutPictureRef = (index: number) => `picture:${index}`;

/** The picture a handout's text names by `src`, by its place in the handout; none for others. */
export function handoutPictureIndex(src: string): number | undefined {
  const m = /^picture:(\d{1,2})$/.exec(src);
  return m ? Number(m[1]) : undefined;
}

/** What a message says in one line: its text, or what it carries. */
export function messageSummary(m: Message): string {
  if (m.text) return m.text;
  return m.attachment ? attachmentSummary(m.attachment) : '';
}

/** What an attachment is, in one line. */
export function attachmentSummary(a: MessageAttachment): string {
  switch (a.kind) {
    case 'picture':
      return 'Picture';
    case 'roll':
      return `Rolled ${a.total}: ${a.label}`;
    case 'record':
      return a.record.displayName || a.record.name;
    case 'handout':
      return `Handout: ${a.title}`;
    case 'item':
      return `Item: ${a.quantity === 1 ? a.name : `${a.quantity} × ${a.name}`}`;
  }
}

/**
 * A roll from a roll log, shared into a conversation (ADR 0103). `tableId` names a table roll
 * the sharing device made: the table finds it in its own record and shares that, made at the
 * table. Without it, or when the table has no such roll from that device, it is the player's own
 * roll, made on their computer, and its card says so.
 */
export interface SharedRoll {
  tableId?: string;
  label: string;
  expression: string;
  total: number;
  faces: string;
  outcome?: 'crit' | 'fumble';
}

/** A roll as a message carries it, its label held to the length a message keeps. */
export function messageRoll(
  roll: Omit<SharedRoll, 'tableId'> & { by: string },
  made: MessageRoll['made'],
): MessageRoll {
  return {
    kind: 'roll',
    by: roll.by.slice(0, 80) || 'Someone',
    label: roll.label.slice(0, MESSAGE_ROLL_LABEL_MAX) || roll.expression.slice(0, 80),
    expression: roll.expression.slice(0, 80),
    total: Math.trunc(roll.total),
    faces: roll.faces.slice(0, 2000),
    ...(roll.outcome ? { outcome: roll.outcome } : {}),
    made,
  };
}

/**
 * A compendium record as a message carries it (ADR 0103): the record as it is, without what
 * names the sender's own copy it was made from.
 */
/** What a record comes to in a message, in bytes, as `TALK_RECORD_BYTES` and `GM_RECORD_BYTES` count it. */
export function recordBytes(record: CompendiumRecord): number {
  const { basedOn: _basedOn, ...kept } = record;
  return utf8Bytes(JSON.stringify(kept));
}

export function messageRecord(record: CompendiumRecord): MessageRecord {
  const { basedOn: _basedOn, ...kept } = record;
  return { kind: 'record', record: kept as CompendiumRecord };
}

/** The conversations any of `pcIds` is a member of. */
export function conversationsOf<C extends { members: readonly string[] }>(
  list: readonly C[],
  pcIds: readonly string[],
): C[] {
  return list.filter((c) => c.members.some((m) => pcIds.includes(m)));
}

/**
 * How many messages `reader` has not read: those after their mark that the device did not
 * write. `own` is every speaker on the device (a player holding two PCs in one group wrote as
 * either); `reader` alone when not given.
 */
export function unreadFor(
  c: { messages: readonly Message[]; read: Readonly<Record<string, string>> },
  reader: Speaker,
  own: readonly Speaker[] = [reader],
): number {
  const mark = c.read[reader];
  return c.messages.filter(
    (m) => m.from !== reader && !own.includes(m.from) && (!mark || m.id > mark),
  ).length;
}

/** When a conversation last moved: its newest message, or when it was started. */
export function lastActive(c: { messages: readonly Message[]; createdAt: string }): string {
  return c.messages.at(-1)?.at ?? c.createdAt;
}

/** Conversations with the most recent first. */
export function latestFirst<C extends { messages: readonly Message[]; createdAt: string }>(
  list: readonly C[],
): C[] {
  return [...list].sort((a, b) => lastActive(b).localeCompare(lastActive(a)));
}

/** Who wrote a message, as a reader sees it. */
export function speakerName(from: Speaker, nameOf: (pcId: string) => string): string {
  return from === 'gm' ? 'GM' : nameOf(from);
}

/** A list of names as a sentence: "Brannoc", "Brannoc and Wren", "Brannoc, Wren and Pip". */
export function namesText(names: readonly string[]): string {
  if (names.length < 2) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/**
 * What a conversation is called for `reader`. The GM sees a PC's own conversation by the PC's
 * name; its player sees "Your GM". A group is its name, or the other members (and the GM, for a
 * player) by name.
 */
export function conversationName(
  c: { kind: 'direct' | 'group'; title?: string | undefined; members: readonly string[] },
  reader: Speaker,
  nameOf: (pcId: string) => string,
): string {
  if (c.kind === 'direct') return reader === 'gm' ? nameOf(c.members[0] ?? '') : 'Your GM';
  if (c.title) return c.title;
  const others = c.members.filter((m) => m !== reader).map(nameOf);
  return namesText(reader === 'gm' ? others : [...others, 'the GM']);
}

/** Why a message's text cannot be sent, or null: it must have something in it, and fit. */
export function messageTextProblem(text: string, max: number): string | null {
  const trimmed = text.trim();
  if (!trimmed) return 'Write something first.';
  if (trimmed.length > max) return `A message can be up to ${max} characters.`;
  return null;
}

/** What a page knows of its conversations: the party, by name, and its conversations. */
export interface TalkState {
  party: TalkMember[];
  list: TableConversation[];
  /**
   * Other PCs the conversations name, by name: ones not on the table now, or that left the
   * campaign (audit msg-player#14). Never picked for a group.
   */
  names?: TalkMember[];
}

export const NO_TALK: TalkState = { party: [], list: [] };

/** What the table sends a page about its conversations (`ServerMessage`). */
export type TalkUpdate =
  /**
   * Every conversation of the PCs this device holds, with the campaign's PCs a player may add to
   * a group. Sent when what the device holds changes, and again when it loses a conversation.
   */
  | {
      type: 'conversations';
      party: TalkMember[];
      list: TableConversation[];
      /** What the page says in its next `hello` to be sent only what changed (audit msg-gm#4). */
      resume?: string;
      /** PCs the list names that are not in `party` (audit msg-player#14); absent from older tables. */
      names?: TalkMember[];
    }
  /**
   * The list again for a page that reconnected with `resume`: `list` the conversations that
   * changed since, `keep` those it has that did not; any other it has is gone.
   */
  | {
      type: 'conversationsResume';
      party: TalkMember[];
      list: TableConversation[];
      keep: string[];
      resume: string;
      names?: TalkMember[];
    }
  /** A conversation was started or renamed, or gained members. */
  | { type: 'conversation'; conversation: TableConversation }
  /**
   * A PC this device holds read up to a message, on this device or another page of it. Only the
   * reader's devices are sent it: a page shows no one's read marks but its own PCs'.
   */
  | { type: 'conversationRead'; conversationId: string; reader: string; upTo: string }
  /**
   * A new message in a conversation of a PC this device holds, or one that changed (an item
   * taken or taken back), which replaces the page's copy.
   */
  | { type: 'messageNew'; conversationId: string; message: Message }
  /** Older messages, as asked for with `messageHistory`, oldest first. */
  | { type: 'messageHistory'; conversationId: string; messages: Message[]; more: boolean }
  /**
   * The campaign's PCs a player may add to a group changed (a name, or who is offered), sent
   * alone to a page that said `accepts` in its hello, without its list again (audit msg-gm#5).
   */
  | { type: 'talkParty'; party: TalkMember[]; names?: TalkMember[] };

const TALK_TYPES: ReadonlySet<string> = new Set([
  'conversations',
  'conversationsResume',
  'conversation',
  'conversationRead',
  'messageNew',
  'messageHistory',
  'talkParty',
]);

export function isTalkUpdate(msg: { type: string }): msg is TalkUpdate {
  return TALK_TYPES.has(msg.type);
}

/**
 * Two runs of messages as one, each once, oldest first. A message in both is the one in `b`,
 * unless it is the same as in `a`: then `a`'s object stays, so what shows it need not draw it
 * again (audit msg-player#11). Only an item's message changes once kept.
 */
/** Whether two copies of a message hold the same, as the table sent them. */
function sameMessage(a: Message, b: Message): boolean {
  return a.text === b.text && JSON.stringify(a) === JSON.stringify(b);
}

export function mergeMessages(a: readonly Message[], b: readonly Message[]): Message[] {
  const byId = new Map<string, Message>();
  for (const m of a) byId.set(m.id, m);
  for (const m of b) {
    const had = byId.get(m.id);
    if (!had || had === m || !sameMessage(had, m)) byId.set(m.id, m);
  }
  return [...byId.values()].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
}

/**
 * The page's conversations after an update from the table. A conversation sent again keeps the
 * older messages the page already had; a message it already has is not added twice.
 */
export function applyTalk(state: TalkState, update: TalkUpdate): TalkState {
  switch (update.type) {
    case 'conversations':
      return {
        party: update.party,
        list: update.list,
        ...(update.names?.length ? { names: update.names } : {}),
      };
    case 'talkParty': {
      const { names: _names, ...rest } = state;
      return {
        ...rest,
        party: update.party,
        ...(update.names?.length ? { names: update.names } : {}),
      };
    }
    case 'conversationsResume': {
      // What changed merges into what the page has, so older messages it fetched stay.
      const stays = new Set([...update.keep, ...update.list.map((c) => c.id)]);
      let next: TalkState = {
        party: update.party,
        list: state.list.filter((c) => stays.has(c.id)),
        ...(update.names?.length ? { names: update.names } : {}),
      };
      for (const conversation of update.list) {
        next = applyTalk(next, { type: 'conversation', conversation });
      }
      return next;
    }
    case 'conversation': {
      const next = update.conversation;
      const old = state.list.find((c) => c.id === next.id);
      if (!old) return { ...state, list: [...state.list, next] };
      const messages = mergeMessages(old.messages, next.messages);
      const first = next.messages[0]?.id;
      // Older messages the page fetched before are still there: whether more are kept is theirs.
      const more = first !== undefined && messages[0]!.id < first ? old.more : next.more;
      return {
        ...state,
        list: state.list.map((c) => (c.id === next.id ? { ...next, messages, more } : c)),
      };
    }
    case 'conversationRead':
      return markTalkRead(state, update.conversationId, update.reader, update.upTo);
    case 'messageNew':
      return {
        ...state,
        list: state.list.map((c) =>
          c.id === update.conversationId
            ? { ...c, messages: mergeMessages(c.messages, [update.message]) }
            : c,
        ),
      };
    case 'messageHistory':
      return {
        ...state,
        list: state.list.map((c) =>
          c.id === update.conversationId
            ? { ...c, messages: mergeMessages(update.messages, c.messages), more: update.more }
            : c,
        ),
      };
  }
}

/** The state with `reader`'s mark moved up to `upTo`, as the page shows it before the table says. */
export function markTalkRead(
  state: TalkState,
  conversationId: string,
  reader: Speaker,
  upTo: string,
): TalkState {
  return {
    ...state,
    list: state.list.map((c) => {
      if (c.id !== conversationId) return c;
      const mark = c.read[reader];
      return mark && mark >= upTo ? c : { ...c, read: { ...c.read, [reader]: upTo } };
    }),
  };
}

/** Every unread message across a page's conversations, for whichever of `readers` is a member. */
export function unreadTotal(
  list: readonly {
    members: readonly string[];
    messages: readonly Message[];
    read: Readonly<Record<string, string>>;
  }[],
  readers: readonly Speaker[],
): number {
  let total = 0;
  for (const c of list) {
    const reader = readers.find((r) => r === 'gm' || c.members.includes(r));
    if (reader) total += unreadFor(c, reader, readers);
  }
  return total;
}
