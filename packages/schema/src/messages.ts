import { z } from 'zod';
import { IsoDateTime } from './common';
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
 */
export const CONVERSATION_SCHEMA_VERSION = 4;

/** The longest a message's text may be. */
export const MESSAGE_TEXT_MAX = 2000;
/** The longest a conversation's name may be. */
export const CONVERSATION_TITLE_MAX = 80;
/** The most PCs in one conversation. */
export const CONVERSATION_MEMBERS_MAX = 20;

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

/** The one thing a message carries beside its text. */
export const MessageAttachment = z.discriminatedUnion('kind', [
  MessagePicture,
  MessageRoll,
  MessageRecord,
  MessageHandout,
]);
export type MessageAttachment = z.infer<typeof MessageAttachment>;

export const Message = z
  .object({
    /** A ULID, so messages sort by when they were written. */
    id: z.string().min(1).max(64),
    at: IsoDateTime,
    from: Speaker,
    /** The device a player wrote it from, as the GM's device list names it. */
    deviceLabel: z.string().max(60).optional(),
    text: z.string().min(1).max(MESSAGE_TEXT_MAX).optional(),
    /** One thing a message carries beside its text (ADR 0103): a picture, a roll, a record or a handout. */
    attachment: MessageAttachment.optional(),
  })
  .refine((m) => m.text !== undefined || m.attachment !== undefined, {
    message: 'A message has text, an attachment, or both',
  });
export type Message = z.infer<typeof Message>;

export const Conversation = z.object({
  schemaVersion: z.literal(CONVERSATION_SCHEMA_VERSION),
  id: z.string().min(1).max(64),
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

/** A conversation as the table sends it: its latest messages, and whether older ones are kept. */
export const SharedConversation = Conversation.omit({ schemaVersion: true }).extend({
  more: z.boolean().default(false),
});
export type SharedConversation = z.infer<typeof SharedConversation>;

/** 2: messages may carry a picture (ADR 0103, PR 2); 3: or a roll (PR 3); 4: a record or a handout (PR 4). */
export const JOINED_MESSAGES_SCHEMA_VERSION = 4;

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
