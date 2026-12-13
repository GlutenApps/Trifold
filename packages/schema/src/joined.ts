import { z } from 'zod';
import { CharacterContent } from './campaign';
import { CharacterEdition } from './character';
import { IsoDateTime, SafeId } from './common';
import { SyncBase, SyncNotice } from './sync';

/**
 * A joined campaign (docs/PLAYER-MODE.md): a campaign this Library plays in, run by a GM's
 * Trifold elsewhere. It is a local shell that points at the GM's table, never a copy of the
 * GM's campaign: `joined/<campaignId>/joined.json`, with the player's own notes beside it.
 */
export const JOINED_SCHEMA_VERSION = 3;

/**
 * The GM's campaign id, which also names the folder. It arrives from the network, so it is held
 * to characters that are safe in a path before anything is made of it.
 */
export const JoinedCampaignId = SafeId;

/**
 * A table's address as the player connects to it: a host and a port, `192.168.1.23:8130` or
 * `trifold.local:80`. IPv6 hosts are in brackets.
 */
export const TableAddress = z.string().regex(/^(\[[0-9A-Fa-f:.]+\]|[0-9A-Za-z.-]{1,253}):\d{1,5}$/);

/**
 * One of the player's characters paired with a PC at the table (ADR 0091): the sheet shared for
 * it (ADR 0078) and whose numbers are offered for it (ADR 0071). `pcId` null is the character for
 * the next PC this Library holds that has no pairing: one asked for with Ask your GM to add
 * (ADR 0072), or one linked before a PC was held.
 */
export const SheetPairing = z.object({
  pcId: z.string().min(1).max(64).nullable(),
  characterId: z.string().min(1).max(64),
  /**
   * What the sheet and the PC's card last showed when they were in step (ADR 0093): what tells a
   * change on one side from a change on the other. Null until the first connection with this PC.
   */
  synced: SyncBase.nullable().default(null),
  /**
   * The player took the character out of the campaign (ADR 0093) while its PC was at the table:
   * the table is told at the next connection, and the pairing goes once it has answered.
   */
  leaving: z.literal(true).optional(),
  /**
   * The character's picture as last sent for the PC's portrait (ADR 0101), by its Library path,
   * which changes with every new picture. An older build drops it, and the picture goes again.
   */
  pictureSent: z.string().max(200).optional(),
  /**
   * On a character waiting for its card again (Switch character, then brought back), the PC the
   * picture was sent for: when the table gives that card back, the picture is not sent twice.
   * An older build drops it, and the picture goes again.
   */
  pictureFor: z.string().min(1).max(64).optional(),
});
export type SheetPairing = z.infer<typeof SheetPairing>;

export const JoinedCampaign = z.object({
  schemaVersion: z.literal(JOINED_SCHEMA_VERSION),
  campaignId: JoinedCampaignId,
  campaignName: z.string().default(''),
  /** The name the GM's device list shows for this player. */
  displayName: z.string().max(40).default(''),
  /**
   * Addresses that worked, most recent first: the fallback when the network blocks the search
   * for the table (PLAYER-MODE.md, "Finding the table again").
   */
  addresses: z.array(TableAddress).max(8).default([]),
  /**
   * The device token the GM's table gave this Library for this campaign: the claim. It is the
   * player's own secret, the one a phone keeps in its browser; it travels with the Library, so a
   * restored backup is the same device. Never logged.
   */
  deviceToken: z.string().min(1).max(64).optional(),
  /**
   * Which of the player's characters is the sheet for which PC held here (ADR 0091). Each PC and
   * each character has at most one pairing, and at most one has no PC yet.
   */
  sheets: z.array(SheetPairing).max(64).default([]),
  /** What the GM changed on the player's characters while apart, until Got it (ADR 0093). */
  notices: z.array(SyncNotice).max(100).default([]),
  joinedAt: IsoDateTime,
  /** When this Library was last connected to the campaign's table. */
  lastLiveAt: IsoDateTime.nullable().default(null),
  /** When the player last opened this campaign's console, connected or not: the lists' order. */
  openedAt: IsoDateTime.nullable().default(null),
  /**
   * The campaign's rules and Player Character Content (ADR 0086), as its table or player pack
   * last said: what the builder reads for a character built for this campaign. Absent until a
   * table or pack that knows the setting says; the default applies until then.
   */
  preferredEdition: CharacterEdition.optional(),
  allowLegacy: z.boolean().optional(),
  characterContent: CharacterContent.optional(),
  /**
   * Archived by the player (DESIGN.md §6.3), as a running campaign is: out of the Campaigns
   * page and the switcher until Show archived. An older build drops it when it saves, which only
   * shows the campaign again; refusing the whole file for it would cost more.
   */
  archived: z.boolean().optional(),
});
export type JoinedCampaign = z.infer<typeof JoinedCampaign>;
