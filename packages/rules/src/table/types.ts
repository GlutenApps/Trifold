import type { AreaOutline } from '../areaShapes';
import type { TableRoll } from './rolls';
import type { TablePicture } from './picture';
import type { SharedRoll, TalkUpdate } from './talk';
import type { FogShapeLike } from '../fog';
import type {
  CharacterContent,
  CompendiumRecord,
  MessageItem,
  PlayerSheet,
  TableNumbers,
} from '@trifold/schema';
import type { FindingAnswer } from '../character/check';
import type { SyncBase, SyncField, SyncValues } from './sync';

/**
 * A player's character's table numbers offered to the GM's PC card (docs/PLAYER-MODE.md, Sheet
 * updates; ADR 0071): its name, the numbers field for field, and its sheet link.
 */
export interface SheetOffer {
  name: string;
  numbers: TableNumbers;
  sheetUrl?: string;
  /** What happened to the character away from a Trifold table (ADR 0090), for the card. */
  status?: SheetOfferStatus;
}

/**
 * HP, temporary HP and conditions changed on the player's Library sheet since a table last set
 * them (ADR 0090): offered with the numbers, written to the card only when the GM accepts.
 */
export interface SheetOfferStatus {
  currentHp: number;
  tempHp: number;
  conditions: { name: string; level?: number }[];
}

/**
 * The player connector's data (docs/PLAYER-CONNECTOR.md, ADR 0043). The console pushes a
 * `TableSnapshot` to main; main turns it into one `ServerMessage` per device with `viewFor`, so
 * each browser receives only what it may see.
 */

export type Role = 'ally' | 'enemy' | 'neutral';
export type CreatureKind = 'pc' | 'npc';
/** A creature a phone can work on: a claimed PC or NPC, or a summon, which belongs to
 *  whoever holds its owner and is never claimed itself. A summon's id is its token's id. */
export type AnyCreatureKind = CreatureKind | 'summon';

export interface TableGrid {
  cellPx: number;
  offsetX: number;
  offsetY: number;
  color: string;
  opacity: number;
  visible: boolean;
}

/** A token on the live map, unfiltered: the server decides who sees it. */
export interface TableToken {
  id: string;
  kind: 'pc' | 'creature' | 'marker';
  x: number;
  y: number;
  footprint: 1 | 2 | 3 | 4;
  /** The label the TV shows (masked names already applied). */
  label: string;
  role: Role;
  hidden: boolean;
  dead: boolean;
  color?: string;
  /** `trifold-media://` URLs; main reads the files and serves them under its own paths. */
  artSrc?: string;
  glyphSrc?: string;
  /** The PC card or NPC this token stands for, when it is one. */
  creature?: { kind: AnyCreatureKind; id: string };
  /**
   * While a player drags it, `x` and `y` are where the drag is and this is where the token
   * stands: what a drop's stale check compares against.
   */
  restsAt?: { x: number; y: number };
}

/** The map scene live on the TV, or nothing. */
/** An area shape (ADR 0050), as every screen draws it. */
export interface TableArea {
  label: string;
  outline: AreaOutline;
  squares: Array<{ x: number; y: number }>;
}

export interface TableScene {
  id: string;
  title: string;
  width: number;
  height: number;
  backdrop: 'parchment' | 'stone' | 'dark';
  /** Whether the scene has a map image (a blank grid has none). */
  hasImage: boolean;
  grid: TableGrid;
  /** The fog when it is on; null when it is off or the scene has none. */
  fog: { enabled: true; shapes: FogShapeLike[] } | null;
  /** The DM's area shape on this map (ADR 0050): outline, covered squares and reading. */
  area?: TableArea;
  /** `mapImageKey(fog, image)`: which map image (picture and fog) goes with this state. */
  imageKey: string;
  tokenStyle: 'engraved' | 'flat' | 'twoTone' | 'plain';
  tokens: TableToken[];
}

/** A condition on a creature in the loaded fight; `id` is what removing it names. */
export interface CreatureCondition {
  id: string;
  name: string;
  level?: number;
}

/**
 * A creature's numbers and what its owner may change (PLAYER-CONNECTOR.md, "How a player's edit
 * travels").
 */
export interface CreatureStats {
  hp: { current: number; max: number; temp: number } | null;
  ac: number | null;
  conditions: CreatureCondition[];
  /** It has a combatant in the loaded fight. */
  inFight: boolean;
  /** The loaded fight is waiting for its initiative (PLAYER-CONNECTOR.md, "Initiative"). */
  needsInitiative: boolean;
  /**
   * Its place in the loaded fight's turn order, when it is one of these two: `now` on its turn,
   * `next` when Next turn would move to it. Only ever sent to the device that holds the creature
   * (PLAYER-CONNECTOR.md, "Your turn"), whether or not the TV shows the initiative strip.
   */
  turn?: 'now' | 'next';
  /**
   * A PC's death saves while it is at 0 HP in the loaded fight, as the GM's tracker keeps them
   * (PLAYER-CONNECTOR.md, "Death saves"); only ever sent to the device that holds it.
   */
  deathSaves?: { successes: number; failures: number };
  /** A PC the GM's tracker has dead in the loaded fight. */
  dead?: true;
  editable: { hp: boolean; maxHp: boolean; ac: boolean; conditions: boolean };
}

/** A PC card or NPC offered to players, with what its owner may see. */
export interface TableCreature extends CreatureStats {
  kind: AnyCreatureKind;
  id: string;
  name: string;
  portraitSrc?: string;
  /**
   * Offered in the picker now (PLAYER-CONNECTOR.md, "What can be claimed"); a claimed creature
   * keeps its claim either way.
   */
  claimable: boolean;
  /** An NPC kept as a PC's companion: claimed and released with that PC. */
  companionOf?: string;
  /** A summon's owner and state. */
  summon?: TableSummon;
  /** The record its stat block is, for an NPC or summon that has one. */
  statBlock?: TableStatBlock;
  /** A PC's: the GM's answers to its sheet's rules check (ADR 0086), for its device only. */
  approvals?: FindingAnswer[];
  /** A PC's card values, kept in step with its player's sheet (ADR 0093), for its device only. */
  card?: SyncValues;
  /** A PC's values both sides changed while apart, waiting for the GM to pick (ADR 0093). */
  pending?: SyncField[];
  /** A PC's: the player's character the card is for (ADR 0093), for its device only. */
  character?: string;
}

/**
 * A creature's stat block, by the GM's record id and key. A player's Trifold has it as shared
 * content, or in the bundled SRD (`statBlockRecordId`); the key is the fallback.
 */
export interface TableStatBlock {
  recordId: string;
  key: string;
}

export interface TableSummon {
  owner: { kind: CreatureKind; id: string };
  /** What it is, for the Companions tool's row ("Beast"). */
  type: string;
  persistent: boolean;
  /** Its owner's concentration broke and it was tied to it: the phone asks whether to remove it. */
  concentrationLost: boolean;
}

/** A creature the DM made summonable for this campaign. */
export interface SummonOption {
  key: string;
  name: string;
  type: string;
  ac: number | null;
  hp: number | null;
}

export type SummonMode = 'on' | 'approval' | 'off';

/** What the phone asks for when it summons (PLAYER-CONNECTOR.md, "Add options"). */
export interface SummonRequest {
  ownerKind: CreatureKind;
  ownerId: string;
  optionKey: string;
  count: number;
  initiative: 'shared' | 'own';
  /** Rounds it lasts in a fight; absent, until dismissed. */
  rounds?: number;
  concentration: boolean;
  persistent: boolean;
}

/** One chip of the TV's initiative strip, as the players see it (masked names, no hidden). */
export interface TableInitiativeEntry {
  id: string;
  name: string;
  role: 'ally' | 'enemy' | 'neutral';
  isPc: boolean;
  dead: boolean;
  /** 0–1, PCs only, and only when the health-bar overlay is on. */
  hpFraction?: number;
  bloodied: boolean;
}

/** A counter on the TV (ADR 0019). */
export interface TableCounter {
  id: string;
  name: string;
  value: number;
  max?: number;
  bound: 'min' | 'max' | null;
}

/** The timer on the TV (ADR 0021); `endsAt` is on the DM's clock. */
export interface TableTimer {
  id: string;
  name: string;
  status: 'idle' | 'running' | 'paused' | 'done';
  endsAt?: number;
  leftMs: number;
}

/**
 * What the TV shows over the scene (ADR 0046), the same for every device: each part only while
 * its overlay switch is on, and nothing behind a blackout.
 */
export interface TableOverlays {
  /** The scene's name over a map or image, when the TV shows it. */
  sceneTitle?: string;
  /** The initiative strip: whose turn it is and the order, as the TV shows it. */
  initiative?: { round: number; activeId: string | null; entries: TableInitiativeEntry[] };
  healthBars: boolean;
  /** The round, while a fight is on and the round counter overlay is on. */
  round?: number;
  timer: TableTimer | null;
  counters: TableCounter[];
}

/**
 * A campaign's rules and Player Character Content (ADR 0086), sent to a player's Trifold when it
 * connects: what its builder reads for a character built for the campaign.
 */
export interface TableCampaignRules {
  preferredEdition: '2024' | '2014';
  allowLegacy: boolean;
  characterContent?: CharacterContent;
}

export interface TableSnapshot {
  campaignId: string;
  campaignName: string;
  rules?: TableCampaignRules;
  /**
   * Changes whenever what the campaign shares with its players may have (ADR 0060): the DM's
   * choices and which NPCs point at which stat blocks. Main reads the content itself.
   */
  sharedKey?: string;
  /**
   * Whether the DM is live (ADR 0046). Not live, phones get no map and no screen and say they
   * are waiting; absent counts as live.
   */
  live?: boolean;
  scene: TableScene | null;
  /** What the TV shows when it is not a map: a title card, an image or the break screen. */
  screen?: TableScreen | null;
  /** What the TV shows over the scene; absent when not live or blacked out. */
  overlays?: TableOverlays;
  creatures: TableCreature[];
  /**
   * PC cards that left the campaign (ADR 0093), out of `creatures`: main releases a device's
   * claim on one and tells the device `removed` once it is connected.
   */
  left?: { id: string; name: string; character?: string }[];
  /**
   * The campaign's other PC cards, by name: neither offered nor held, or left. Old conversations
   * still name them (audit msg-player#14).
   */
  otherPcs?: { id: string; name: string }[];
  /** The DM's summon list. */
  summonOptions?: SummonOption[];
}

export interface Claim {
  creatureKind: CreatureKind;
  creatureId: string;
  deviceId: string;
}

// ---------- what a browser receives ----------

export interface ClientToken {
  id: string;
  kind: 'pc' | 'creature' | 'marker';
  x: number;
  y: number;
  footprint: 1 | 2 | 3 | 4;
  label: string;
  role: Role;
  dead: boolean;
  color?: string;
  artUrl?: string;
  glyphUrl?: string;
  /** One of this device's creatures. */
  mine: boolean;
  /** Under fog: only ever sent to its owner (PLAYER-CONNECTOR.md, "Server-side filtering"). */
  fogged?: boolean;
  /** Another device is dragging it: its name. */
  movingBy?: string;
}

export interface ClientMap {
  id: string;
  title: string;
  width: number;
  height: number;
  backdrop: 'parchment' | 'stone' | 'dark';
  /** Whether the scene has a map picture (a blank grid has none), so a phone can show it loading. */
  hasImage: boolean;
  /**
   * The fogged map image (PLAYER-CONNECTOR.md, "The fogged map image"), absent until the console
   * has drawn it.
   */
  imageUrl?: string;
  grid: TableGrid;
  fog: FogShapeLike[] | null;
  /** The DM's area shape (ADR 0050), drawn under the fog. */
  area?: TableArea;
  tokenStyle: 'engraved' | 'flat' | 'twoTone' | 'plain';
  tokens: ClientToken[];
}

export interface CreatureView extends CreatureStats {
  kind: AnyCreatureKind;
  id: string;
  name: string;
  portraitUrl?: string;
  /** Its token on the live map, when the device can see it there. */
  tokenId?: string;
  /** The DM has locked its movement (everyone's, or this creature's). */
  movementLocked: boolean;
  /** The PC it is a companion of, when it is one. */
  companionOf?: string;
  summon?: TableSummon;
  /** Its stat block (an NPC's or a summon's), which the player's Trifold may show. */
  statBlock?: TableStatBlock;
  /** A PC's: the GM's answers to its sheet's rules check (ADR 0086). */
  approvals?: FindingAnswer[];
  /** A PC's card values (ADR 0093): what the player's Trifold keeps its sheet in step with. */
  card?: SyncValues;
  /** A PC's values waiting for the GM to pick between the sheet's and the card's (ADR 0093). */
  pending?: SyncField[];
  /**
   * A PC's: the player's character its card is for (ADR 0093), by its id in the player's
   * Library. The player's Trifold pairs the PC with that character by it.
   */
  character?: string;
}

export interface PickerEntry {
  kind: CreatureKind;
  id: string;
  name: string;
  portraitUrl?: string;
  /** Claimed by another device. */
  inUse: boolean;
  /** The device holding it is connected now: tapping it is a takeover, not a reclaim. */
  holderOnline: boolean;
}

/** How a claimed character is got back (Claiming, reclaiming and releasing). */
export type ReclaimMode = 'open' | 'pin' | 'approval';

export interface ClientView {
  campaignName: string;
  /** Whether the DM is live (ADR 0046); not live, the phone waits instead of showing the table. */
  live: boolean;
  mine: CreatureView[];
  /**
   * What the device can pick, without what it holds. A device holding creatures gets it too
   * (ADR 0091), for a player taking a second character; an older GM sends it empty then.
   */
  picker: PickerEntry[];
  map: ClientMap | null;
  /** The TV's other screens, when no map is up (title, image, break). */
  screen?: ClientScreen | null;
  /** The TV's overlays (scene title, initiative, round, timer, counters), as the TV shows them. */
  overlays?: TableOverlays;
  /** The campaign's reclaim mode, so the picker knows to ask for a PIN or to wait. */
  reclaimMode: ReclaimMode;
  /** Summoning: what can be added, whether it may, and how many per character. */
  summoning?: { mode: SummonMode; cap: number; options: SummonOption[] };
  /**
   * The GM keeps each player's table rolls to that player and the GM (ADR 0099): this device
   * hears only its own. Absent, every device holding a creature hears every roll.
   */
  rollsPrivate?: boolean;
}

/** A player's change to one of their creatures. HP and temp HP are changes. */
export type TableIntent =
  | { kind: 'hp'; delta: number }
  | { kind: 'temp'; delta: number }
  /** Temp HP set to a value (0 clears it): temp HP never stacks, so this is safe absolute. */
  | { kind: 'setTemp'; value: number }
  | { kind: 'maxHp'; value: number }
  | { kind: 'ac'; value: number }
  | { kind: 'addCondition'; name: string; level?: number }
  | { kind: 'removeCondition'; id: string }
  | { kind: 'initiative'; value: number }
  /** A new name for a PC, from the phone page (DESIGN §10 item 26, ADR 0102). */
  | { kind: 'rename'; name: string };

export type ServerMessage =
  /**
   * Sent on connect, so the browser answers with the token it stored for this campaign. `now` is
   * the DM's clock, so a phone can count down to the DM's times (the break timer) on its own.
   */
  | {
      type: 'campaign';
      campaignId: string;
      campaignName: string;
      now: number;
      /** The table's protocol and app version (ADR 0076); absent from tables older than the check. */
      protocol?: number;
      appVersion?: string;
      /** The campaign's rules and setting (ADR 0086); absent from tables older than the setting. */
      rules?: TableCampaignRules;
      /**
       * The table adds a player's characters itself, and pairs cards by `character` (ADR 0093).
       * Absent from older tables, whose GM adds each new PC by hand.
       */
      addsCharacters?: boolean;
      /**
       * The table takes a player's character picture for their PC (`picture`, ADR 0101). Absent
       * from older tables, which would refuse the message.
       */
      takesPictures?: boolean;
      /** The table keeps messages (ADR 0103). Absent from older tables, which would refuse them. */
      messages?: boolean;
      /**
       * The table answers a `messageSend` that carries a `clientId` with `messageSent` once the
       * message is kept, or names the id in its `error`. Absent from older tables, which answer
       * a refusal only.
       */
      confirmsSends?: boolean;
      /**
       * The same for `conversationStart`, `conversationAdd` and `messageItem` (audit
       * msg-player#9). Absent from older tables, which answer those with nothing on success.
       */
      confirmsAll?: boolean;
      /**
       * The table names an `intent`'s or a `picture`'s `clientId` in the `error` that refuses
       * it, so a page can tell its own refusal from another's (audit player-ui-web#8).
       */
      confirmsEdits?: boolean;
    }
  | ({ type: 'state' } & ClientView)
  /** A new device token, sent once right after a first claim. */
  | { type: 'token'; token: string; campaignId: string }
  /** A refusal; `clientId` names the message it refuses, when it was one that carried one. */
  | { type: 'error'; message: string; clientId?: string }
  /** The message the page sent with this `clientId` is kept (`confirmsSends`). */
  | { type: 'messageSent'; clientId: string }
  /** Approval mode: the DM has been asked. */
  | { type: 'waiting'; creatureName: string }
  /** Switch character released these; Undo takes them back for a few seconds. */
  | { type: 'released'; names: string[]; undoMs: number }
  /** A drag this device started may go on. */
  | { type: 'grabbed'; tokenId: string }
  /** A drag is over without moving the token: refused, expired or taken by the DM. */
  | { type: 'dragEnded'; tokenId: string; reason: string }
  /** The DM pressed Stop or closed the campaign. */
  | { type: 'closed' }
  /**
   * The table is still there: sent with each heartbeat to a page that said `ticks` in its hello
   * (audit msg-player#4). A browser cannot see the socket's pings.
   */
  | { type: 'tick' }
  /**
   * A roll made at the table (ADR 0059), sent to every device holding a creature, or only to the
   * device that rolled while the GM keeps players' rolls apart (ADR 0099). `mine` marks it for
   * the device that rolled; tables older than ADR 0099 leave it out.
   */
  | { type: 'rolled'; roll: TableRoll; mine?: boolean }
  /**
   * What the campaign shares with its players changed, or this is what it is now (ADR 0060):
   * a player's Trifold holding a different hash fetches `/shared`. Empty means nothing is shared.
   */
  | { type: 'shared'; hash: string }
  /**
   * The GM took (or kept their own) numbers a `sheetOffer` sent (ADR 0071), for the PC it names
   * (ADR 0091; absent from tables older than that).
   */
  | { type: 'sheetAnswer'; accepted: boolean; creatureId?: string }
  /**
   * A PC this device held, or was paired with, is out of the campaign (ADR 0093): the GM removed
   * it, or the player's own `leave` was done. `character` is the player's character the card was
   * for, when the card knew it.
   */
  | { type: 'removed'; creatureId: string; name: string; character?: string }
  /** Messages (ADR 0103): see `TalkUpdate`. */
  | TalkUpdate;

export type ClientMessage =
  /**
   * `app` is the device's Trifold version and `accepts` the attachment kinds it shows
   * (`MESSAGE_ATTACHMENT_KINDS`), both optional (ADR 0076): a table sends a kind a device does
   * not name as text.
   */
  | {
      type: 'hello';
      token?: string;
      app?: string;
      accepts?: string[];
      /** The `resume` of the last list this page was sent (audit msg-gm#4). */
      talkResume?: string;
      /** The page wants a `tick` with each heartbeat, to tell a dead link (audit msg-player#4). */
      ticks?: boolean;
    }
  /** A first claim, a reclaim or a takeover: the server decides which. */
  | {
      type: 'claim';
      creatureKind: CreatureKind;
      creatureId: string;
      label?: string;
      pin?: string;
    }
  | {
      type: 'intent';
      creatureKind: AnyCreatureKind;
      creatureId: string;
      intent: TableIntent;
      /** The page's name for it: a table that `confirmsEdits` names it in a refusal. */
      clientId?: string;
    }
  /** Switch character: release everything this device holds. */
  | { type: 'switch' }
  | { type: 'undo' }
  /** Stop waiting for the DM's approval. */
  | { type: 'cancel' }
  /** Movement: ask to drag, show where it is, keep the lock, put it down or let go. */
  | { type: 'grab'; tokenId: string }
  /** Where the token is planned to go; `from` is where the move began, for the TV's ruler. */
  | { type: 'preview'; tokenId: string; x: number; y: number; from?: { x: number; y: number } }
  | { type: 'hold'; tokenId: string }
  | { type: 'drop'; tokenId: string; x: number; y: number; from: { x: number; y: number } }
  | { type: 'letGo'; tokenId: string }
  /** Release one companion on its own. */
  | { type: 'releaseOne'; creatureKind: CreatureKind; creatureId: string }
  /** Summoning: bring creatures into play, take one out, keep one after concentration. */
  | ({ type: 'summon' } & SummonRequest)
  | { type: 'dismiss'; tokenId: string }
  | { type: 'keepSummon'; tokenId: string }
  /**
   * A Table roll (ADR 0059): the roller's syntax; the DM's Trifold makes the roll. A roll from a
   * sheet (ADR 0075) says what it is for ("Stealth check"); an initiative roll names the creature
   * whose initiative it is, and the DM's Trifold enters the total as that creature's initiative.
   * `as` names which of the device's creatures rolled (ADR 0091), for a player holding two PCs;
   * without it, or naming one the device does not hold, the roll is named for its first PC.
   */
  | {
      type: 'roll';
      expression: string;
      for?: string;
      initiative?: { creatureKind: AnyCreatureKind; creatureId: string };
      as?: { creatureKind: AnyCreatureKind; creatureId: string };
    }
  /**
   * The held PC's numbers from the player's linked character, for the GM to accept (ADR 0071).
   * Without `creatureId`, the device brings the character as a new PC (ADR 0072, ADR 0093): the
   * table adds it, or gives back its card; `label` is the name the GM's device list shows.
   */
  | {
      type: 'sheetOffer';
      creatureId?: string;
      offer: SheetOffer;
      label?: string;
      /**
       * What the sheet and the card last showed (ADR 0093): with it, the GM's Trifold writes what
       * only the sheet changed and asks the GM about what both changed. Without it, from an older
       * Trifold, every value that differs is the GM's to pick.
       */
      base?: SyncBase;
      /**
       * The player's character it comes from, by its id in their Library (ADR 0093). Without
       * `creatureId`, the table adds it as a PC at once, or gives back the card it already has
       * for it; with one, the card learns which character it is for.
       */
      character?: string;
    }
  /**
   * The held PC's sheet from the player's linked character, for the GM to read on the PC card
   * (ADR 0078); null when the player unlinks it. It changes nothing on the card.
   */
  | { type: 'sheetShare'; creatureId: string; character: PlayerSheet | null }
  /**
   * The picture of the player's character, for the held PC's portrait and token art (ADR 0101):
   * sent when it changes, fitted by the sender to `PICTURE_EDGE` and `PICTURE_BYTES`.
   */
  | { type: 'picture'; creatureId: string; picture: TablePicture; clientId?: string }
  /**
   * The player took their character out of the campaign (ADR 0093): the PC leaves the party and
   * its card is kept for the GM under Left the campaign. From the device holding it, or naming
   * the character the card is for; answered with `removed`.
   */
  | { type: 'leave'; creatureId: string; character: string }
  /**
   * Send to your GM (ADR 0086): one of the player's homebrew records, for the GM to read on
   * Shared sources and accept as their own homebrew or decline. Never a creature.
   */
  | { type: 'homebrewOffer'; record: CompendiumRecord }
  /**
   * A message (ADR 0103) written as `as`, a PC this device holds: to a conversation it is a
   * member of, or without `conversationId` to its own conversation with the GM.
   */
  | {
      type: 'messageSend';
      as: string;
      conversationId?: string;
      /** The page's own name for this send, which the table's answer gives back. */
      clientId?: string;
      /** Empty only beside a picture or a roll. */
      text: string;
      /**
       * One of these at most (ADR 0103): a picture fitted on the device; `roll`, an expression the
       * table rolls into the conversation, as a table roll is made but shown nowhere else; or
       * `sharedRoll`, a roll from the device's roll log; or `record`, a compendium record the
       * player can open, sent as it is; or `item`, an item given from the player's Trifold sheet,
       * offered until it is taken.
       */
      picture?: TablePicture & { width?: number; height?: number };
      roll?: string;
      sharedRoll?: SharedRoll;
      record?: CompendiumRecord;
      item?: MessageItem;
    }
  /** `as` has read a conversation up to this message. */
  | { type: 'messageRead'; as: string; conversationId: string; upTo: string }
  /** A group started by a player (ADR 0103): `as` and `members`, the GM always in it. */
  | {
      type: 'conversationStart';
      as: string;
      members: string[];
      title?: string;
      text: string;
      /** The page's name for it: a table that `confirmsAll` answers as for `messageSend`. */
      clientId?: string;
    }
  /** The player who started a group adds members to it. */
  | {
      type: 'conversationAdd';
      as: string;
      conversationId: string;
      members: string[];
      clientId?: string;
    }
  /** Older messages of a conversation, before the one named. */
  /** Older messages than `before`; without it, the latest (a conversation sent empty). */
  | { type: 'messageHistory'; conversationId: string; before?: string }
  /**
   * `as` takes a message's item (ADR 0103), onto `characterId`'s sheet on a player's Trifold, or
   * takes back an item `as` gave.
   */
  | {
      type: 'messageItem';
      as: string;
      conversationId: string;
      messageId: string;
      action: 'take' | 'return';
      characterId?: string;
      clientId?: string;
    };

/** What main hands the console to do about summons. */
export type TableSummonEvent =
  | ({ kind: 'spawn'; deviceLabel: string } & SummonRequest)
  | { kind: 'dismiss'; tokenId: string; deviceLabel: string }
  | { kind: 'keep'; tokenId: string };

/** What main hands the console about a token being moved by a player. */
export type TableTokenEvent =
  | {
      kind: 'preview';
      tokenId: string;
      x: number;
      y: number;
      deviceLabel: string;
      /** Where the move began: the TV draws the ruler from here. */
      from?: { x: number; y: number };
    }
  | { kind: 'previewEnd'; tokenId: string }
  | { kind: 'move'; tokenId: string; x: number; y: number; deviceLabel: string };

/** The TV's non-map screens, as the console pushes them (player connector, all screen types). */
export type TableScreen =
  | {
      kind: 'title';
      id: string;
      title: string;
      subtitle?: string;
      backdrop: 'parchment' | 'stone' | 'dark';
    }
  | { kind: 'image'; id: string; title: string; src: string; width: number; height: number }
  | { kind: 'break'; title: string; subtitle?: string; endsAt?: number };

/** The same, as a phone receives it: an image scene's picture by the server's own path. */
export type ClientScreen =
  | Extract<TableScreen, { kind: 'title' | 'break' }>
  | { kind: 'image'; id: string; title: string; imageUrl: string; width: number; height: number };
