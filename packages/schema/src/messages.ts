import { z } from 'zod';
import { IsoDateTime, SafeId } from './common';
import { ItemArmor, ItemUses, SheetRef } from './character';
import { CompendiumRecord } from './compendium';

/**
 * Messages between the GM and the players (ADR 0103): one conversation per file,
 * `campaigns/<slug>/messages/<id>.json`, written only by the GM's Trifold. A conversation is the
 * GM and one or more PC cards: whoever holds a PC at the table reads and writes as it.
 */

/**
 * 2: a message may carry a picture, and then needs no text (ADR 0103, PR 2).
 * 3: or a roll (PR 3).
 * 4: or a compendium record, or a note as a handout (PR 4).
 * 5: or an item, given and taken (PR 5).
 * 6: a record, a handout's text and an item's record copy are kept apart from the file (ADR 0105).
 */
export const CONVERSATION_SCHEMA_VERSION = 6;

/** The longest a message's text may be. */
export const MESSAGE_TEXT_MAX = 2000;
/** The longest a conversation's name may be. */
export const CONVERSATION_TITLE_MAX = 80;
/** The most PCs in one conversation. */
export const CONVERSATION_MEMBERS_MAX = 20;
/**
 * The most conversations one campaign keeps, and groups one PC may start (audit msg-gm#11): a
 * player's Trifold takes at most `TALK_UPDATE_CONVERSATIONS_MAX` in one list, the same number.
 */
export const CAMPAIGN_CONVERSATIONS_MAX = 500;
export const PC_GROUPS_MAX = 50;

/** A PC card's id, as conversations name their members. */
const PcId = z.string().min(1).max(128);
/** Who wrote a message or started a conversation: the GM, or a PC by its card's id. */
export const Speaker = z.union([z.literal('gm'), PcId]);
export type Speaker = z.infer<typeof Speaker>;

/** Where the GM's Trifold keeps the pictures sent in messages, inside the campaign's folder. */
export const MESSAGE_PICTURE_FOLDER = 'messages/pictures';

/**
 * A picture in a message: a file in the campaign's `messages/pictures/`, named by `path` there.
 * A page is never told the path: it asks the table for the message's picture by the message.
 */
const MessagePicturePath = z
  .string()
  .regex(/^messages\/pictures\/[0-9A-HJKMNP-TV-Z]{26}\.(?:png|jpg|webp)$/);

export const MessagePicture = z.object({
  kind: z.literal('picture'),
  path: MessagePicturePath.optional(),
  width: z.number().int().min(1).max(8192).optional(),
  height: z.number().int().min(1).max(8192).optional(),
});
export type MessagePicture = z.infer<typeof MessagePicture>;

/** How long a roll's label may be: what it was for and its expression. */
export const MESSAGE_ROLL_LABEL_MAX = 120;

/**
 * A roll in a message (ADR 0103), as its card shows it. `made` says where: `table`, on the GM's
 * machine (a roll made in the conversation, a table roll shared from a roll log and found in the
 * table's own record of it, or any roll the GM shares), or `private`, a player's own roll made on
 * their computer and shared, which the GM can see but not trust as made fairly.
 */
export const MessageRoll = z.object({
  kind: z.literal('roll'),
  /** Who rolled, by name when it was rolled: a character, or the GM. */
  by: z.string().min(1).max(80),
  /** What the roll log calls it: what it was for, and the expression. */
  label: z.string().min(1).max(MESSAGE_ROLL_LABEL_MAX),
  expression: z.string().min(1).max(80),
  total: z.number().int(),
  /** Faces rolled, as a roll log shows them (`2d6: 4, 2`). */
  faces: z.string().max(2000),
  outcome: z.enum(['crit', 'fumble']).optional(),
  made: z.enum(['table', 'private']),
});
export type MessageRoll = z.infer<typeof MessageRoll>;

/**
 * A compendium record in a message (ADR 0103): the record itself, as it was when it was sent, so
 * a phone can show it and a later change to the book does not change what was sent.
 */
export const MessageRecord = z.object({
  kind: z.literal('record'),
  record: CompendiumRecord,
});
export type MessageRecord = z.infer<typeof MessageRecord>;

/** The longest a handout's text may be, and how many pictures it may show. */
export const HANDOUT_TEXT_MAX = 60_000;
export const HANDOUT_PICTURES_MAX = 20;
export const HANDOUT_TITLE_MAX = 200;

/**
 * One of the GM's campaign notes sent as a handout (ADR 0103): a copy made when it was sent, its
 * title and its text as markdown, read-only. Its pictures are copied beside the conversation's
 * other pictures, and the text shows the n-th of `pictures` as `picture:n`. A page is told no
 * path, as for a picture: it asks the table for the message's n-th picture.
 */
export const MessageHandout = z.object({
  kind: z.literal('handout'),
  title: z.string().min(1).max(HANDOUT_TITLE_MAX),
  body: z.string().max(HANDOUT_TEXT_MAX),
  pictures: z
    .array(
      z.object({
        path: MessagePicturePath.optional(),
        width: z.number().int().min(1).max(8192).optional(),
        height: z.number().int().min(1).max(8192).optional(),
      }),
    )
    .max(HANDOUT_PICTURES_MAX)
    .default([]),
});
export type MessageHandout = z.infer<typeof MessageHandout>;

/** How many of one item a message can give at once. */
export const MESSAGE_ITEM_QUANTITY_MAX = 9999;

/**
 * An item given in a message (ADR 0103): by the GM, from the compendium (`record`) or by name; or
 * by a player, from their Trifold sheet (`from`, with what the sheet knew of it). It is offered
 * until someone else in the conversation takes it, or its giver takes it back: the one message
 * that changes after it is sent. A player's item leaves their sheet only when it is taken.
 */
export const MessageItem = z.object({
  kind: z.literal('item'),
  name: z.string().min(1).max(120),
  quantity: z.number().int().min(1).max(MESSAGE_ITEM_QUANTITY_MAX),
  /** The compendium record it is, as it was when it was given (the GM's, from the compendium). */
  record: CompendiumRecord.optional(),
  /** The compendium record a sheet links it to. */
  ref: SheetRef.optional(),
  /** What the giver's sheet knew of it, kept on the sheet it goes to. */
  attunement: z.boolean().optional(),
  uses: ItemUses.optional(),
  armor: ItemArmor.optional(),
  /** The giver's sheet and the item on it, when a player gave it from a Trifold sheet. */
  from: z.object({ characterId: SafeId, itemId: SafeId }).optional(),
  state: z.enum(['offered', 'taken', 'returned']).default('offered'),
  /**
   * Who took it and when; on a player's Trifold, the character whose sheet it went to. Who took
   * it back is always its giver, so `returned` keeps only when.
   */
  taken: z.object({ by: Speaker, at: IsoDateTime, characterId: SafeId.optional() }).optional(),
  returnedAt: IsoDateTime.optional(),
});
export type MessageItem = z.infer<typeof MessageItem>;

/** The one thing a message carries beside its text. */
export const MessageAttachment = z.discriminatedUnion('kind', [
  MessagePicture,
  MessageRoll,
  MessageRecord,
  MessageHandout,
  MessageItem,
]);
export type MessageAttachment = z.infer<typeof MessageAttachment>;

/**
 * The kinds of attachment this build shows, which a device names in its `hello` (`accepts`,
 * ADR 0076): the table sends a kind a device does not name as a line of text instead, so a kind
 * added later never makes an older device drop what it is sent (audit msg-gm#2).
 */
export const MESSAGE_ATTACHMENT_KINDS = [
  'picture',
  'roll',
  'record',
  'handout',
  'item',
] as const satisfies readonly MessageAttachment['kind'][];

/** What a device that names none is taken to show: the kinds there were before `accepts`. */
export const ACCEPTED_BEFORE_HELLO: ReadonlySet<string> = new Set([
  'picture',
  'roll',
  'record',
  'handout',
  'item',
]);

export const Message = z
  .object({
    /** A ULID, so messages sort by when they were written; safe as a file or path part. */
    id: SafeId,
    at: IsoDateTime,
    from: Speaker,
    /** The device a player wrote it from, as the GM's device list names it. */
    deviceLabel: z.string().max(60).optional(),
    text: z.string().min(1).max(MESSAGE_TEXT_MAX).optional(),
    /** One thing a message carries beside its text (ADR 0103): a picture, a roll, a record, a handout or an item. */
    attachment: MessageAttachment.optional(),
  })
  .refine((m) => m.text !== undefined || m.attachment !== undefined, {
    message: 'A message has text, an attachment, or both',
  });
export type Message = z.infer<typeof Message>;

export const Conversation = z.object({
  schemaVersion: z.literal(CONVERSATION_SCHEMA_VERSION),
  /** Its file's name: `messages/<id>.json`. */
  id: SafeId,
  /** A PC's own conversation with the GM (one member, at most one per PC), or a group. */
  kind: z.enum(['direct', 'group']),
  /** A group's name; without one it is called by its members' names. */
  title: z.string().min(1).max(CONVERSATION_TITLE_MAX).optional(),
  members: z.array(PcId).min(1).max(CONVERSATION_MEMBERS_MAX),
  startedBy: Speaker,
  createdAt: IsoDateTime,
  /** Oldest first. */
  messages: z.array(Message).default([]),
  /** The last message each side has read: `gm`, and each member PC by its id. */
  read: z.record(z.string(), z.string()).default({}),
});
export type Conversation = z.infer<typeof Conversation>;

/**
 * Where a message's record, handout text or item's record copy is kept (ADR 0105): apart from its
 * conversation, written once when the message is, in `messages/attachments/<conversation>/<message>.json`.
 * The conversation file keeps what changes or is shown closed (a record's name, a handout's title
 * and pictures, an item's quantity and who took it), so a message, a read mark or an item taken
 * rewrites a small file.
 */
export const MESSAGE_ATTACHMENT_FOLDER = 'messages/attachments';
export const MESSAGE_ATTACHMENT_SCHEMA_VERSION = 1;

/** What a message's attachment file holds: a record (or an item's record copy), or a handout's text. */
export const MessageAttachmentFile = z.object({
  schemaVersion: z.literal(MESSAGE_ATTACHMENT_SCHEMA_VERSION),
  record: CompendiumRecord.optional(),
  body: z.string().max(HANDOUT_TEXT_MAX).optional(),
});
export type MessageAttachmentFile = z.infer<typeof MessageAttachmentFile>;

/** A message's attachment file, campaign-relative. */
export function messageAttachmentPath(conversationId: string, messageId: string): string {
  return `${MESSAGE_ATTACHMENT_FOLDER}/${conversationId}/${messageId}.json`;
}

/**
 * A message as its conversation file keeps it, and the attachment file beside it when it has one
 * (ADR 0105): a record keeps its name, kind and key inline; a handout its title and pictures; an
 * item everything but its record copy. `apart` marks what was taken out. Anything else is kept
 * whole, with no file.
 */
export function storedMessage(m: Message): { stored: unknown; file: MessageAttachmentFile | null } {
  const a = m.attachment;
  const file = (part: Omit<MessageAttachmentFile, 'schemaVersion'>): MessageAttachmentFile => ({
    schemaVersion: MESSAGE_ATTACHMENT_SCHEMA_VERSION,
    ...part,
  });
  if (a?.kind === 'record') {
    const { record } = a;
    return {
      stored: {
        ...m,
        attachment: {
          kind: 'record',
          apart: true,
          name: record.displayName || record.name,
          recordKind: record.kind,
          key: record.key,
        },
      },
      file: file({ record }),
    };
  }
  if (a?.kind === 'handout') {
    const { body, ...rest } = a;
    return { stored: { ...m, attachment: { ...rest, apart: true } }, file: file({ body }) };
  }
  if (a?.kind === 'item' && a.record) {
    const { record, ...rest } = a;
    return { stored: { ...m, attachment: { ...rest, apart: true } }, file: file({ record }) };
  }
  return { stored: m, file: null };
}

/** Whether a message read from a conversation file has its attachment kept apart. */
export function isApart(raw: unknown): boolean {
  const a = (raw as { attachment?: { apart?: unknown } } | null)?.attachment;
  return !!a && a.apart === true;
}

/**
 * A stored message put back together from its attachment file (ADR 0105), as the message it was
 * sent as. One without a file to read (`file` null) is given back as it is, for `readMessages` to
 * keep aside, as one that does not read.
 */
export function joinedMessage(raw: unknown, file: MessageAttachmentFile | null): unknown {
  if (!isApart(raw) || !file) return raw;
  const m = raw as { attachment: Record<string, unknown> } & Record<string, unknown>;
  const { apart: _apart, ...rest } = m.attachment;
  switch (rest['kind']) {
    case 'record':
      // The stub's name, kind and key are the record's own: the record replaces them.
      return file.record ? { ...m, attachment: { kind: 'record', record: file.record } } : raw;
    case 'handout':
      return file.body !== undefined ? { ...m, attachment: { ...rest, body: file.body } } : raw;
    case 'item':
      return file.record
        ? { ...m, attachment: { ...rest, record: file.record } }
        : { ...m, attachment: rest };
    default:
      return raw;
  }
}

/** A conversation as the table sends it: its latest messages, and whether older ones are kept. */
export const SharedConversation = Conversation.omit({ schemaVersion: true }).extend({
  more: z.boolean().default(false),
});
export type SharedConversation = z.infer<typeof SharedConversation>;

/** The most conversations, and messages in one, a player's Trifold takes from a table at once. */
export const TALK_UPDATE_CONVERSATIONS_MAX = CAMPAIGN_CONVERSATIONS_MAX;
export const TALK_UPDATE_MESSAGES_MAX = 200;

const SentConversation = SharedConversation.extend({
  messages: z.array(Message).max(TALK_UPDATE_MESSAGES_MAX).default([]),
});
const TalkParty = z
  .array(z.object({ id: PcId, name: z.string().max(200) }))
  .max(200)
  .default([]);
/** Other PCs a list names (audit msg-player#14). */
const TalkNames = z
  .array(z.object({ id: PcId, name: z.string().max(200) }))
  .max(200)
  .optional();

/**
 * The seven messages a table sends of a player's conversations (ADR 0103), as a player's Trifold
 * takes them: a table is network input, so each is checked before it is read, and held to what
 * an honest table sends at once (`TALK_RECENT` messages a conversation).
 */
export const TalkUpdateMessage = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('conversations'),
    party: TalkParty,
    list: z.array(SentConversation).max(TALK_UPDATE_CONVERSATIONS_MAX),
    resume: z.string().max(64).optional(),
    names: TalkNames,
  }),
  z.object({
    type: z.literal('conversationsResume'),
    party: TalkParty,
    list: z.array(SentConversation).max(TALK_UPDATE_CONVERSATIONS_MAX),
    keep: z.array(SafeId).max(TALK_UPDATE_CONVERSATIONS_MAX),
    resume: z.string().max(64),
    names: TalkNames,
  }),
  z.object({ type: z.literal('conversation'), conversation: SentConversation }),
  z.object({
    type: z.literal('conversationRead'),
    conversationId: SafeId,
    reader: PcId,
    upTo: SafeId,
  }),
  z.object({
    type: z.literal('messageNew'),
    conversationId: z.string().min(1).max(64),
    message: Message,
  }),
  z.object({
    type: z.literal('messageHistory'),
    conversationId: z.string().min(1).max(64),
    messages: z.array(Message).max(TALK_UPDATE_MESSAGES_MAX),
    more: z.boolean(),
  }),
  z.object({ type: z.literal('talkParty'), party: TalkParty, names: TalkNames }),
]);
export type TalkUpdateMessage = z.infer<typeof TalkUpdateMessage>;

/** A message that `readMessages` could not read as it stands: what it was, and why. */
export interface UnreadMessage {
  raw: unknown;
  why: string;
}

/** Who and when of a message, all a placeholder keeps of one that does not read. */
const MessageHeader = z.object({ id: SafeId, at: IsoDateTime, from: Speaker });

/** Zod's first issue, short, for a log line. */
function firstIssue(err: z.ZodError): string {
  const issue = err.issues[0];
  if (!issue) return 'not a message';
  return issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message;
}

/**
 * A conversation's messages read one at a time (audit msg-gm#1, msg-player#5), so one that does
 * not read (written by a newer Trifold, or under an older schema for a record in it) does not take
 * the rest with it. It keeps its place as a message saying `placeholder`, from the same speaker
 * at the same time; one without even a readable id, time and speaker is left out. Every one not
 * read as it stands is in `unread`, for the caller to keep or log.
 */
export function readMessages(
  raw: unknown,
  placeholder: string,
): { messages: Message[]; unread: UnreadMessage[] } {
  const messages: Message[] = [];
  const unread: UnreadMessage[] = [];
  if (!Array.isArray(raw)) {
    if (raw !== undefined) unread.push({ raw, why: 'messages is not a list' });
    return { messages, unread };
  }
  for (const item of raw) {
    const read = Message.safeParse(item);
    if (read.success) {
      messages.push(read.data);
      continue;
    }
    unread.push({ raw: item, why: firstIssue(read.error) });
    const header = MessageHeader.safeParse(item);
    if (header.success) messages.push({ ...header.data, text: placeholder });
  }
  return { messages, unread };
}

/** A stored conversation with its messages left unread, for `readConversation`. */
export const ConversationEnvelope = Conversation.extend({ messages: z.unknown() });

/**
 * A stored conversation, read with `readMessages`: null when the conversation itself (its id,
 * members and so on) does not read. `raw` has had the file's migrations run already.
 */
export function readConversation(
  raw: unknown,
  placeholder: string,
): { conversation: Conversation; unread: UnreadMessage[] } | null {
  const envelope = ConversationEnvelope.safeParse(raw);
  if (!envelope.success) return null;
  const { messages, unread } = readMessages(envelope.data.messages, placeholder);
  return { conversation: { ...envelope.data, messages }, unread };
}

/** What a player's Trifold shows for a message from a table that it cannot read. */
export const NEWER_MESSAGE_TEXT = 'This message needs a newer Trifold to show.';

/**
 * A table's update to a player's conversations, read as leniently as is safe (audit
 * msg-player#5): a message that does not read becomes a placeholder (`readMessages`), and a
 * conversation that does not read is left out of a list, rather than one bad part dropping the
 * whole update. A list longer than an honest table sends, or not a list, still refuses the whole
 * update. `dropped` says what was not read as it stood, for the log. Null when it is refused.
 */
export function readTalkUpdate(raw: unknown): {
  update: TalkUpdateMessage | null;
  dropped: string[];
} {
  const dropped: string[] = [];
  // Only a list of a length a table sends is read one by one; anything else is left for the
  // schema to refuse, so a malformed update is never read as an empty one.
  const conversation = (c: unknown): unknown => {
    if (!c || typeof c !== 'object') return c;
    const record = c as Record<string, unknown>;
    const list = record['messages'];
    if (!Array.isArray(list) || list.length > TALK_UPDATE_MESSAGES_MAX) return c;
    const read = readMessages(list, NEWER_MESSAGE_TEXT);
    for (const u of read.unread) dropped.push(`a message (${u.why})`);
    return { ...record, messages: read.messages };
  };
  const done = (value: unknown) => {
    const read = TalkUpdateMessage.safeParse(value);
    if (read.success) return { update: read.data, dropped };
    dropped.push(`the update (${firstIssue(read.error)})`);
    return { update: null, dropped };
  };
  if (!raw || typeof raw !== 'object') return done(raw);
  const m = raw as Record<string, unknown>;
  switch (m['type']) {
    case 'conversations':
    case 'conversationsResume': {
      const list = m['list'];
      if (!Array.isArray(list) || list.length > TALK_UPDATE_CONVERSATIONS_MAX) return done(raw);
      const kept: unknown[] = [];
      for (const c of list) {
        const one = SentConversation.safeParse(conversation(c));
        if (one.success) kept.push(one.data);
        else dropped.push(`a conversation (${firstIssue(one.error)})`);
      }
      return done({ ...m, list: kept });
    }
    case 'conversation':
      return done({ ...m, conversation: conversation(m['conversation']) });
    case 'messageHistory': {
      const { messages } = conversation({ messages: m['messages'] }) as { messages: unknown };
      return done({ ...m, messages });
    }
    case 'messageNew': {
      const { messages } = conversation({ messages: [m['message']] }) as { messages: unknown[] };
      return done({ ...m, message: messages[0] });
    }
    default:
      return done(raw);
  }
}

/**
 * 2: messages may carry a picture (ADR 0103, PR 2); 3: or a roll (PR 3); 4: a record or a
 * handout (PR 4); 5: an item (PR 5).
 */
export const JOINED_MESSAGES_SCHEMA_VERSION = 5;

/**
 * A player's Trifold's copy of its conversations at a GM's table (ADR 0103),
 * `joined/<campaignId>/messages.json`: what the table last sent, so they can be read with the
 * table down. The GM's files are the record; this is replaced from them at each connection.
 */
export const JoinedMessages = z.object({
  schemaVersion: z.literal(JOINED_MESSAGES_SCHEMA_VERSION),
  /** The campaign's PCs, by name, as the table last named them. */
  party: z
    .array(z.object({ id: PcId, name: z.string().max(200) }))
    .max(200)
    .default([]),
  list: z.array(SharedConversation).default([]),
});
export type JoinedMessages = z.infer<typeof JoinedMessages>;

export const JOINED_HANDOFFS_SCHEMA_VERSION = 1;
/** The most handoffs a player's Trifold remembers having made; the oldest are let go. */
export const JOINED_HANDOFFS_MAX = 2000;

/**
 * What a player's Trifold has done to its own characters' sheets for items given in messages
 * (ADR 0103), `joined/<campaignId>/handoffs.json`: each item taken onto a sheet (`<message id>:in`)
 * and each given away from one (`<message id>:out`), so neither is done twice.
 */
/** One handoff key: `<message id>:in` or `<message id>:out`. */
export const HandoffKey = z.string().min(1).max(80);

export const JoinedHandoffs = z.object({
  schemaVersion: z.literal(JOINED_HANDOFFS_SCHEMA_VERSION),
  done: z.array(HandoffKey).max(JOINED_HANDOFFS_MAX).default([]),
});
export type JoinedHandoffs = z.infer<typeof JoinedHandoffs>;
