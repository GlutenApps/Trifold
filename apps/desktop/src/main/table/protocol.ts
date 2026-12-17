import { z } from 'zod';
import { PICTURE_BASE64_LENGTH, TABLE_ROLL_MAX_LENGTH } from '@trifold/rules';
import type { ClientMessage, TableIntent } from '@trifold/api';
import {
  CONVERSATION_MEMBERS_MAX,
  CONVERSATION_TITLE_MAX,
  CompendiumRecord,
  MESSAGE_ROLL_LABEL_MAX,
  MessageItem,
  MESSAGE_TEXT_MAX,
  StoredSheetUrl,
  TableNumbers,
  type PlayerSheet,
} from '@trifold/schema';

/**
 * What a browser may send the table server (ADR 0043), and how much of it: every message is
 * parsed with `ClientMessageSchema` before the hub reads a field of it.
 */

/** Client messages, checked before anything reads them (docs/PLAYER-CONNECTOR.md). */
const Int = z.number().int().min(-100_000).max(100_000);
const Id = z.string().min(1).max(64);
/** A picture's type and its bytes in base64 (ADR 0101), which the hub checks without decoding. */
const PictureSchema = z.object({
  type: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  data: z
    .string()
    .min(8)
    .max(PICTURE_BASE64_LENGTH)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
});
const IntentSchema: z.ZodType<TableIntent> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('hp'), delta: Int }),
  z.object({ kind: z.literal('temp'), delta: Int }),
  z.object({ kind: z.literal('setTemp'), value: Int }),
  z.object({ kind: z.literal('maxHp'), value: Int }),
  z.object({ kind: z.literal('ac'), value: Int }),
  z.object({
    kind: z.literal('addCondition'),
    name: z.string().min(1).max(40),
    level: Int.optional(),
  }),
  z.object({ kind: z.literal('removeCondition'), id: z.string().min(1).max(64) }),
  z.object({ kind: z.literal('initiative'), value: Int }),
  z.object({ kind: z.literal('rename'), name: z.string().trim().min(1).max(80) }),
]);
const CreatureKindSchema = z.enum(['pc', 'npc']);
/**
 * HP, temporary HP and conditions, held to what an intent may set. A condition's name is held to
 * a length only: a sheet in step with its card (ADR 0093) carries conditions the GM typed.
 */
const StatusSchema = z.object({
  currentHp: z.number().int().min(0).max(999),
  tempHp: z.number().int().min(0).max(999),
  conditions: z
    .array(
      z
        .object({
          name: z.string().trim().min(1).max(60),
          level: z.number().int().min(1).max(6).optional(),
        })
        .refine((c) => c.level === undefined || c.name === 'Exhaustion'),
    )
    .max(20),
});
/** What the sheet and the card last showed (ADR 0093). */
const SyncValuesSchema = z.object({
  name: z.string().trim().min(1).max(80),
  numbers: TableNumbers,
  sheetUrl: StoredSheetUrl,
  status: StatusSchema,
});
/**
 * A shared sheet (ADR 0078) at any schema version: an object with a whole-number version, or
 * null. Typed as this app's sheet for `ClientMessage`, but only the desk's `readSharedSheet`
 * (sheets.ts) makes it one, bringing an older sheet forward and refusing a newer one.
 */
const LooseSheet = z.looseObject({ schemaVersion: z.number().int().positive() });
const SharedSheetSchema = z.custom<PlayerSheet | null>(
  (v) => v === null || LooseSheet.safeParse(v).success,
);
/** A page's own name for a send it waits on (`confirmsSends`, `confirmsAll`). */
const SendId = z.string().min(1).max(64);

export const ClientMessageSchema: z.ZodType<ClientMessage> = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hello'),
    token: z.string().min(1).max(64).optional(),
    app: z.string().max(40).optional(),
    accepts: z.array(z.string().max(32)).max(32).optional(),
    talkResume: z.string().max(64).optional(),
    ticks: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('claim'),
    creatureKind: CreatureKindSchema,
    creatureId: z.string().min(1).max(64),
    label: z.string().max(40).optional(),
    pin: z.string().max(8).optional(),
  }),
  z.object({
    type: z.literal('intent'),
    creatureKind: z.enum(['pc', 'npc', 'summon']),
    creatureId: z.string().min(1).max(64),
    intent: IntentSchema,
    clientId: SendId.optional(),
  }),
  z.object({ type: z.literal('switch') }),
  z.object({ type: z.literal('undo') }),
  z.object({ type: z.literal('cancel') }),
  z.object({ type: z.literal('grab'), tokenId: z.string().min(1).max(64) }),
  z.object({
    type: z.literal('preview'),
    tokenId: z.string().min(1).max(64),
    x: z.number().finite(),
    y: z.number().finite(),
    from: z.object({ x: z.number().finite(), y: z.number().finite() }).optional(),
  }),
  z.object({ type: z.literal('hold'), tokenId: z.string().min(1).max(64) }),
  z.object({
    type: z.literal('drop'),
    tokenId: z.string().min(1).max(64),
    x: z.number().finite(),
    y: z.number().finite(),
    from: z.object({ x: z.number().finite(), y: z.number().finite() }),
  }),
  z.object({ type: z.literal('letGo'), tokenId: z.string().min(1).max(64) }),
  z.object({
    type: z.literal('releaseOne'),
    creatureKind: CreatureKindSchema,
    creatureId: z.string().min(1).max(64),
  }),
  z.object({
    type: z.literal('summon'),
    ownerKind: CreatureKindSchema,
    ownerId: z.string().min(1).max(64),
    optionKey: z.string().min(1).max(64),
    count: z.number().int().min(1).max(8),
    initiative: z.enum(['shared', 'own']),
    rounds: z.number().int().min(1).max(100).optional(),
    concentration: z.boolean(),
    persistent: z.boolean(),
  }),
  z.object({ type: z.literal('dismiss'), tokenId: z.string().min(1).max(64) }),
  z.object({ type: z.literal('keepSummon'), tokenId: z.string().min(1).max(64) }),
  z.object({
    type: z.literal('roll'),
    expression: z.string().min(1).max(TABLE_ROLL_MAX_LENGTH),
    for: z.string().trim().min(1).max(40).optional(),
    initiative: z
      .object({
        creatureKind: z.enum(['pc', 'npc', 'summon']),
        creatureId: z.string().min(1).max(64),
      })
      .optional(),
    as: z
      .object({
        creatureKind: z.enum(['pc', 'npc', 'summon']),
        creatureId: z.string().min(1).max(64),
      })
      .optional(),
  }),
  // Checked like an intent (ADR 0071): every number in the range the PC card takes.
  z.object({
    type: z.literal('sheetOffer'),
    creatureId: z.string().min(1).max(64).optional(),
    label: z.string().max(40).optional(),
    offer: z.object({
      name: z.string().trim().min(1).max(80),
      numbers: TableNumbers,
      sheetUrl: StoredSheetUrl,
      // HP and conditions (ADR 0090, ADR 0093), held to what an intent may set.
      status: StatusSchema.optional(),
    }),
    base: z.object({ sheet: SyncValuesSchema, card: SyncValuesSchema }).optional(),
    character: z.string().min(1).max(64).optional(),
  }),
  // A sheet to read on the PC card (ADR 0078): allowed past MESSAGE_BYTES, like a homebrew offer.
  // Taken at any schema version, so a sheet from an older Trifold is not a bad message.
  z.object({
    type: z.literal('sheetShare'),
    creatureId: z.string().min(1).max(64),
    character: SharedSheetSchema,
  }),
  // The player's character picture for the held PC (ADR 0101): allowed past MESSAGE_BYTES. Its
  // bytes are checked by the hub, which never decodes them.
  z.object({
    type: z.literal('picture'),
    creatureId: z.string().min(1).max(64),
    picture: PictureSchema,
    clientId: SendId.optional(),
  }),
  // Take a character out of the campaign (ADR 0093).
  z.object({
    type: z.literal('leave'),
    creatureId: z.string().min(1).max(64),
    character: z.string().min(1).max(64),
  }),
  // Send to your GM (ADR 0086): a player's homebrew record, checked as any record is.
  z.object({ type: z.literal('homebrewOffer'), record: CompendiumRecord }),
  // Messages (ADR 0103): each written as a PC the device holds, which the hub checks.
  z.object({
    type: z.literal('messageSend'),
    as: Id,
    conversationId: Id.optional(),
    clientId: SendId.optional(),
    // Empty only beside a picture or a roll; the hub's store says so otherwise.
    text: z.string().max(MESSAGE_TEXT_MAX),
    // A roll the table makes into the conversation, or one shared from the device's roll log.
    roll: z.string().min(1).max(TABLE_ROLL_MAX_LENGTH).optional(),
    sharedRoll: z
      .object({
        tableId: z.string().min(1).max(64).optional(),
        label: z.string().min(1).max(MESSAGE_ROLL_LABEL_MAX),
        expression: z.string().min(1).max(80),
        total: z.number().int().min(-1_000_000).max(1_000_000),
        faces: z.string().max(2000),
        outcome: z.enum(['crit', 'fumble']).optional(),
      })
      .optional(),
    // A picture in the message (ADR 0103): allowed past MESSAGE_BYTES, checked as a portrait is.
    picture: PictureSchema.extend({
      width: z.number().int().min(1).max(8192).optional(),
      height: z.number().int().min(1).max(8192).optional(),
    }).optional(),
    // A compendium record the player can open, sent as it is, checked as any record is.
    record: CompendiumRecord.optional(),
    // An item from the player's Trifold sheet, offered until taken; the hub keeps what it may.
    item: MessageItem.optional(),
  }),
  z.object({ type: z.literal('messageRead'), as: Id, conversationId: Id, upTo: Id }),
  z.object({
    type: z.literal('conversationStart'),
    as: Id,
    members: z.array(Id).min(1).max(CONVERSATION_MEMBERS_MAX),
    title: z.string().max(CONVERSATION_TITLE_MAX).optional(),
    text: z.string().min(1).max(MESSAGE_TEXT_MAX),
    clientId: SendId.optional(),
  }),
  z.object({
    type: z.literal('conversationAdd'),
    as: Id,
    conversationId: Id,
    members: z.array(Id).min(1).max(CONVERSATION_MEMBERS_MAX),
    clientId: SendId.optional(),
  }),
  z.object({ type: z.literal('messageHistory'), conversationId: Id, before: Id.optional() }),
  z.object({
    type: z.literal('messageItem'),
    as: Id,
    conversationId: Id,
    messageId: Id,
    action: z.enum(['take', 'return']),
    characterId: Id.optional(),
    clientId: SendId.optional(),
  }),
]);

/** Messages that may be larger than MESSAGE_BYTES, up to the socket's payload limit. */
export const LARGE_MESSAGES: ReadonlySet<unknown> = new Set([
  'sheetShare',
  'homebrewOffer',
  'picture',
  'messageSend',
]);

/** The most a message may hold (PLAYER-CONNECTOR.md), but for those in LARGE_MESSAGES. */
export const MESSAGE_BYTES = 16 * 1024;
/** More than this many messages in a second from one browser are dropped (previews included). */
export const MESSAGES_PER_SECOND = 30;
