import type { AreaOutline } from '@trifold/rules';
import type {
  Adventure,
  AppConfig,
  Backdrop,
  Campaign,
  CharacterContent,
  CampaignCounter,
  CampaignExportOptions,
  CampaignTimer,
  CombatRole,
  CombatState,
  CompendiumRecord,
  Encounter,
  EncounterResult,
  FogShape,
  IconCredits,
  IconTables,
  LibrarySettings,
  Note,
  NoteTemplate,
  Character,
  CharacterEdition,
  NPC,
  PCCard,
  PinnedRoll,
  PlayerOverlays,
  PlayerSheet,
  SyncBase,
  SyncNotice,
  Message,
  Session,
  Playlist,
  RecordKind,
  Scene,
  Sheet,
  SceneImage,
  Source,
  TextSize,
  TokenStyle,
  Track,
} from '@trifold/schema';
import type {
  CameraRect,
  CombatSummary,
  ClientMessage,
  ClientView,
  ServerMessage,
  CreatureKind,
  ReclaimMode,
  TableIntent,
  TableRoll,
  TableSnapshot,
  TableTokenEvent,
  TableSummonEvent,
  SummonMode,
  SheetOffer,
  SharedRoll,
  SyncField,
  SyncValues,
  TableConversation,
  TalkState,
} from '@trifold/rules';

export type {
  CameraRect,
  CombatSummary,
  CombatSummaryEntry,
  ClientMap,
  ClientMessage,
  ClientScreen,
  ClientToken,
  ClientView,
  CreatureKind,
  CreatureView,
  PickerEntry,
  ReclaimMode,
  ServerMessage,
  TableIntent,
  TableRoll,
  TableCreature,
  TableOverlays,
  TableScene,
  TableSnapshot,
  TableToken,
  TableTokenEvent,
  TableSummonEvent,
  SummonMode,
  SummonOption,
  SummonRequest,
  SheetOffer,
} from '@trifold/rules';

/**
 * The one interface between the renderer and the main process (DESIGN.md §4.4).
 * The preload script turns it into `window.trifold` mechanically from `API_METHODS`, and the main
 * process registers one IPC handler per method from the same table. Add a method here, implement it
 * in the main process (`apps/desktop/src/main/api.ts`, or the module that builds its namespace, such
 * as `campaignApi.ts` or `musicApi.ts`), list it in `API_METHODS`, and the compile-time check below
 * fails until all three agree.
 */

/** Character files the Characters page leaves out (written by a newer Trifold, or damaged). */
export interface SkippedCharacters {
  newer: number;
  unreadable: number;
}

/** A character sheet read from a PDF (ADR 0073), before the player confirms it. */
export interface PdfSheetPreview {
  /** The file's name, without its folder. */
  fileName: string;
  /** The character's name on the sheet; empty when it had none. */
  name: string;
  edition: CharacterEdition;
  sheet: Sheet;
  /** Personality, backstory and appearance, for the character's notes. */
  notes: string;
  /** What could not be read, to show beside the preview. */
  warnings: string[];
}

export interface AppInfo {
  version: string;
  electron: string;
  chrome: string;
  node: string;
  platform: string;
  userDataPath: string;
  /**
   * Set when this computer's settings file (config.json) could not be used as usual: kept under
   * another name, or from a newer Trifold and so not saved to (DATA-FORMATS.md §5).
   */
  configNote: string | null;
}

/** OS settings pages the "Phone audio" guide opens (ADR 0007); see main/systemPages.ts. */
export type SystemPage = 'bluetooth' | 'bluetoothReceiverStore' | 'airplay' | 'sound';

/** A display from Electron's `screen`; `id` is what `LibrarySettings.playerDisplayId` stores. */
export interface DisplayInfo {
  id: number;
  /** 1, 2, … from left to right, the number Identify shows on each screen (ADR 0054). */
  number: number;
  /** "Display 2", with the monitor's own name after it when the OS gives one. */
  label: string;
  bounds: { x: number; y: number; width: number; height: number };
  scaleFactor: number;
  isPrimary: boolean;
  isInternal: boolean;
}

/** A Library opened on this computer before (Settings › Library, ADR 0054). */
export interface RecentLibrary {
  path: string;
  /** False when the folder is no longer there (a removed drive, a renamed folder). */
  exists: boolean;
}

/**
 * The search index's state: when `ok` is false, searches fail with `error` while the files still
 * work.
 */
export interface IndexInfo {
  ok: boolean;
  version: number;
  error: string | null;
}

export interface LibraryInfo {
  path: string;
  /** False when the folder could not be created or `library.json` failed to parse; see `error`. */
  ok: boolean;
  error: string | null;
  settings: LibrarySettings | null;
  index: IndexInfo;
  /**
   * A new Library waiting for its first-run choice (ADR 0077), Game master or Player, before
   * anything is added to it.
   */
  needsRole?: boolean;
}

/** The campaign's four overlay switches, and what the DM put on the TV besides. */
export interface PresenterOverlays extends PlayerOverlays {
  /** The counters the DM put on the TV (ADR 0019). */
  counters: boolean;
  /** The timer the DM put on the TV (ADR 0021). */
  timers: boolean;
}

export interface TitleCardScene {
  kind: 'title';
  id: string;
  title: string;
  subtitle?: string;
  backdrop?: Backdrop;
}

export interface ImageScene {
  kind: 'image';
  id: string;
  title: string;
  /** `trifold-media://` URL of the display-size copy. */
  imageUrl: string;
  width: number;
  height: number;
}

export interface LiveGrid {
  cellPx: number;
  offsetX: number;
  offsetY: number;
  color: string;
  opacity: number;
  /** False hides the lines on the TV; tokens still snap on the console. */
  visible: boolean;
}

/** A token as the TV sees it: hidden tokens are omitted, masked names already applied. */
export interface LiveToken {
  id: string;
  kind: 'pc' | 'creature' | 'marker';
  /** Grid units, top-left cell of the footprint. */
  x: number;
  y: number;
  footprint: 1 | 2 | 3 | 4;
  label: string;
  role: CombatRole;
  artUrl?: string;
  /** `trifold-media://icons/<name>.svg`, masked into the disc; custom art wins over it. */
  glyphUrl?: string;
  color?: string;
  dead: boolean;
}

export type { TokenStyle };

export interface MapScene {
  kind: 'map' | 'blankGrid';
  id: string;
  title: string;
  /** Absent for blank grids, which draw the backdrop instead. */
  imageUrl?: string;
  /** Map size in map pixels. */
  width: number;
  height: number;
  backdrop: Backdrop;
  grid: LiveGrid;
  tokens: LiveToken[];
  tokenStyle: TokenStyle;
  camera: CameraRect;
  /** Fog of war when it is on (ADR 0029): drawn opaque; tokens under it are already left out. */
  fog?: { shapes: FogShape[] };
}

export type LiveScene = TitleCardScene | ImageScene | MapScene;

export type Handout =
  { kind: 'text'; title: string; body: string } | { kind: 'image'; url: string; title?: string };

export interface BreakScreen {
  title: string;
  subtitle?: string;
  /** Milliseconds since epoch when the countdown ends; absent for no countdown. */
  endsAt?: number;
}

/** A counter on the TV (ADR 0019): at most three, in the DM's order. */
export interface LiveCounter {
  id: string;
  name: string;
  value: number;
  /** Shown as "value / max" when set. */
  max?: number;
  /** The bound it sits on, if any. */
  bound: 'min' | 'max' | null;
}

/**
 * A timer on the TV (ADR 0021). The player counts down from `endsAt` on its own clock, so the
 * console only sends a change when the timer is started, paused, reset or edited.
 */
export interface LiveTimer {
  id: string;
  name: string;
  status: 'idle' | 'running' | 'paused' | 'done';
  /** Milliseconds since the epoch when a running timer reaches zero. */
  endsAt?: number;
  /** Time left when not running. */
  leftMs: number;
}

/** Authoritative presenter state. Owned by the console, relayed by main, rendered by the player. */
export interface PresenterState {
  schemaVersion: 1;
  /**
   * Whether the table's output is on (ADR 0046): Go live opens the TV (on a second display, or
   * the one chosen in Settings) and lets phones see the table. Off, the TV is closed and phones
   * wait; the active scene stays set, ready for going live.
   */
  live: boolean;
  blackout: boolean;
  scene: LiveScene | null;
  /** Whether the scene title overlay applies to the live scene (global toggle + per-scene override). */
  showSceneTitle: boolean;
  overlays: PresenterOverlays;
  handout: Handout | null;
  breakScreen: BreakScreen | null;
  combat: CombatSummary | null;
  /** The counters marked Show on TV, in list order (ADR 0019). */
  counters: LiveCounter[];
  /** The one timer marked Show on TV, or null (ADR 0021). */
  timer: LiveTimer | null;
  /**
   * The movement ruler the DM is drawing on the live map (DESIGN.md §6.5), or null. Only one the
   * players may see is sent: never one that starts or ends under fog, nor one on a hidden token.
   */
  ruler?: LiveRuler | null;
  /** The area shape the DM drew on the live map (ADR 0050), or null. */
  area?: LiveArea | null;
  /**
   * The player connector's join code on the TV (ADR 0043), while Show join code on TV is
   * ticked: the address the QR encodes (always the IP) and the local name, when there is one.
   */
  joinCode?: { url: string; localUrl: string | null } | null;
  /** Milliseconds since epoch; lets the player ignore stale updates. */
  updatedAt: number;
}

/**
 * An area shape on the live map (ADR 0050), worked out by the console so every screen draws the
 * same: its outline in map pixels, the squares it covers (cell indices, at least half inside)
 * and its reading ("15-ft cone"). Visual only: it selects nothing.
 */
export interface LiveArea {
  sceneId: string;
  label: string;
  outline: AreaOutline;
  squares: Array<{ x: number; y: number }>;
}

/** A measurement on the live map: a line in map pixels and its length. */
export interface LiveRuler {
  sceneId: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
  squares: number;
}

export const initialPresenterState: PresenterState = {
  schemaVersion: 1,
  live: false,
  blackout: true,
  scene: null,
  showSceneTitle: true,
  overlays: {
    sceneTitle: true,
    initiativeStrip: true,
    pcHealthBars: false,
    roundCounter: true,
    counters: true,
    timers: true,
  },
  handout: null,
  breakScreen: null,
  combat: null,
  counters: [],
  timer: null,
  ruler: null,
  updatedAt: 0,
};

// ---------- backups (DESIGN.md §4.2, CLAUDE.md ground rule 6) ----------

export interface BackupInfo {
  /** File name inside Library/backups. */
  name: string;
  sizeBytes: number;
  createdAt: string;
  kind: 'daily' | 'manual' | 'quit' | 'preRestore';
}

/**
 * A restore that stopped part-way (`RestoreInterrupted`, or the app closing during one): its two
 * working folders are still in the Library root and the Library may be part old, part backup.
 */
export interface InterruptedRestore {
  /** The restore's id, the UTC stamp it began at and a random suffix. */
  id: string;
  /** When it began, ISO 8601 UTC. */
  startedAt: string;
  /** The pre-restore backup made just before it, which brings the Library back; null if none. */
  safety: string | null;
  /** Its working folders in the Library root: what it replaced, then what had not moved in. */
  folders: string[];
}

/** `manifest.json` at the root of every backup zip and campaign export (ADR 0015). */
export interface BackupManifest {
  kind: 'library' | 'campaign';
  appVersion: string;
  librarySchemaVersion: number;
  campaignSchemaVersion: number;
  createdAt: string;
  counts: { campaigns: number; homebrew: number; sources: number };
  /** Campaign exports: which campaign, and how it was exported. */
  campaign?: {
    id: string;
    name: string;
    pcs: number;
    options: CampaignExportOptions;
    /** Its Player Character Content (ADR 0086), for the import to show; absent before it. */
    characterContent?: CharacterContent;
    /** The books it shares with players, by key and name (ADR 0086, books a Library lacks). */
    sharedBooks?: Array<{ key: string; name: string }>;
  };
}

/** How a campaign starts (ADR 0086): the Player Character Content the GM picked. */
export interface CampaignStartOptions {
  characterContent?: CharacterContent;
}

/** A zip picked with Restore from file, read before anything is changed. */
export interface BackupFileInfo {
  path: string;
  name: string;
  sizeBytes: number;
  /** Null for a zip made before manifests (it restores as before). */
  manifest: BackupManifest | null;
  /** Why it cannot be restored (made by a newer Trifold, not a Library backup); null when it can. */
  problem: string | null;
}

/** The update check (ADR 0034): the DM's choice, the last answer and what it found. */
export interface UpdateStatus {
  /** The running build's version. */
  current: string;
  /** The update check is on (at launch, then daily while open). */
  enabled: boolean;
  /** The Library's one-time question was answered. */
  asked: boolean;
  /** A check is on its way. */
  checking: boolean;
  lastCheckAt: string | null;
  /** A release newer than the running build, from the last answer; null when there is none. */
  available: AppConfig['updates']['available'];
  /** `available` was dismissed in the top bar; Settings still shows it. */
  dismissed: boolean;
  /** The last check's failure, cleared by the next answer. */
  lastError: string | null;
  /**
   * How this build updates (ADR 0045): `install` downloads the installer in the background and
   * installs it when the DM restarts (the installed Windows build); `browser` opens the release
   * page (macOS, the portable exe, a Store build).
   */
  mode: 'install' | 'browser';
  /** The installer for `available`, in `install` mode; idle otherwise. */
  download: UpdateDownload;
}

/** The background download of an update's installer (ADR 0045). */
export interface UpdateDownload {
  /** `ready`: downloaded and verified, waiting for Restart to update. */
  state: 'idle' | 'downloading' | 'ready' | 'failed';
  /** 0–100 while downloading. */
  percent: number;
  /** Why the last download failed; it is tried again with the next check. */
  error: string | null;
}

/** The second backup location (ADR 0015). */
export interface BackupCopyStatus {
  /** The folder the DM chose; null when copying is off. */
  folder: string | null;
  /** Where this Library's zips land inside it. */
  target: string | null;
  lastCopyAt: string | null;
  /** The last copy's failure, cleared by the next success. */
  lastError: string | null;
}

// ---------- music (DESIGN.md §6.6) ----------

export interface TrackView extends Track {
  /** False when the file is missing; the track stays listed (DATA-FORMATS.md §5.5). */
  available: boolean;
}

export interface MusicLibraryView {
  folders: string[];
  tracks: TrackView[];
  lastScanAt: string | null;
}

export interface MusicScanProgress {
  phase: 'listing' | 'reading' | 'done';
  /** Files read so far and files found in the folders. */
  read: number;
  found: number;
  added: number;
  current?: string;
  /** On `done`: tracks relinked to a renamed or moved file, and tracks whose file is gone. */
  renamed?: number;
  removed?: number;
}

/** A music file, streamed by main from wherever the track lives. */
export function trackUrl(trackId: string): string {
  return `${MEDIA_SCHEME}://track/${encodeURIComponent(trackId)}`;
}

/** Media inside the Library is served to the renderer over this scheme (main registers it). */
export const MEDIA_SCHEME = 'trifold-media';

/** A bundled game-icons glyph, served by main from resources/icons/glyphs.json. */
export function iconUrl(name: string): string {
  return `${MEDIA_SCHEME}://icons/${encodeURIComponent(name)}.svg`;
}

/** What the About page shows for the icon set (DESIGN.md §6.8). */
export interface IconCreditsInfo extends IconCredits {
  icons: number;
}

/**
 * A file anywhere in the Library (creature art, ADR 0033). `version` changes the URL when the
 * file is replaced, so a picture that changed is never served from cache.
 */
export function libraryUrl(relativePath: string, version?: number): string {
  const parts = relativePath.split('/').map(encodeURIComponent);
  return `${MEDIA_SCHEME}://library/${parts.join('/')}${version ? `?v=${version}` : ''}`;
}

/** Art for a compendium creature (ADR 0033): one picture per kind and key, Library-wide. */
export interface CreatureArt {
  kind: RecordKind;
  key: string;
  /** Library-relative, `art/<kind>/<key>.png`. */
  path: string;
  /** When the file was written, for the URL. */
  version: number;
}

/** An image in a folder offered for Add from folder, with the name matched against creatures. */
export interface ArtFolderFile {
  path: string;
  /** The file name without its extension, as written. */
  name: string;
}

/**
 * A picture for a message (ADR 0103), already shrunk and copied into the open campaign's
 * `messages/pictures/`: `path` is campaign-relative, for `mediaUrl`.
 */
export interface MessagePictureFile {
  path: string;
  width: number;
  height: number;
}

/**
 * A picture put into a note (DESIGN.md §6.3), already shrunk and copied into the open campaign:
 * `path` is campaign-relative (`images/<id>.jpg`), as the note's markdown holds it.
 */
export interface NotePicture {
  path: string;
  /** The file's name without its extension, for the picture's alt text; empty when it had none. */
  alt: string;
  width: number;
  height: number;
}

/**
 * A file inside `campaigns/<slug>/` (a scene image, token art), served by main from the open
 * Library.
 */
export function mediaUrl(campaignSlug: string, relativePath: string): string {
  const parts = [`campaigns`, campaignSlug, ...relativePath.split('/')].map(encodeURIComponent);
  return `${MEDIA_SCHEME}://library/${parts.join('/')}`;
}

// ---------- phone audio receiver (ADR 0007, Windows) ----------

/** A paired phone Windows can receive audio from. */
export interface PhoneAudioDevice {
  id: string;
  name: string;
}

/** A phone that has been connected before; shown first and connectable in one click. */
export interface RememberedPhone extends PhoneAudioDevice {
  lastConnectedAt: string;
}

export type PhoneAudioState = 'off' | 'connecting' | 'connected' | 'reconnecting' | 'failed';

/** Where the table's music comes from: Trifold's own player, or the phone through this computer. */
export type AudioSource = 'computer' | 'phone';

export interface PhoneAudioStatus {
  /** False where the OS cannot do this (macOS: the guide points at AirPlay instead). */
  supported: boolean;
  state: PhoneAudioState;
  /** The phone being connected, connected or retried; null when off. */
  device: PhoneAudioDevice | null;
  /** Why it failed or what it is waiting for, for the status line. */
  detail: string | null;
  remembered: RememberedPhone[];
  /** Chosen on the Music tool and remembered per machine. */
  source: AudioSource;
}

// ---------- sources and compendium (DESIGN.md §6.1) ----------

/** A book across the imported files (ADR 0061): the unit Library › Compendium › Sources manages. */
export interface BookSummary {
  /** `bookKey(name)`, or `file:<sourceId>` for a file's records that name no book. */
  key: string;
  name: string;
  /** The records of one file that name no book. */
  unnamed: boolean;
  /** Bracketed tags in the name, such as `Third Party`. */
  tags: string[];
  records: number;
  counts: Partial<Record<RecordKind, number>>;
  editions: { '2024': number; '2014': number; unknown: number };
  /** The imported files that hold a copy, with how many of its records each holds. */
  files: Array<{ id: string; name: string; records: number }>;
  /** Starred books answer first, after homebrew. */
  starred: boolean;
  /** Left out of the compendium. */
  off: boolean;
}

/** One copy of a record that is in more than one place (ADR 0063). */
export interface DuplicateCopy {
  recordId: string;
  /** `copyKey`: the file, the book and the edition. */
  copy: string;
  sourceName: string;
  /** The book's name, or '' when the record names none. */
  book: string;
  edition: string;
  homebrew: boolean;
  /** A copy in the bundled SRD, labelled "SRD" whatever book it names. */
  srd?: boolean;
  starred: boolean;
}

/** A record that is in more than one place, and which copy answers (ADR 0063). */
export interface DuplicateGroup {
  /** `kind|key`. */
  group: string;
  kind: RecordKind;
  name: string;
  /** Every copy, the one that answers first. */
  copies: DuplicateCopy[];
  /** The copy the GM chose, or null when the usual order decides. */
  chosen: string | null;
  /** Why the first copy answers. */
  reason: 'chosen' | 'homebrew' | 'starred' | 'order';
  /**
   * Whether two copies of the same edition disagree in their numbers or rules text, rather than
   * being one record reprinted in several places.
   */
  differ: boolean;
  /** The numbers that differ, such as `CR 13` and `CR 23`, when they do. */
  numbers?: string[];
}

export interface DuplicateQuery {
  kind?: RecordKind;
  text?: string;
  /** Every group, only those the GM settled, or only those left to the usual order. */
  show?: 'all' | 'settled' | 'unsettled';
  /** Only records whose copies disagree (the default), or reprints too. */
  copies?: 'differ' | 'all';
  offset?: number;
  limit?: number;
}

/** What Export for players puts in a pack beyond homebrew and creatures (ADR 0064). */
export interface PlayerPackOptions {
  /** Shared imported sources to include; the rest are listed by name only. */
  sourceIds: string[];
  /** Shared collections to include. */
  collectionIds: string[];
  /** Shared books to include (ADR 0067). */
  bookKeys?: string[];
}

/** A player pack, read but not opened yet (ADR 0064). */
export interface PlayerPackInfo {
  path: string;
  campaignId: string;
  campaignName: string;
  records: number;
  createdAt: string;
  /** Imported sources the campaign uses that the pack leaves out, by name. */
  sourcesNotIncluded: string[];
  /** This Library has joined the campaign already. */
  joined: boolean;
  /** This Library holds newer shared content for the campaign than the pack's. */
  older: boolean;
}

export type OpenPackResult =
  | { ok: true; campaign: JoinedSummary; records: number }
  | { ok: false; reason: 'older' | 'unreadable'; message: string };

/** Shared sources across the Library (ADR 0060), for Library › Compendium › Sources. */
export interface SharingOverview {
  /** Imported source id → the ids of the campaigns that share it with their players. */
  bySource: Record<string, string[]>;
  /** Collection id → the ids of the campaigns that share it with their players (ADR 0062). */
  byCollection: Record<string, string[]>;
  /** Book key → the ids of the campaigns that share it with their players (ADR 0067). */
  byBook: Record<string, string[]>;
  /** Campaign id → how many homebrew records it shares. */
  homebrewByCampaign: Record<string, number>;
}

/**
 * What exporting the homebrew or a campaign's creatures as compendium XML would write (DESIGN.md
 * §6.2, DATA-FORMATS.md §2.15, ADR 0098), read before the save dialog so the panel can warn first.
 */
export interface XmlExportPreview {
  sourceName: string;
  /** Records the file will hold, by kind. */
  written: Partial<Record<RecordKind, number>>;
  /** Records the format has no element for (conditions, rules), by kind. */
  leftOut: Partial<Record<RecordKind, number>>;
  /**
   * Copies of records from sources outside the SRD (DESIGN.md §8), and the names of those
   * sources. A copy whose original's source is gone counts, unnamed.
   */
  userContent: { records: number; sources: string[] };
}

/** A written compendium XML file. */
export interface XmlExportResult {
  path: string;
  written: Partial<Record<RecordKind, number>>;
  /** Records written under a numbered name because another of their kind had theirs. */
  renamed: number;
}

/** A source on disk plus whether its records predate the current importer. */
export interface SourceSummary extends Source {
  /**
   * Imported with an older parser, and its original file is kept, so Re-parse can bring its
   * records up to date. A file imported with a campaign keeps no original and is never stale.
   */
  stale: boolean;
  /** Ships with the app (SRD); cannot be removed or re-parsed, only switched off. */
  bundled: boolean;
  /**
   * Imported files only (ADR 0028): the books the file names, and per kind how many names
   * appear twice from different books with nothing marking which copy is 2024 rules.
   */
  review?: {
    books: Array<{ name: string; records: number }>;
    duplicates: Partial<Record<string, number>>;
  };
}

/** One attribution block for the About page (DESIGN.md §6.1). */
export interface AttributionEntry {
  sourceId: string;
  name: string;
  statement: string;
  licenses: Array<{ key: string; name: string; text: string }>;
  permalink: string;
}

/**
 * Compendium import phases, in order; `bytesRead` counts the hash pass, then starts over for
 * parsing.
 */
export interface ImportProgress {
  phase: 'hashing' | 'copying' | 'parsing' | 'writing' | 'indexing' | 'done';
  records: number;
  bytesRead: number;
  totalBytes: number;
}

export interface ImportReport {
  sourceId: string;
  name: string;
  /**
   * `unchanged`: same file hash and current importer, nothing written. `updated`: an existing
   * source re-parsed, with `diff`. `imported`: a new source.
   */
  status: 'imported' | 'updated' | 'unchanged';
  counts: Partial<Record<RecordKind, number>>;
  warnings: string[];
  durationMs: number;
  diff?: { added: number; changed: number; removed: number };
}

/**
 * A compendium search as the renderer asks it. The campaign scope (which campaign source, books
 * and content set answer) is main's to add: see `QueryScope` in main's index.
 */
export interface CompendiumQuery {
  kind: RecordKind;
  text?: string;
  sourceIds?: string[];
  /** Only these books (ADR 0061), by `bookKey`, or `unnamedBookKey` for a file's unnamed records. */
  bookKeys?: string[];
  edition?: 'all' | '2024' | '2014';
  crMin?: number;
  crMax?: number;
  type?: string;
  size?: string;
  environment?: string;
  npc?: 'any' | 'only' | 'exclude';
  level?: number;
  includeDisabled?: boolean;
  /**
   * Records sharing a key collapse to one row (DESIGN.md §7.2) unless `collapse` is false;
   * pickers that must reach one exact record turn it off. `preferEdition` names the edition
   * whose record heads a collapsed row when it exists; defaults to 2024.
   */
  collapse?: boolean;
  preferEdition?: CharacterEdition;
  /**
   * The campaign whose Player Character Content limits the search (ADR 0086): the builder, Level
   * up and the rules check pass a character's campaign, the GM's own or a joined one, and null
   * for a character built for no campaign, which reads the whole Library. Absent, a search is
   * scoped to the open campaign as usual.
   */
  contentFor?: string | null;
  limit?: number;
  offset?: number;
}

/** One list row; read straight from index columns, never from record JSON. */
export interface CompendiumRow {
  id: string;
  kind: RecordKind;
  key: string;
  name: string;
  displayName: string;
  sourceId: string;
  sourceName: string;
  edition: string;
  /** Every edition the row stands for, this record's first; more than one means a switch. */
  editions: string[];
  /**
   * The other records behind a collapsed row, highest-priority source first (ADR 0027): the
   * list's "+" says they exist. Empty when the row stands alone or collapsing is off.
   */
  otherVersions: Array<{ sourceName: string; edition: string }>;
  cr: string | null;
  type: string | null;
  /** A monster's type tag, `goblinoid` in `humanoid (goblinoid)`; absent without one. */
  subtype?: string;
  size: string | null;
  environment: string | null;
  isNpc: boolean;
  level: number | null;
  typeCode: string | null;
  rarity: string | null;
}

/** One global-search hit from the compendium (ADR 0017): a row plus how its name matched. */
export interface CompendiumSuggestion extends CompendiumRow {
  tier: 'exact' | 'prefix' | 'word' | 'substring';
}

/** A record whose text holds the phrase (ADR 0017): a row plus the phrase in context. */
export interface CompendiumTextHit extends CompendiumRow {
  snippet: { before: string; match: string; after: string };
}

export interface CompendiumSearchResult {
  rows: CompendiumRow[];
  total: number;
  tookMs: number;
}

export interface CompendiumFacets {
  types: string[];
  sizes: string[];
  environments: string[];
}

export interface IndexStats {
  records: number;
  sources: number;
  version: number;
  tookMs: number;
}

// ---------- campaigns, PC cards, encounters (DESIGN.md §6.3–6.4) ----------

export interface CampaignSummary {
  id: string;
  name: string;
  slug: string;
  updatedAt: string;
  /** When this Library last opened it (`campaigns.list` fills it in); null when never. */
  openedAt?: string | null;
  pcCount: number;
  encounterCount: number;
  /** Its rules (ADR 0086: the builder's for a character built for it). */
  preferredEdition?: CharacterEdition;
  /** Its picture on the Library card: a campaign-relative path, for `mediaUrl`. */
  cover?: string;
  /** Archived (DESIGN.md §6.3): listed only under Show archived. */
  archived?: true;
}

/** Everything the console needs when a campaign is open. */
export interface CampaignBundle {
  campaign: Campaign;
  pcs: PCCard[];
  encounters: Encounter[];
  adventures: Adventure[];
  notes: Note[];
  npcs: NPC[];
  scenes: Scene[];
  /** The Counters dock tool's counters, in list order (ADR 0019). */
  counters: CampaignCounter[];
  /** The Timers dock tool's timers (definitions only), in list order (ADR 0021). */
  timers: CampaignTimer[];
  /** Rolls pinned from the roll log, in the order they were pinned. */
  pinnedRolls: PinnedRoll[];
  /** The session log, newest first (ADR 0040). */
  sessions: Session[];
}

/** What `notes.remove` does with a folder's contents: move it up a level, or remove it too. */
export type NoteFolderContents = 'lift' | 'delete';

/** What an export with these options would carry and leave out (ADR 0015). */
export interface CampaignExportPreview {
  pcs: number;
  homebrew: number;
  /** Records from sources the DM imported: referenced, never bundled. */
  importedRecords: number;
  /** Creature art (ADR 0033) of the creatures the campaign uses, which goes with it. */
  art: number;
}

/** A `.trifold-campaign` file picked for import, read before anything is written. */
export interface CampaignPackageInfo {
  path: string;
  name: string;
  sizeBytes: number;
  manifest: BackupManifest | null;
  /** The campaign in this Library with the same id; the DM picks Replace or Import as a copy. */
  existing: CampaignSummary | null;
  /** Why it cannot be imported; null when it can. */
  problem: string | null;
}

/** `new` when the Library has no such campaign; otherwise `replace` it or import a `copy`. */
export type CampaignPackageMode = 'new' | 'replace' | 'copy';

export interface CampaignPackageResult {
  campaign: CampaignSummary;
  mode: CampaignPackageMode;
  homebrewAdded: number;
  /** Homebrew already in this Library with different content; the Library's version was kept. */
  homebrewKept: number;
  /** Creature art (ADR 0033) this Library had none of; art it already had was kept. */
  artAdded: number;
  /** Records the campaign refers to that this Library does not have. */
  unresolved: number;
  /** Files in the export left out because they did not read: damaged, or from a newer Trifold. */
  skipped: number;
  /** The backup written before a Replace. */
  safety: string | null;
}

/** The bundled sample campaign (ADR 0016), as Settings › Sample campaign shows it. */
export interface SampleCampaignStatus {
  /** False when this build has no sample (a dev checkout that never built it). */
  available: boolean;
  /** True when this Library has it (by the campaign id the sample ships with). */
  present: boolean;
  name: string | null;
}

export interface CampaignImportReport {
  campaignId: string;
  name: string;
  /** `new` created a campaign named after the file; `merge` added to the open campaign. */
  mode: 'new' | 'merge';
  counts: {
    pcs: number;
    npcs: number;
    notes: number;
    adventures: number;
    encounters: number;
    statBlocks: number;
  };
  /** Combatant names that matched no record and no PC; imported as custom combatants. */
  unresolved: string[];
  warnings: string[];
}

// ---------- player connector (ADR 0043, docs/PLAYER-CONNECTOR.md) ----------

/** A browser that has claimed something in the open campaign. */
export interface TableDeviceView {
  deviceId: string;
  label: string;
  online: boolean;
  lastSeen: string;
  claims: Array<{ kind: CreatureKind; id: string; name: string }>;
}

export interface TableStatus {
  state: 'off' | 'starting' | 'on';
  campaignId: string | null;
  port: number | null;
  /** `http://<ip>[:port]` for each private address it listens on; the first goes in the QR. */
  urls: string[];
  /** `http://trifold.local[:port]` (or the suffixed name it won), null until mDNS is up. */
  localUrl: string | null;
  devices: TableDeviceView[];
  /** Browsers connected now, claimed or not. */
  connections: number;
  /** How many records the campaign shares with its players now (ADR 0060). */
  sharedRecords?: number;
  /** Any browser has connected since Let players join; the firewall hint goes once one has. */
  anyConnected: boolean;
  startedAt: string | null;
  error: string | null;
  reclaimMode: ReclaimMode;
  /** Approval mode: devices waiting for the DM, oldest first. */
  approvals: Array<{
    requestId: string;
    label: string;
    creatureName: string;
    takeover: boolean;
    /** A summon waiting for the DM: how many of what. */
    summon?: { count: number; name: string };
  }>;
  /** Player summoning: on, on with approval, or off, and the cap per character. */
  summoning: { mode: SummonMode; cap: number };
  /** Players see each other's table rolls (ADR 0099); off, each sees only their own. */
  rollsShared: boolean;
  /**
   * What players changed on their PCs (ADR 0093), oldest first, kept until the GM's Got it: each
   * change already applied, and each value both sides changed waiting for the GM's pick.
   */
  sheetNotices?: SheetNoticeSummary[];
  /**
   * Homebrew players sent with Send to your GM (ADR 0086), oldest first, held in memory until the
   * GM accepts or declines each: the record to read, and who sent it.
   */
  homebrewOffers?: Array<{ requestId: string; label: string; record: CompendiumRecord }>;
  /** Lock movement: everyone's, and `kind:id` of single creatures. */
  movement: { all: boolean; creatures: string[] };
}

/** A player's change, checked by main and handed to the console to apply. */
export interface TableIntentEvent {
  deviceLabel: string;
  /** A summon's id is its token's id. */
  creatureKind: CreatureKind | 'summon';
  creatureId: string;
  intent: TableIntent;
}

export type TableReleaseTarget = { kind: CreatureKind; id: string } | 'all';

/** A player's changes to a PC, for the GM to read (ADR 0093). */
export interface SheetNoticeSummary {
  id: string;
  at: string;
  /** The player's device. */
  from: string;
  pcId: string;
  name: string;
  changes: string[];
  conflicts: Array<{
    field: string;
    label: string;
    sheet: string;
    card: string;
    picked?: 'sheet' | 'card';
  }>;
  /**
   * What happened to the character as a whole (ADR 0093): `added`, the player brought it and the
   * table made or gave back its card; `left`, the player took it out of the campaign; `removed`,
   * on the player's side, the GM took it out.
   */
  event?: 'added' | 'left' | 'removed';
}

/**
 * A player's sheet values for the console to write on the PC card (ADR 0093): the values only the
 * sheet changed, or the sheet's value the GM picked. With no PC, a new card (ADR 0072).
 */
export interface TableSheetEvent {
  deviceLabel: string;
  /**
   * The PC card to write; null for a character a player brought (ADR 0072, ADR 0093): the
   * console gives back the card it has for `character`, or makes one from the offer, and hands
   * its id back with `table.grantNewPc(requestId, pcId, made)`.
   */
  pcId: string | null;
  offer: SheetOffer;
  requestId?: string;
  /** The player's character the card is for (ADR 0093), kept on the card. */
  character?: string;
  /**
   * The values to write, and the card's values as main last saw them (audit 2026-12-13): the
   * console puts only those changes on the card as it is now (`sheetChangesOnto`), so a change
   * the GM made since main's copy is not undone. Without them, every value in `offer` is written.
   */
  fields?: SyncField[];
  seen?: SyncValues;
}

/**
 * A player took their character out of the campaign (ADR 0093): the console marks the card as
 * having left. The GM's notice is main's.
 */
export interface TableLeftEvent {
  deviceLabel: string;
  pcId: string;
}

/**
 * A player's sheet for the PC card they hold (ADR 0078), for the console to keep on the card;
 * null when the player unlinked it.
 */
export interface TableSheetShareEvent {
  deviceLabel: string;
  pcId: string;
  character: PlayerSheet | null;
}

/**
 * A player's character picture for their PC (ADR 0101), already written to the campaign's
 * `tokens/` as `path`, for the console to put on the PC card as its portrait.
 */
export interface TablePictureEvent {
  deviceLabel: string;
  pcId: string;
  path: string;
}

export interface TrifoldApi {
  app: {
    getInfo(): Promise<AppInfo>;
    /** Opens an OS settings page; false when this OS has no such page. */
    openSystemPage(page: SystemPage): Promise<boolean>;
    /** Opens an http(s) URL in the system browser (ADR 0011); false for any other scheme. */
    openExternal(url: string): Promise<boolean>;
    /** The console's answer to a `flushSaves` event: every pending save has been written. */
    savesFlushed(): Promise<void>;
    /** The console's text size (ADR 0054); this computer's choice, kept in config.json. */
    textSize(): Promise<TextSize>;
    /** Zooms the console (never the TV) and remembers the size. */
    setTextSize(size: TextSize): Promise<TextSize>;
    /** Opens the folder Trifold writes its logs to: the Library's, or the app's before one is open. */
    openLogsFolder(): Promise<void>;
    /**
     * Writes an error a panel caught while drawing to the log (`PanelBoundary`): which panel,
     * and the error with where it was thrown. Local, like every log line.
     */
    reportError(where: string, detail: string): Promise<void>;
    /** The bundled libraries' licence texts (ADR 0056); null in a build that has none. */
    thirdPartyNotices(): Promise<string | null>;
  };
  /**
   * The update check (ADR 0034, ADR 0045): opt-in; when on, at launch and once a day after. It
   * reads the project's public releases list; the installed Windows build then downloads the
   * signed update in the background and installs it only when the DM restarts to update.
   */
  updates: {
    status(): Promise<UpdateStatus>;
    /**
     * Turns the check on or off and records that the one-time question was answered. Turning
     * it on checks at once.
     */
    setEnabled(enabled: boolean): Promise<UpdateStatus>;
    /** Checks now, on or off; the answer also arrives as an `updateStatus` event. */
    checkNow(): Promise<UpdateStatus>;
    /** Hides the top bar's button for the version found; a newer one shows it again. */
    dismiss(): Promise<UpdateStatus>;
    /** Opens the found release's page in the system browser; false when there is none. */
    openDownload(): Promise<boolean>;
    /**
     * Restart to update (ADR 0045): runs the usual close flow (flush saves, on-close backup),
     * starts the downloaded installer and quits; it relaunches Trifold when done. Only ever on
     * the DM's click. Resolves false, with the console left open, when no installer is ready.
     */
    restartToUpdate(): Promise<boolean>;
  };
  library: {
    getInfo(): Promise<LibraryInfo>;
    /** Native folder picker. Resolves to null when cancelled. */
    chooseFolder(): Promise<string | null>;
    /** Opens (creating the layout if needed) and switches the app to that Library. */
    open(path: string): Promise<LibraryInfo>;
    openInExplorer(): Promise<void>;
    /** Libraries opened on this computer before, most recent first, without the open one. */
    recent(): Promise<RecentLibrary[]>;
    /** Takes a Library off the recent list; its folder is not touched. */
    forgetRecent(path: string): Promise<RecentLibrary[]>;
    /**
     * Shallow merge into `library.json`: a nested object such as `workspace` replaces the whole
     * object.
     */
    updateSettings(patch: Partial<LibrarySettings>): Promise<LibrarySettings>;
    /**
     * The first-run choice (ADR 0077): a game master's new Library gets the sample campaign now;
     * a player's does not. Also how Settings changes it later, when nothing is added.
     */
    setRole(role: 'gm' | 'player'): Promise<LibraryInfo>;
  };
  displays: {
    list(): Promise<DisplayInfo[]>;
    /** Shows each display's number on that screen for a few seconds (ADR 0054). */
    identify(): Promise<void>;
  };
  player: {
    /**
     * Opens the TV window on `displayId`; undefined or null means the Library's saved display,
     * then the first non-primary display, then the primary. An open window is moved instead.
     */
    open(displayId?: number | null): Promise<void>;
    /**
     * Opens the TV for going live (ADR 0046): on the display chosen in Settings when it is
     * attached, else on a display that is not the primary. With one display and Automatic
     * chosen it opens nothing (phones still see the table). Resolves whether the TV is open.
     */
    openForLive(): Promise<boolean>;
    close(): Promise<void>;
    isOpen(): Promise<boolean>;
  };
  /**
   * The table server for the player connector (ADR 0043): off until the DM starts it, private
   * LAN only. The console pushes what the table may see; main filters it per device.
   */
  table: {
    status(): Promise<TableStatus>;
    /** Starts serving this campaign; the answer also arrives as `tableStatus` events. */
    start(campaignId: string): Promise<TableStatus>;
    /** Disconnects every browser and stops listening. */
    stop(): Promise<TableStatus>;
    /** Releases one creature's claim, or all of them; creature data never changes. */
    release(target: TableReleaseTarget): Promise<TableStatus>;
    /** The console's latest table state; ignored while the server is off. */
    push(snapshot: TableSnapshot): Promise<void>;
    /**
     * The live map image with fog filled black, as a JPEG (PLAYER-CONNECTOR.md, "The fogged map
     * image").
     */
    setMapImage(sceneId: string, imageKey: string, jpeg: Uint8Array): Promise<void>;
    /** Open, PIN or Approval, saved in the campaign's players.json. */
    setReclaimMode(mode: ReclaimMode): Promise<TableStatus>;
    /** Accept or Deny a device waiting in Approval mode. */
    answer(requestId: string, accept: boolean): Promise<TableStatus>;
    /** The DM started dragging a token: any player's drag on it ends (DM priority). */
    dmGrab(tokenId: string): Promise<void>;
    /** Hands a PC card or NPC to a connected device, companions with a PC (Give to…). */
    give(target: { kind: CreatureKind; id: string }, deviceId: string): Promise<TableStatus>;
    /** Locks or unlocks movement for everyone, or for one creature. */
    setMovementLock(
      target: 'all' | { kind: CreatureKind; id: string },
      locked: boolean,
    ): Promise<TableStatus>;
    /** Player summoning's mode and cap per character. */
    setSummoning(summoning: { mode: SummonMode; cap: number }): Promise<TableStatus>;
    /** Players see each other's rolls (ADR 0099), or each player sees only their own. */
    setRollsShared(shared: boolean): Promise<TableStatus>;
    /**
     * A value both the player's sheet and the PC card changed while apart (ADR 0093): the GM picks
     * the sheet's, which is written to the card, or the card's, which the sheet then takes.
     */
    pickSheet(noticeId: string, field: string, pick: 'sheet' | 'card'): Promise<TableStatus>;
    /** Got it: a player's changes read, once every value in it is picked (ADR 0093). */
    readSheetNotice(noticeId: string): Promise<TableStatus>;
    /**
     * A player's homebrew sent with Send to your GM (ADR 0086), answered: the console has saved
     * an accepted one as the GM's homebrew already; either way it leaves the list.
     */
    answerHomebrew(requestId: string, accept: boolean): Promise<TableStatus>;
    /**
     * The console has the PC card for a character a player brought (ADR 0072, ADR 0093): it goes
     * to the device that brought it, as a claim. `made` says the card is new, and the GM is told.
     */
    grantNewPc(requestId: string, pcId: string, made: boolean): Promise<TableStatus>;
  };
  /** Records in more than one place (ADR 0063). */
  duplicates: {
    /**
     * Records in more than one place, with the copy that answers first. A copy is chosen through
     * the Library's `duplicateChoices` setting, which marks the index when it is saved.
     */
    list(query?: DuplicateQuery): Promise<{ total: number; groups: DuplicateGroup[] }>;
  };
  /** Books across the imported files (ADR 0061). */
  books: {
    list(): Promise<BookSummary[]>;
    /** Stars or turns books on and off, kept in library.json; resolves to every book. */
    update(keys: string[], patch: { starred?: boolean; off?: boolean }): Promise<BookSummary[]>;
    /**
     * Marks books as 2024 rules, or not, in every file that holds them (ADR 0028), re-reading
     * each changed file. A file whose original is not kept is left as it is.
     */
    setRules(keys: string[], use2024: boolean): Promise<BookSummary[]>;
    /**
     * Deletes books from the imported files that hold them (ADR 0065): their records leave the
     * Library, and Re-parse leaves them out. A file left with no records is removed. Importing
     * the file again brings them back. Bundled content cannot be deleted.
     */
    delete(keys: string[]): Promise<BookSummary[]>;
    /**
     * The campaigns that share a collection with their players (ADR 0062), written to each
     * campaign's file: each named campaign gains it, every other loses it.
     */
    shareCollection(collectionId: string, campaignIds: string[]): Promise<SharingOverview>;
    /**
     * Shares books with one campaign's players, or stops (ADR 0067), written to the campaign's
     * file. Players get the books' player-facing records at the table.
     */
    share(keys: string[], campaignId: string, share: boolean): Promise<SharingOverview>;
  };
  /**
   * Joined campaigns (docs/PLAYER-MODE.md): the campaigns this Library plays in. The search and
   * `peek` are the only calls that touch the network, on the local network only, and only when
   * the player asks from Join a campaign.
   */
  joined: {
    list(): Promise<JoinedSummary[]>;
    /** Starts looking for tables; what it finds also arrives as `joinedTables` events. */
    startSearch(): Promise<FoundTableSummary[]>;
    stopSearch(): Promise<void>;
    /** Asks the table at a typed address which campaign it is. */
    peek(address: string): Promise<TablePeekResult>;
    /** Adds the campaign to this Library, or takes a new name and address for one already in it. */
    join(input: {
      campaignId: string;
      campaignName: string;
      displayName: string;
      address: string;
    }): Promise<JoinedSummary>;
    /** Leave campaign: removes the local shell, the player's notes in it included. */
    leave(campaignId: string): Promise<void>;
    /**
     * Pairs one of the player's characters with a PC held at a joined campaign's table, or with
     * the next PC it holds (`pcId` null), or takes the PC's pairing away with a null character
     * (ADR 0068, ADR 0091). Pairing drops the character's pairings in other joined campaigns;
     * the renderer moves the character itself. Resolves to the campaign; throws when it is not
     * joined.
     */
    linkCharacter(
      campaignId: string,
      pcId: string | null,
      characterId: string | null,
    ): Promise<JoinedSummary>;
    /**
     * Takes a character out of a joined campaign (ADR 0093): waiting for its card, its pairing
     * goes; with a PC, the pairing is marked leaving until the table has heard. Resolves to the
     * campaign; throws when it is not joined.
     */
    leaveCharacter(campaignId: string, characterId: string): Promise<JoinedSummary>;
    /**
     * Archives a joined campaign or brings it back (DESIGN.md §6.3), in this Library only:
     * the table hears nothing. Resolves to the campaign; throws when it is not joined.
     */
    setArchived(campaignId: string, archived: boolean): Promise<JoinedSummary>;
    /**
     * Keeps what a PC's paired sheet and its card last showed in step (ADR 0093), while the same
     * character is paired with it. Resolves to the campaign; null when not joined.
     */
    keepSynced(
      campaignId: string,
      pcId: string,
      characterId: string,
      synced: SyncBase,
    ): Promise<JoinedSummary | null>;
    /**
     * Notes the character's picture (its Library path) as sent for the PC's portrait (ADR 0101),
     * while the same character is paired with it. Resolves to the campaign; null when not joined.
     */
    pictureSent(
      campaignId: string,
      pcId: string,
      characterId: string,
      path: string,
    ): Promise<JoinedSummary | null>;
    /**
     * The conversations its table last sent (ADR 0103), kept in `joined/<id>/messages.json` to
     * read while the table is down; null when none were sent yet.
     */
    messages(campaignId: string): Promise<TalkState | null>;
    /**
     * What this Library has done to its characters' sheets for items given in messages (ADR
     * 0103): each `<message id>:in` taken onto a sheet and `<message id>:out` given away from one,
     * kept in `joined/<id>/handoffs.json`.
     */
    handoffs(campaignId: string): Promise<string[]>;
    /** Notes handoffs done, so none is done twice. */
    noteHandoffs(campaignId: string, keys: string[]): Promise<void>;
    /**
     * A notice of what the GM changed (ADR 0093), added to the one still unread for the same PC,
     * or kept as a new one. Resolves to the campaign; null when not joined.
     */
    addNotice(
      campaignId: string,
      notice: Omit<SyncNotice, 'id' | 'at'>,
    ): Promise<JoinedSummary | null>;
    /**
     * A notice changed in place, by id: a conflict's pick as the table settled it. Got it, with
     * `null`, takes it away. Resolves to the campaign; null when not joined.
     */
    setNotice(
      campaignId: string,
      noticeId: string,
      notice: SyncNotice | null,
    ): Promise<JoinedSummary | null>;
    /**
     * The books a joined campaign builds from (its Only these books list, ADR 0086) that this
     * Library has neither as shared content nor as the player's own copy, by name. Empty for any
     * other setting, or a campaign not joined.
     */
    booksMissing(campaignId: string): Promise<string[]>;
    /**
     * Opens a joined campaign: main looks for its table and stays connected until `close`. The
     * link and the table's messages arrive as `joinedLink` and `joinedMessage` events. Null when
     * the campaign is not joined.
     */
    open(campaignId: string): Promise<JoinedSummary | null>;
    close(campaignId: string): Promise<void>;
    /**
     * A request to the open campaign's table, the same messages a phone sends. False when it did
     * not go: no link to the table, or not yet greeted.
     */
    send(campaignId: string, message: ClientMessage): Promise<boolean>;
    /** Native picker for a `.trifold-players` pack (ADR 0064); read, not opened. Null when cancelled. */
    choosePack(): Promise<PlayerPackInfo | null>;
    /**
     * Opens a pack: joins its campaign when this Library has not, with `displayName`, and keeps
     * its shared content as the campaign's read-only source. No network is used.
     */
    openPack(path: string, displayName: string): Promise<OpenPackResult>;
    /**
     * Change address: asks the table at a typed address which campaign it is and, when it is
     * this one, keeps the address and connects there. For a network that blocks the search.
     */
    changeAddress(campaignId: string, address: string): Promise<ChangeAddressResult>;
    /**
     * What the campaign's table last showed this player, from main's cache, for the view while
     * the table is not up. Null when the table has never been seen.
     */
    lastView(campaignId: string): Promise<LastTableView | null>;
    /**
     * The player's own notes in a joined campaign (`joined/<id>/notes/`), newest first. They
     * never leave this Library: nothing here touches the network.
     */
    notes(campaignId: string): Promise<Note[]>;
    /** Saves a note of the player's; one with no id is new. */
    saveNote(campaignId: string, note: Note): Promise<Note>;
    removeNote(campaignId: string, id: string): Promise<void>;
    /** The rolls the player pinned in a joined campaign (`joined/<id>/pinnedRolls/`). */
    pinnedRolls(campaignId: string): Promise<PinnedRoll[]>;
    savePinnedRoll(campaignId: string, pin: PinnedRoll): Promise<PinnedRoll>;
    removePinnedRoll(campaignId: string, id: string): Promise<void>;
  };
  presenter: {
    /**
     * The console's state, relayed to the player; a push with an older `updatedAt` than the last is
     * ignored.
     */
    push(state: PresenterState): Promise<void>;
    /** The last pushed state; the player window calls it on load so it starts live. */
    get(): Promise<PresenterState>;
  };
  sources: {
    list(): Promise<SourceSummary[]>;
    /** Native file picker for XML files. Resolves to null when cancelled. */
    chooseFile(): Promise<string | null>;
    /** Imports (or re-imports) a Lion's Den compendium XML file. Progress arrives as events. */
    importFile(path: string): Promise<ImportReport>;
    /** Re-parses a source from its stored original.xml with the current importer. */
    reimport(sourceId: string): Promise<ImportReport>;
    /**
     * Saves which of an imported file's books use 2024 rules and re-parses it from its stored
     * original.xml, keeping record ids (ADR 0028).
     */
    setEdition2024Books(sourceId: string, books: string[]): Promise<ImportReport>;
    /**
     * Switches a source in or out of search; bundled sources are recorded in `disabledSourceIds`,
     * imported ones in their `source.json`. Resolves to the updated source.
     */
    setEnabled(sourceId: string, enabled: boolean): Promise<Source>;
    /**
     * The campaigns an imported source shows in (ADR 0036): null for every campaign, or a
     * non-empty list of campaign ids. Bundled, homebrew and campaign sources show everywhere they
     * apply and refuse. Resolves to the updated source.
     */
    setCampaigns(sourceId: string, campaignIds: string[] | null): Promise<Source>;
    /**
     * What every campaign shares with its players (ADR 0060), read from each campaign's file:
     * for each imported source, the campaigns that share it, and how many homebrew records each
     * campaign shares.
     */
    sharing(): Promise<SharingOverview>;
    /**
     * Deletes `sources/<id>/` (original.xml and records) and its index rows; refuses bundled
     * sources.
     */
    remove(sourceId: string): Promise<void>;
    /**
     * What exporting the homebrew (`homebrew`) or a campaign's creatures (`campaign:<slug>`) as
     * compendium XML would write (ADR 0098). Any other source, or a campaign with no creatures of
     * its own, refuses.
     */
    exportPreview(sourceId: string): Promise<XmlExportPreview>;
    /**
     * Asks where to save, suggesting `name` (or the source's) with `.xml`, then writes the
     * records as one compendium XML file (DATA-FORMATS.md §2.15). Resolves to null when the
     * dialog is cancelled.
     */
    exportXml(sourceId: string, name?: string): Promise<XmlExportResult | null>;
    /** Clears the index and re-reads every source's records from disk. */
    rebuildIndex(): Promise<IndexStats>;
    /** License statements for bundled content, always shown in About. */
    attribution(): Promise<AttributionEntry[]>;
  };
  campaigns: {
    list(): Promise<CampaignSummary[]>;
    /**
     * Creates `campaigns/<slug>/`, opens the campaign and resolves to its bundle. A blank name
     * throws. `options.characterContent` is the Player Character Content the GM picked (ADR 0086).
     */
    create(name: string, options?: CampaignStartOptions): Promise<CampaignBundle>;
    /**
     * Makes it the open campaign for this run; the next launch starts on the Library (ADR 0079).
     * Accepts an id or a slug.
     */
    open(campaignId: string): Promise<CampaignBundle>;
    /** The campaign open in this run; null when none, as at every launch (ADR 0079). */
    current(): Promise<CampaignBundle | null>;
    /**
     * Every campaign's bundle, read without opening any: what the Library's search looks in.
     * A campaign that cannot be read is left out and logged.
     */
    bundles(): Promise<CampaignBundle[]>;
    /** Forgets the open campaign; nothing in its folder changes. */
    close(): Promise<void>;
    /** Shallow patch of `campaign.json`; `id` and `slug` cannot change, `updatedAt` is set. */
    update(patch: Partial<Campaign>): Promise<Campaign>;
    /** Deletes the campaign folder for good, closing the campaign first if it is open. */
    remove(campaignId: string): Promise<void>;
    /**
     * Archives a campaign or brings it back (DESIGN.md §6.3): `archived` in its
     * `campaign.json`, open or not. Nothing else in it changes.
     */
    setArchived(campaignId: string, archived: boolean): Promise<void>;
    /** Native file picker for campaign XML. Resolves to null when cancelled. */
    chooseXmlFile(): Promise<string | null>;
    /**
     * Imports a Game Master 5e campaign XML or a Fight Club 5e GM export (DATA-FORMATS.md §3). A
     * `new` campaign takes `options.characterContent` (ADR 0086); a merge ignores it.
     */
    importXml(
      path: string,
      mode: 'new' | 'merge',
      options?: CampaignStartOptions,
    ): Promise<CampaignImportReport>;
    /** Counts what an export with these options would carry, writing nothing. */
    exportPreview(
      campaignId: string,
      options: CampaignExportOptions,
    ): Promise<CampaignExportPreview>;
    /** Native save dialog, then writes `<name>.trifold-campaign`; null when cancelled. */
    exportTo(campaignId: string, options: CampaignExportOptions): Promise<string | null>;
    /**
     * Export for players (ADR 0064): a `.trifold-players` pack of what the open campaign shares
     * with its players, for before the first session. Native save dialog; null when cancelled.
     */
    exportForPlayers(options: PlayerPackOptions): Promise<{ path: string; records: number } | null>;
    /** Native picker for a `.trifold-campaign`; read but not imported. Null when cancelled. */
    choosePackage(): Promise<CampaignPackageInfo | null>;
    /**
     * Writes the package's campaign under `mode` (`replace` writes a safety backup first, `copy`
     * gives everything new ids), adds homebrew the Library lacks and re-indexes when it did.
     */
    importPackage(
      path: string,
      mode: CampaignPackageMode,
      options?: CampaignStartOptions,
    ): Promise<CampaignPackageResult>;
    /**
     * Duplicate (DESIGN.md §6.3): copies a campaign in this Library under new ids, named
     * "… (copy)", without its players' devices, claims and shared sheets.
     */
    duplicate(campaignId: string): Promise<CampaignSummary>;
    /** Whether this build has the sample campaign and whether this Library has it (ADR 0016). */
    sample(): Promise<SampleCampaignStatus>;
    /**
     * Adds the sample campaign, or replaces it with the shipped copy when it is there (a
     * safety backup is written first). Every Library is also given it once when it opens.
     */
    addSample(): Promise<CampaignPackageResult>;
  };
  notes: {
    /** A note without an id is new and goes last among its siblings (its folder, or the root). */
    save(note: Note): Promise<Note>;
    /**
     * Removes a note. For a folder, `contents` says what happens to what is inside: `lift`
     * (the default) moves it up a level, `delete` removes it too.
     */
    remove(noteId: string, contents?: NoteFolderContents): Promise<void>;
    /**
     * Puts a note (or folder) under `parentId` (null for the root) at `index` among the notes
     * there, renumbering that folder. Resolves to the whole list in tree order.
     */
    move(noteId: string, parentId: string | null, index: number): Promise<Note[]>;
    /**
     * Saves a quick note (ADR 0018) into the Quick Notes folder, creating the folder at the end
     * of the root first when the campaign has none (or the DM deleted it). The title must not
     * be blank. Resolves to the note and the folder it went into.
     */
    capture(input: { title: string; body: string }): Promise<{ note: Note; folder: Note }>;
    /**
     * Copies a picture into the open campaign's `images/` for a note to show, shrunk to 2048 px
     * on its long edge, as PNG when it has transparency and JPEG otherwise. With no input it asks
     * for a file and resolves to null when the DM cancels; `bytes` is a pasted or dropped picture.
     */
    addPicture(input?: { bytes: Uint8Array; name?: string }): Promise<NotePicture | null>;
  };
  /**
   * The player's characters (docs/PLAYER-MODE.md, Part 3; ADR 0068): `characters/<id>.json` in
   * the Library, shared by every joined campaign.
   */
  characters: {
    /** Every character, by name. A file that cannot be read is logged and left out. */
    list(): Promise<Character[]>;
    /**
     * How many character files `list` leaves out: written by a newer Trifold, or damaged. The
     * files stay in the Library folder.
     */
    skipped(): Promise<SkippedCharacters>;
    /** Writes the character; `updatedAt` is set. Resolves to what was written. */
    save(character: Character): Promise<Character>;
    remove(characterId: string): Promise<void>;
    /**
     * Saves a copy as a JSON file the player picks, its picture carried inside; null when
     * cancelled. Resolves to its path.
     */
    exportFile(characterId: string): Promise<string | null>;
    /**
     * A copy of a character in this Library: a new id, "<name> (copy)", its own copy of the
     * picture, and no campaign links (a joined campaign links the original).
     */
    duplicate(characterId: string): Promise<Character>;
    /**
     * Asks for an image, fits it to 512 px and writes it under `characters/portraits/`; resolves
     * to its Library path for the character's `portrait`, or null when cancelled. Saving the
     * character with another picture, or none, deletes the old file.
     */
    choosePortrait(file?: string): Promise<string | null>;
    /**
     * Asks for a character file and reads it without writing anything, for New character to say
     * what it holds; null when cancelled. Throws on a file that is not a character.
     */
    readFile(): Promise<{ path: string; character: Character } | null>;
    /**
     * Reads a character JSON file into the Library (the one given, or one the player picks), as a
     * new character when its id is taken; null when cancelled. Throws on a file that is not a
     * character.
     */
    importFile(path?: string): Promise<Character | null>;
    /**
     * Import from PDF (ADR 0073): reads a character sheet PDF the player picks, locally, into a
     * sheet to preview; nothing is written. Null when cancelled. Throws, with a message to show,
     * on a PDF with no fields (printed or scanned), unknown fields, empty fields or a password.
     */
    readPdf(): Promise<PdfSheetPreview | null>;
  };
  /** Starting bodies for new notes, shared by every campaign in the Library (ADR 0010). */
  noteTemplates: {
    /** Seeds the session-prep template the first time a Library is asked. */
    list(): Promise<NoteTemplate[]>;
    /** A template without an id is new. */
    save(template: NoteTemplate): Promise<NoteTemplate>;
    remove(templateId: string): Promise<void>;
  };
  npcs: {
    /** An id-less NPC is created; otherwise its file is replaced. `updatedAt` is set either way. */
    save(npc: NPC): Promise<NPC>;
    remove(npcId: string): Promise<void>;
    /**
     * Copies an NPC from another campaign into the open one: new id, carried HP cleared and
     * alive, stat block link and portrait kept, and a stat block this campaign cannot see copied
     * into its creatures (ADR 0036). The original is untouched.
     */
    copyFrom(campaignId: string, npcId: string): Promise<NPC>;
    /**
     * A named NPC in the open campaign made from a compendium creature (ADR 0037): its stat block
     * is copied into this campaign's creatures, marked named, so it can be changed without
     * touching the original. One of this campaign's own creatures is used as it is.
     */
    fromRecord(recordId: string): Promise<NPC>;
  };
  pcs: {
    /**
     * An id-less card is created; otherwise its file is replaced. `updatedAt` is set either way.
     */
    save(pc: PCCard): Promise<PCCard>;
    remove(pcId: string): Promise<void>;
    /**
     * Copies a PC card from another campaign into the open one: new id, full HP, portrait kept.
     * The original is untouched.
     */
    copyFrom(campaignId: string, pcId: string): Promise<PCCard>;
  };
  encounters: {
    /**
     * An id-less encounter is created; otherwise its file is replaced. `updatedAt` is set either
     * way.
     */
    save(encounter: Encounter): Promise<Encounter>;
    remove(encounterId: string): Promise<void>;
    /** Autosave of live combat; null clears it. */
    saveState(encounterId: string, state: CombatState | null): Promise<Encounter>;
    /**
     * Ends the fight: PC cards and named NPCs get their HP written back (ADR 0012), the live
     * state is cleared and `result` is appended to the encounter's results.
     */
    finish(encounterId: string, result: EncounterResult): Promise<Encounter>;
  };
  scenes: {
    /**
     * An id-less scene is created; otherwise its file is replaced. `updatedAt` is set either way.
     */
    save(scene: Scene): Promise<Scene>;
    /**
     * Deletes the one scene file; a folder's children and the scene's image files are left as they
     * are.
     */
    remove(sceneId: string): Promise<void>;
    /** Native picker; copies the image into the campaign and makes a display-size copy. */
    importImage(): Promise<SceneImage | null>;
  };
  /** The open campaign's counters (ADR 0019), one file each under `counters/`. */
  counters: {
    /**
     * An id-less counter is created and goes last; otherwise its file is replaced. The value is
     * clamped to the counter's bounds and `updatedAt` is set either way.
     */
    save(counter: CampaignCounter): Promise<CampaignCounter>;
    remove(counterId: string): Promise<void>;
    /**
     * Puts a counter at `index` among the others and renumbers them from 0. Resolves to every
     * counter in list order.
     */
    move(counterId: string, index: number): Promise<CampaignCounter[]>;
  };
  /** The open campaign's timer definitions (ADR 0021), one file each under `timers/`. */
  timers: {
    /** An id-less timer is created and goes last; otherwise its file is replaced. */
    save(timer: CampaignTimer): Promise<CampaignTimer>;
    remove(timerId: string): Promise<void>;
    /** Puts a timer at `index` and renumbers the list; resolves to every timer in order. */
    move(timerId: string, index: number): Promise<CampaignTimer[]>;
  };
  /** The open campaign's pinned rolls, one file each under `pinnedRolls/`. */
  pinnedRolls: {
    /** An id-less pin is created; otherwise its file is replaced (a rename). */
    save(pin: PinnedRoll): Promise<PinnedRoll>;
    remove(pinId: string): Promise<void>;
  };
  /** The open campaign's session log (ADR 0040), one file each under `sessions/`. */
  sessions: {
    /** An id-less session is started; otherwise its file is replaced. */
    save(session: Session): Promise<Session>;
    remove(sessionId: string): Promise<void>;
  };
  /**
   * The open campaign's messages (ADR 0103), one file a conversation under `messages/`, as the
   * GM writes and reads them. Each change is also sent to the players at the table, and comes
   * back as the `messages` event. A refusal rejects with a message for the GM.
   */
  messages: {
    /** Every conversation, each with its latest messages. */
    list(): Promise<TableConversation[]>;
    /** Older messages of a conversation, before `before`, oldest first. */
    history(
      conversationId: string,
      before: string,
    ): Promise<{ messages: Message[]; more: boolean }>;
    /**
     * A message to a conversation, or without one to `pcId`'s own conversation with the GM.
     * `text` may be empty beside a picture from `addPicture`.
     */
    send(input: {
      conversationId?: string;
      pcId?: string;
      text: string;
      /**
       * One of these at most (ADR 0103): a picture `addPicture` made ready; `roll`, an expression
       * rolled here into the conversation; `sharedRoll`, a roll from the GM's roll log, named
       * for `by` (a player's character for their table roll, else the GM); `recordId`, a
       * compendium record, sent as it is now; or `noteId`, one of the open campaign's notes, sent
       * as a handout: a copy of its title, text and pictures made now; or `item`, an item given,
       * a compendium item by `recordId` or one by `name`, offered until it is taken. Sharing a
       * record's book or a homebrew record first is the console's, through the campaign's
       * settings.
       */
      picture?: MessagePictureFile;
      roll?: string;
      sharedRoll?: SharedRoll & { by?: string };
      recordId?: string;
      noteId?: string;
      item?: { recordId?: string; name?: string; quantity: number };
    }): Promise<TableConversation>;
    /**
     * Copies a picture into the open campaign's `messages/pictures/`, shrunk to 2048 px as a
     * note's is, for a message to carry: from a file the GM picks (null when they cancel), or
     * the bytes of a pasted or dropped one. Not sent until `send` names it.
     */
    addPicture(input?: { bytes: Uint8Array; name?: string }): Promise<MessagePictureFile | null>;
    /** A PC's own conversation (one member) or a group, with an optional first message. */
    start(input: { members: string[]; title?: string; text?: string }): Promise<TableConversation>;
    /** A group's name (null takes it off) or members. */
    edit(
      conversationId: string,
      change: { title?: string | null; members?: string[] },
    ): Promise<TableConversation>;
    /** The GM has read a conversation up to this message. */
    read(conversationId: string, upTo: string): Promise<void>;
    /**
     * The GM takes an item a player gave, or takes back one the GM gave while nobody has taken
     * it (ADR 0103).
     */
    handItem(
      conversationId: string,
      messageId: string,
      action: 'take' | 'return',
    ): Promise<TableConversation>;
  };
  backups: {
    list(): Promise<BackupInfo[]>;
    /** Writes a zip now, regardless of the daily schedule. */
    create(): Promise<BackupInfo | null>;
    /** Replaces the Library with a backup (after a safety zip) and reopens it. */
    restore(name: string): Promise<LibraryInfo>;
    openFolder(): Promise<void>;
    /** Native picker for a backup zip anywhere; read but not restored. Null when cancelled. */
    chooseFile(): Promise<BackupFileInfo | null>;
    /** Like `restore`, from a zip anywhere on disk. */
    restoreFile(path: string): Promise<LibraryInfo>;
    copyStatus(): Promise<BackupCopyStatus>;
    /** Native folder picker; every later backup is also copied there. Unchanged when cancelled. */
    chooseCopyFolder(): Promise<BackupCopyStatus>;
    stopCopying(): Promise<BackupCopyStatus>;
    /** Restores that stopped part-way, oldest first; empty when there are none. */
    interrupted(): Promise<InterruptedRestore[]>;
    /** Deletes a stopped restore's working folders; resolves to the ones still left. */
    removeInterrupted(id: string): Promise<InterruptedRestore[]>;
  };
  music: {
    library(): Promise<MusicLibraryView>;
    /** Native folder picker; null when cancelled. */
    chooseFolder(): Promise<string | null>;
    /** Adds a folder and scans it; progress arrives as `musicScan` events. */
    addFolder(path: string): Promise<MusicLibraryView>;
    /** Forgets a folder and its tracks (files are never touched). */
    removeFolder(path: string): Promise<MusicLibraryView>;
    /**
     * Walks every folder again: new files added, moved files relinked, gone files dropped
     * (DATA-FORMATS.md §5.5).
     */
    rescan(): Promise<MusicLibraryView>;
    /**
     * Patches tags, kind, gain and trims; `id`, `path` and `addedAt` are ignored. Null for an
     * unknown track.
     */
    updateTrack(trackId: string, patch: Partial<Track>): Promise<TrackView | null>;
    listPlaylists(): Promise<Playlist[]>;
    /** An id-less playlist is created; otherwise its file is replaced. */
    savePlaylist(playlist: Playlist): Promise<Playlist>;
    removePlaylist(playlistId: string): Promise<void>;
  };
  phoneAudio: {
    status(): Promise<PhoneAudioStatus>;
    /** Asks Windows for the paired phones that can send audio; takes a second or two. */
    listDevices(): Promise<PhoneAudioDevice[]>;
    /** Brings up the Bluetooth link and the audio connection; status arrives as events. */
    connect(device: PhoneAudioDevice): Promise<PhoneAudioStatus>;
    disconnect(): Promise<PhoneAudioStatus>;
    /** Drops a remembered phone, disconnecting first when it is the connected one. */
    forget(deviceId: string): Promise<PhoneAudioStatus>;
    /** Records which player the table hears (per machine, in config.json); connects nothing. */
    setSource(source: AudioSource): Promise<PhoneAudioStatus>;
  };
  /**
   * Creature art (ADR 0033). Every picture is fitted to 512 × 512 and kept as PNG; the original
   * is not kept. Each `set` asks for a file when none is given and resolves to null when the DM
   * cancels.
   */
  art: {
    /** Every compendium creature with art. */
    list(): Promise<CreatureArt[]>;
    /** Asks for an image file and returns its path, writing nothing; null when cancelled. */
    chooseImage(): Promise<string | null>;
    /** Art shown on every token and page of a compendium creature, by kind and key. */
    setCreature(kind: RecordKind, key: string, file?: string): Promise<CreatureArt | null>;
    removeCreature(kind: RecordKind, key: string): Promise<void>;
    /** Art for one token: written to the open campaign's `tokens/`; resolves to that path. */
    setToken(file?: string): Promise<string | null>;
    /** A PC's or NPC's portrait in any campaign, shown on its card and every token of it. */
    setCharacter(
      campaignId: string,
      kind: 'pc' | 'npc',
      id: string,
      file?: string,
    ): Promise<string | null>;
    removeCharacter(campaignId: string, kind: 'pc' | 'npc', id: string): Promise<void>;
    /** A campaign's picture on its Library card, open or not; resolves to its path. */
    setCampaignCover(campaignId: string, file?: string): Promise<string | null>;
    removeCampaignCover(campaignId: string): Promise<void>;
    /** Asks for a folder and lists the images in it (and its subfolders); null when cancelled. */
    chooseFolder(): Promise<ArtFolderFile[] | null>;
  };
  homebrew: {
    /**
     * A copy of any record with `basedOn` provenance (DESIGN.md §6.2), not written: Edit opens
     * it in the editor and it reaches disk only through `save`, at the Save step's Confirm
     * (ADR 0035). `home` picks its id and source; the step can still move it.
     */
    draft(recordId: string, home?: 'library' | 'campaign'): Promise<CompendiumRecord>;
    /**
     * Validates, re-derives monster feature buttons from text, writes, and re-indexes. A record
     * of the Library's `homebrew` source goes to `homebrew/`; one of a campaign source to that
     * campaign's `creatures/` (ADR 0035). Stock records cannot be saved.
     */
    save(record: CompendiumRecord): Promise<CompendiumRecord>;
    remove(recordId: string): Promise<void>;
    /**
     * Use in all campaigns (ADR 0035, ADR 0037): copies a campaign creature into the Library's homebrew
     * under its own name, keeping its `basedOn`. The campaign keeps its own.
     */
    addToLibrary(recordId: string): Promise<CompendiumRecord>;
  };
  icons: {
    /** The mapping tables from resources/icons/mapping.json. */
    tables(): Promise<IconTables>;
    /** Names of every bundled glyph; empty when the icon set was not fetched. */
    available(): Promise<string[]>;
    /** Null when the icon set was not fetched at build time (no credits.json). */
    credits(): Promise<IconCreditsInfo | null>;
    /** Records a creature the tables could not match, in Library/logs/icon-misses.txt. */
    reportMiss(kind: string, name: string): Promise<void>;
  };
  compendium: {
    /** Rows from enabled sources unless `includeDisabled`; see `CompendiumQuery` for collapsing. */
    search(query: CompendiumQuery): Promise<CompendiumSearchResult>;
    /** Any record by id, from an enabled or a disabled source; null when unknown. */
    get(recordId: string): Promise<CompendiumRecord | null>;
    /** Every edition of a record sharing one key, across enabled sources. */
    findByKey(kind: RecordKind, key: string): Promise<CompendiumRecord[]>;
    /** Distinct types, sizes and environments of a kind across enabled sources. */
    facets(kind: RecordKind): Promise<CompendiumFacets>;
    /**
     * Records of every enabled kind whose display name contains `text`, best match first, with
     * editions collapsed (ADR 0017, global search). Name only; no body text.
     */
    suggest(
      text: string,
      opts?: { limit?: number; preferEdition?: CharacterEdition },
    ): Promise<CompendiumSuggestion[]>;
    /**
     * Records of every enabled kind whose text holds `text` as a phrase and whose name does
     * not, best match first, editions collapsed, each with a snippet (ADR 0017, global search).
     */
    searchText(
      text: string,
      opts?: { limit?: number; preferEdition?: CharacterEdition },
    ): Promise<CompendiumTextHit[]>;
  };
}

export type ApiNamespace = keyof TrifoldApi;

/** Every method, by namespace. The preload and the IPC registry iterate this table. */
export const API_METHODS = {
  app: [
    'getInfo',
    'openSystemPage',
    'openExternal',
    'savesFlushed',
    'textSize',
    'setTextSize',
    'openLogsFolder',
    'reportError',
    'thirdPartyNotices',
  ],
  updates: ['status', 'setEnabled', 'checkNow', 'dismiss', 'openDownload', 'restartToUpdate'],
  library: [
    'getInfo',
    'chooseFolder',
    'open',
    'openInExplorer',
    'recent',
    'forgetRecent',
    'updateSettings',
    'setRole',
  ],
  displays: ['list', 'identify'],
  player: ['open', 'openForLive', 'close', 'isOpen'],
  presenter: ['push', 'get'],
  table: [
    'status',
    'start',
    'stop',
    'release',
    'push',
    'setMapImage',
    'setReclaimMode',
    'answer',
    'dmGrab',
    'give',
    'setMovementLock',
    'setSummoning',
    'setRollsShared',
    'pickSheet',
    'readSheetNotice',
    'grantNewPc',
    'answerHomebrew',
  ],
  joined: [
    'list',
    'startSearch',
    'stopSearch',
    'peek',
    'join',
    'leave',
    'linkCharacter',
    'leaveCharacter',
    'setArchived',
    'keepSynced',
    'pictureSent',
    'messages',
    'handoffs',
    'noteHandoffs',
    'addNotice',
    'setNotice',
    'booksMissing',
    'open',
    'close',
    'send',
    'choosePack',
    'openPack',
    'changeAddress',
    'lastView',
    'notes',
    'saveNote',
    'removeNote',
    'pinnedRolls',
    'savePinnedRoll',
    'removePinnedRoll',
  ],
  books: ['list', 'update', 'setRules', 'delete', 'shareCollection', 'share'],
  duplicates: ['list'],
  sources: [
    'list',
    'chooseFile',
    'importFile',
    'reimport',
    'setEdition2024Books',
    'setEnabled',
    'setCampaigns',
    'sharing',
    'remove',
    'exportPreview',
    'exportXml',
    'rebuildIndex',
    'attribution',
  ],
  campaigns: [
    'list',
    'create',
    'open',
    'current',
    'bundles',
    'close',
    'update',
    'remove',
    'chooseXmlFile',
    'importXml',
    'exportPreview',
    'exportTo',
    'exportForPlayers',
    'choosePackage',
    'importPackage',
    'duplicate',
    'setArchived',
    'sample',
    'addSample',
  ],
  notes: ['save', 'remove', 'move', 'capture', 'addPicture'],
  noteTemplates: ['list', 'save', 'remove'],
  characters: [
    'list',
    'skipped',
    'save',
    'remove',
    'exportFile',
    'duplicate',
    'choosePortrait',
    'readFile',
    'importFile',
    'readPdf',
  ],
  npcs: ['save', 'remove', 'copyFrom', 'fromRecord'],
  scenes: ['save', 'remove', 'importImage'],
  counters: ['save', 'remove', 'move'],
  timers: ['save', 'remove', 'move'],
  pinnedRolls: ['save', 'remove'],
  sessions: ['save', 'remove'],
  messages: ['list', 'history', 'send', 'addPicture', 'start', 'edit', 'read', 'handItem'],
  pcs: ['save', 'remove', 'copyFrom'],
  encounters: ['save', 'remove', 'saveState', 'finish'],
  backups: [
    'list',
    'create',
    'restore',
    'openFolder',
    'chooseFile',
    'restoreFile',
    'copyStatus',
    'chooseCopyFolder',
    'stopCopying',
    'interrupted',
    'removeInterrupted',
  ],
  music: [
    'library',
    'chooseFolder',
    'addFolder',
    'removeFolder',
    'rescan',
    'updateTrack',
    'listPlaylists',
    'savePlaylist',
    'removePlaylist',
  ],
  phoneAudio: ['status', 'listDevices', 'connect', 'disconnect', 'forget', 'setSource'],
  homebrew: ['draft', 'save', 'remove', 'addToLibrary'],
  art: [
    'list',
    'chooseImage',
    'setCreature',
    'removeCreature',
    'setToken',
    'setCharacter',
    'removeCharacter',
    'setCampaignCover',
    'removeCampaignCover',
    'chooseFolder',
  ],
  icons: ['tables', 'available', 'credits', 'reportMiss'],
  compendium: ['search', 'get', 'findByKey', 'facets', 'suggest', 'searchText'],
} as const satisfies { [N in ApiNamespace]: readonly (keyof TrifoldApi[N])[] };

// Compile-time check: every method of TrifoldApi is listed in API_METHODS.
type UnlistedMethods = {
  [N in ApiNamespace]: Exclude<keyof TrifoldApi[N], (typeof API_METHODS)[N][number]>;
}[ApiNamespace];
const _everyMethodIsListed: UnlistedMethods extends never ? true : never = true;
void _everyMethodIsListed;

export function channelName(ns: ApiNamespace, method: string): string {
  return `trifold:${ns}.${method}`;
}

/**
 * A modifier combo pressed inside a web tab's page (ADR 0011). The page keeps the key; the
 * console gets a copy so table-time hotkeys still fire while a web page has focus.
 */
export interface WebTabInput {
  key: string;
  /** Where the key sits (`KeyboardEvent.code`), which hotkeys match by (ADR 0106). */
  code?: string;
  control: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
}

// ---------- joined campaigns (docs/PLAYER-MODE.md) ----------

/** A campaign this Library plays in. The device token stays in main; `claimed` says there is one. */
export interface JoinedSummary {
  /** The GM's campaign id. */
  campaignId: string;
  campaignName: string;
  /** The name the GM's device list shows for this player. */
  displayName: string;
  /**
   * Which of the player's characters is the sheet for which PC (ADR 0091); `pcId` null is the
   * character for the next PC held.
   */
  sheets: {
    pcId: string | null;
    characterId: string;
    /** What the sheet and the PC's card last showed in step (ADR 0093); null before. */
    synced?: SyncBase | null;
    /** Taken out of the campaign, until the table has heard (ADR 0093). */
    leaving?: true;
    /** The character's picture as last sent for the PC's portrait, by its path (ADR 0101). */
    pictureSent?: string;
  }[];
  /** What the GM changed on the player's characters while apart, until Got it (ADR 0093). */
  notices?: SyncNotice[];
  joinedAt: string;
  /** When this Library was last connected to the campaign's table. */
  lastLiveAt: string | null;
  /** When the player last opened its console, connected or not; null when never. */
  openedAt: string | null;
  /** This Library holds a claim at the table: it picked a character there before. */
  claimed: boolean;
  /**
   * The campaign's rules and Player Character Content (ADR 0086), as its table or player pack
   * last said; absent from tables older than the setting.
   */
  preferredEdition?: CharacterEdition;
  allowLegacy?: boolean;
  characterContent?: CharacterContent;
  /** Archived by the player (DESIGN.md §6.3): listed only under Show archived. */
  archived?: true;
}

/** A table on the local network that Join a campaign can list. */
export interface FoundTableSummary {
  campaignId: string;
  campaignName: string;
  /** Where to connect, `host:port`. */
  address: string;
  /** This Library has joined the campaign already. */
  joined: boolean;
  /** The table's app version, when it says (ADR 0076). */
  appVersion?: string;
  /** The table and this Trifold do not speak the same protocol: which side has to update. */
  update?: 'gm' | 'player';
}

/**
 * A player console's link to its GM's table. The first four are the phone page's; then a table
 * that is up with another campaign, an address that is not one to connect to, and a table on
 * another protocol (ADR 0076): the GM's Trifold or this one needs an update; and a table that
 * sent more than one message may hold, so the link dropped (audit 2026-12-13).
 */
export type PlayerLink =
  | 'connecting'
  | 'open'
  | 'reconnecting'
  | 'stopped'
  | 'otherCampaign'
  | 'refused'
  | 'gmUpdate'
  | 'playerUpdate'
  | 'tooLarge';

/** A joined campaign's table as this player last saw it, and when (PLAYER-MODE.md, "Not live"). */
export interface LastTableView {
  view: ClientView;
  at: string;
}

/** What a typed address turned out to be: a table, not a local address, or nothing answering. */
export type TablePeekResult =
  { ok: true; table: FoundTableSummary } | { ok: false; reason: 'address' | 'noAnswer' };

/** What Change address found: this campaign's table, or why the address was not taken. */
export type ChangeAddressResult =
  { ok: true } | { ok: false; reason: 'address' | 'noAnswer' | 'otherCampaign' };

/** Events pushed from main to a renderer without a request. */
export interface TrifoldEvents {
  presenterState: PresenterState;
  playerWindowChanged: { open: boolean };
  importProgress: ImportProgress;
  musicScan: MusicScanProgress;
  phoneAudioStatus: PhoneAudioStatus;
  webTabInput: WebTabInput;
  /** The console is closing: write every save still waiting on a timer, then call `app.savesFlushed`. */
  flushSaves: Record<string, never>;
  /** A copy to the second backup location finished or failed. */
  backupCopy: BackupCopyStatus;
  /** An update check started or answered, or the DM changed the setting. */
  updateStatus: UpdateStatus;
  /** The table server started, stopped, or a device came, went, claimed or was released. */
  tableStatus: TableStatus;
  /** A player's change for the console to apply. */
  tableIntent: TableIntentEvent;
  /** A roll a player made at the table (ADR 0059), for the DM's roll log. */
  tableRoll: TableRoll;
  /** A player dragging or dropping a token. */
  tableToken: TableTokenEvent;
  /** A player summoning, dismissing or keeping a summon. */
  tableSummon: TableSummonEvent;
  /** A sheet update to write to a PC card (ADR 0071). */
  tableSheet: TableSheetEvent;
  /** A player's sheet to keep on a PC card, to read (ADR 0078). */
  tableSheetShare: TableSheetShareEvent;
  /** A player's character picture for their PC's portrait (ADR 0101). */
  tablePicture: TablePictureEvent;
  tableLeft: TableLeftEvent;
  /**
   * A conversation of the open campaign changed (ADR 0103): a new message (`message`), its
   * members or name, or a read mark, from the GM or from a player at the table.
   */
  messages: { campaignId: string; conversation: TableConversation; message?: Message };
  /** The tables found on the local network, while Join a campaign is searching. */
  joinedTables: FoundTableSummary[];
  /** The open joined campaign's link to its table changed. */
  joinedLink: { campaignId: string; link: PlayerLink; tableVersion?: string };
  /** The open joined campaign's table sent something (never the device token). */
  joinedMessage: { campaignId: string; message: ServerMessage };
  /**
   * How many records a joined campaign's GM shares with it now (ADR 0060): sent when the
   * campaign opens and whenever the shared content was synced, removed or left behind.
   */
  joinedShared: {
    campaignId: string;
    records: number;
    /** Of those, how many step aside for the player's own copies of the same books. */
    ownCopies?: number;
  };
  /**
   * A joined campaign's pairings changed without the console asking (ADR 0091): the pairing with
   * no PC went to the PC just held, or a character paired in a more recent campaign left it.
   */
  joinedChanged: JoinedSummary;
}

export const EVENT_CHANNELS: { [E in keyof TrifoldEvents]: string } = {
  presenterState: 'trifold:event:presenter-state',
  playerWindowChanged: 'trifold:event:player-window-changed',
  importProgress: 'trifold:event:import-progress',
  musicScan: 'trifold:event:music-scan',
  phoneAudioStatus: 'trifold:event:phone-audio-status',
  webTabInput: 'trifold:event:web-tab-input',
  flushSaves: 'trifold:event:flush-saves',
  backupCopy: 'trifold:event:backup-copy',
  updateStatus: 'trifold:event:update-status',
  tableStatus: 'trifold:event:table-status',
  tableIntent: 'trifold:event:table-intent',
  tableRoll: 'trifold:event:table-roll',
  tableToken: 'trifold:event:table-token',
  tableSummon: 'trifold:event:table-summon',
  tableSheet: 'trifold:event:table-sheet',
  tableSheetShare: 'trifold:event:table-sheet-share',
  tablePicture: 'trifold:event:table-picture',
  tableLeft: 'trifold:event:table-left',
  messages: 'trifold:event:messages',
  joinedTables: 'trifold:event:joined-tables',
  joinedLink: 'trifold:event:joined-link',
  joinedMessage: 'trifold:event:joined-message',
  joinedShared: 'trifold:event:joined-shared',
  joinedChanged: 'trifold:event:joined-changed',
};

/** What `window.trifold` actually is: the API plus an event subscription. */
export interface TrifoldBridge extends TrifoldApi {
  on<E extends keyof TrifoldEvents>(
    event: E,
    listener: (payload: TrifoldEvents[E]) => void,
  ): () => void;
}
