import { z } from 'zod';
import { IsoDateTime } from './common';
import { MusicSettings } from './music';

/**
 * The `library.json` settings schema (DESIGN.md §4.2): what one Library remembers between
 * launches, from the open campaign and the player display to the workspace layouts, web tabs
 * and backup settings. The shell types a layout is made of (majors, minors, stage, dock) live
 * here too because a saved layout is part of this file. `LibrarySettings` is near the end.
 */
/** Majors: the stage's tabs (ADR 0004). One tab per kind, in at most two groups. */
/** Encounters holds the combat tracker while a fight runs (ADR 0005). */
export const MAJOR_KINDS = ['campaign', 'compendium', 'encounters', 'map'] as const;
export const MajorKind = z.enum(MAJOR_KINDS);
export type MajorKind = z.infer<typeof MajorKind>;

/** Minors: the dock's tools, the tall ones. Never on the stage. Dice, Hotkeys and Layouts are
 *  pop-ups from their buttons (ADR 0009) and are not part of a layout. Quick notes joined the
 *  dock in ADR 0018; a layout saved without it gets it as a closed section. */
/** Also the dock's order, the same in every layout: Scenes, Music, Quick notes, Counters, Timers. */
export const MINOR_KINDS = ['scenes', 'music', 'quickNotes', 'counters', 'timers'] as const;
export const MinorKind = z.enum(MINOR_KINDS);
export type MinorKind = z.infer<typeof MinorKind>;

/**
 * Web tabs (ADR 0011): the DM's own browser tabs on the stage, each a saved URL that loads
 * again at launch. They live with the Library's workspace settings and are keyed on the stage
 * as `web:<id>`, beside the fixed majors.
 */
export const WEB_TAB_PREFIX = 'web:';
/** The Electron session every web tab shares; `persist:` keeps logins across launches. */
export const WEB_TAB_PARTITION = 'persist:web';
/** The marks a web tab can wear on the stage; none is shared with a tool. */
export const WEB_TAB_ICONS = [
  'globe',
  'tome',
  'person',
  'scroll',
  'quill',
  'crown',
  'potion',
  'coin',
  'compass',
  'skull',
  'gem',
  'star',
] as const;
export const WebTabIcon = z.enum(WEB_TAB_ICONS);
export type WebTabIcon = z.infer<typeof WebTabIcon>;

export const WebTab = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  /** The saved address, loaded at launch and by Home; http(s) only, the main process refuses
   *  anything else. It changes only when the DM edits the tab. */
  url: z.string().min(1),
  /** The title follows the page until the DM names the tab. */
  autoTitle: z.boolean().default(true),
  icon: WebTabIcon.default('globe'),
  /** Page zoom factor (1 = 100%), kept per tab and re-applied after every navigation. */
  zoom: z.number().min(0.25).max(5).default(1),
});
export type WebTab = z.infer<typeof WebTab>;

/** Only http(s) pages are hosted in a web tab or handed to the system browser. */
export function isWebUrl(url: string): boolean {
  // No URL class here: this package builds without the DOM lib. A scheme, a host, no spaces.
  return /^https?:\/\/[^\s/?#:]+(:\d+)?([/?#]\S*)?$/i.test(url.trim());
}

/** `example.com/page` → `https://example.com/page`; anything already schemed is left alone. */
export function normalizeWebUrl(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  return isWebUrl(withScheme) ? withScheme : null;
}

export type WebTabKey = `${typeof WEB_TAB_PREFIX}${string}`;
/** A stage tab: a major, or a web tab by key. */
export type TabKey = MajorKind | WebTabKey;
/** A web tab's key as a stage tab; both consoles' stages take it. */
const WebTabKeyText = z.string().regex(/^web:.+/);
export const TabKey = z.union([MajorKind, WebTabKeyText]) as unknown as z.ZodType<TabKey>;

export function isWebTabKey(key: string): key is WebTabKey {
  return key.startsWith(WEB_TAB_PREFIX);
}
export function webTabKey(id: string): WebTabKey {
  return `${WEB_TAB_PREFIX}${id}`;
}
export function webTabId(key: WebTabKey): string {
  return key.slice(WEB_TAB_PREFIX.length);
}

export const DockMode = z.enum(['wide', 'narrow', 'icons', 'hidden']);
export type DockMode = z.infer<typeof DockMode>;

/**
 * The stage and dock schemas of one console, from its tab keys and its dock tools. The GM's and
 * the player's consoles have the same shape and differ only in the kinds they may name.
 */
function shellSchemas<Tab extends z.ZodType, Tool extends z.ZodType>(tab: Tab, tool: Tool) {
  const StageGroup = z.object({
    tabs: z.array(tab).default([]),
    active: tab.nullable().default(null),
  });
  const StageState = z.object({
    groups: z.array(StageGroup).min(1).max(2),
    /** Width share of the first group when there are two. */
    split: z.number().min(0.2).max(0.8).default(0.5),
    /** Index of the group filling the stage, or null. */
    maximized: z.number().int().min(0).max(1).nullable().default(null),
  });
  const DockSection = z.object({
    tool,
    open: z.boolean().default(false),
  });
  const DockState = z.object({
    state: DockMode.default('wide'),
    width: z.number().min(200).max(800).default(400),
    /** The strip's order; every tool appears once. */
    sections: z.array(DockSection).default([]),
  });
  return { StageGroup, StageState, DockSection, DockState };
}

const gmShell = shellSchemas(TabKey, MinorKind);

export const StageGroup = gmShell.StageGroup;
export type StageGroup = z.infer<typeof StageGroup>;

export const StageState = gmShell.StageState;
export type StageState = z.infer<typeof StageState>;

export const DockSection = gmShell.DockSection;
export type DockSection = z.infer<typeof DockSection>;

export const DockState = gmShell.DockState;
export type DockState = z.infer<typeof DockState>;

/**
 * What the live strip (the tray) shows besides Dice (ADR 0023): the VTT, Music and Encounters
 * sections, and single counters and timers of the open campaign by id. At most four; Dice is
 * always there and never counted.
 */
export const TRAY_SECTIONS = ['map', 'music', 'encounters'] as const;
export type TraySection = (typeof TRAY_SECTIONS)[number];
export type TrayItem = TraySection | `timer:${string}` | `counter:${string}`;
export const TRAY_MAX = 4;
export const DEFAULT_TRAY: readonly TrayItem[] = ['map', 'music', 'encounters'];

const TRAY_ITEM = /^(?:map|encounters|music|(?:timer|counter):[0-9A-Za-z]+)$/;
export function isTrayItem(value: unknown): value is TrayItem {
  return typeof value === 'string' && TRAY_ITEM.test(value);
}

/** Lenient: an item it does not know is dropped, as are repeats and anything past the fourth. */
const Tray = z
  .array(z.unknown())
  .transform((items): TrayItem[] => [...new Set(items.filter(isTrayItem))].slice(0, TRAY_MAX))
  .default([...DEFAULT_TRAY]);

/** What a layout captures: chrome only, never what is live or playing (ADR 0004 §6). */
export const ShellLayout = z.object({
  stage: StageState,
  dock: DockState,
  /** The tray's sections (ADR 0023); a layout saved before it gets today's tray. */
  tray: Tray,
});
export type ShellLayout = z.infer<typeof ShellLayout>;

/**
 * The player console (docs/PLAYER-MODE.md): the console a joined campaign opens, with its own
 * stage tabs and dock tools. They are separate kinds with a separate layout, so neither role's
 * saved layout can name the other's panels. Web tabs are shared; there is no tray to choose, the
 * player's strip is fixed.
 */
export const PLAYER_MAJOR_KINDS = ['table', 'sheets', 'compendium'] as const;
export const PlayerMajorKind = z.enum(PLAYER_MAJOR_KINDS);
export type PlayerMajorKind = z.infer<typeof PlayerMajorKind>;

/** Also the player dock's order: My characters, Initiative, Quick notes. */
export const PLAYER_MINOR_KINDS = ['myCharacters', 'initiative', 'quickNotes'] as const;
export const PlayerMinorKind = z.enum(PLAYER_MINOR_KINDS);
export type PlayerMinorKind = z.infer<typeof PlayerMinorKind>;

/** A player stage tab: a player major, or a web tab by key. */
export type PlayerTabKey = PlayerMajorKind | WebTabKey;
export const PlayerTabKey = z.union([
  PlayerMajorKind,
  WebTabKeyText,
]) as unknown as z.ZodType<PlayerTabKey>;

const playerShell = shellSchemas(PlayerTabKey, PlayerMinorKind);

export const PlayerStageGroup = playerShell.StageGroup;
export type PlayerStageGroup = z.infer<typeof PlayerStageGroup>;

export const PlayerStageState = playerShell.StageState;
export type PlayerStageState = z.infer<typeof PlayerStageState>;

export const PlayerDockSection = playerShell.DockSection;
export type PlayerDockSection = z.infer<typeof PlayerDockSection>;

export const PlayerDockState = playerShell.DockState;
export type PlayerDockState = z.infer<typeof PlayerDockState>;

export const PlayerShellLayout = z.object({
  stage: PlayerStageState,
  dock: PlayerDockState,
});
export type PlayerShellLayout = z.infer<typeof PlayerShellLayout>;

export const WorkspacePreset = z.object({
  name: z.string().min(1),
  layout: ShellLayout,
});
export type WorkspacePreset = z.infer<typeof WorkspacePreset>;

/** A player's named layout: player tabs and tools only, so it never names a GM panel. */
export const PlayerWorkspacePreset = z.object({
  name: z.string().min(1),
  layout: PlayerShellLayout,
});
export type PlayerWorkspacePreset = z.infer<typeof PlayerWorkspacePreset>;

export const WorkspaceSettings = z.object({
  /** The DM's named layouts, fully editable and app-wide. The starter set is copied in once. */
  presets: z.array(WorkspacePreset).default([]),
  seeded: z.boolean().default(false),
  /** Each campaign's console as it was left, by campaign slug. */
  consoles: z.record(z.string(), ShellLayout).default({}),
  /** The DM's saved web tabs (ADR 0011), Library-wide like the layouts. */
  webTabs: z.array(WebTab).default([]),
  /**
   * Each joined campaign's player console as it was left, by the GM's campaign id
   * (docs/PLAYER-MODE.md). Additive with a default; no schema bump.
   */
  playerConsoles: z.record(z.string(), PlayerShellLayout).default({}),
  /**
   * The player's named layouts: one list for every joined campaign, kept apart from the GM's
   * `presets`. Additive with a default; no schema bump.
   */
  playerPresets: z.array(PlayerWorkspacePreset).default([]),
});
export type WorkspaceSettings = z.infer<typeof WorkspaceSettings>;

/** `Library/library.json` — settings for one Library folder. DESIGN.md §4.2. */
export const LIBRARY_SCHEMA_VERSION = 5;

export const LibrarySettings = z.object({
  schemaVersion: z.literal(LIBRARY_SCHEMA_VERSION),
  /** Bumped by the app when the derived SQLite index layout changes; a lower value forces a rebuild. */
  indexVersion: z.number().int().nonnegative().default(0),
  /**
   * The campaign open when Trifold last closed. No longer written or read: every launch starts on
   * the Library (ADR 0079). Kept so files that carry it parse as before.
   */
  lastOpenCampaignSlug: z.string().nullable().default(null),
  /**
   * When each campaign this Library runs was last opened, by campaign id: the Campaigns page and
   * the top bar's switcher list the most recent first. Kept here, not in `campaign.json`, so
   * opening a campaign never changes its files or what an export carries. A joined campaign
   * keeps its own in `joined.json`. Additive with a default; no schema bump.
   */
  campaignOpenedAt: z.record(z.string(), IsoDateTime).default({}),
  theme: z.enum(['dark', 'light']).default('dark'),
  /** Electron display id the player window opens on. Null = pick the first non-primary display. */
  playerDisplayId: z.number().int().nullable().default(null),
  /**
   * Reserved before the update check was built and never read. The check's switch lives in the
   * app's `config.json` (`AppConfig.updates`, ADR 0034), since it belongs to the computer, not
   * a Library. Kept so existing `library.json` files parse unchanged.
   */
  checkForUpdates: z.boolean().default(false),
  /**
   * Source book names whose records count as 2024 rules even without a `[5.5e]` suffix
   * (DATA-FORMATS.md §2.10). Applied at import time; user-configured, empty by default.
   */
  edition2024Books: z.array(z.string()).default([]),
  /**
   * Source priority, highest first (ADR 0027): when a record is in several sources the
   * compendium shows the one from the source nearest the top. Sources not listed follow in the
   * default order (`sourceOrder` in @trifold/rules). Additive with a default; no schema bump.
   */
  sourcePriority: z.array(z.string()).default([]),
  /**
   * Books (ADR 0061), by `bookKey`: starred books answer first when a record is in several
   * places (after homebrew), and a book that is off is left out of the compendium. Kept in the
   * Library, so it holds whichever file a book came from, and through Re-parse. Only books that
   * differ from the default are listed. Additive with a default; no schema bump.
   */
  books: z
    .record(
      z.string(),
      z.object({ starred: z.boolean().default(false), off: z.boolean().default(false) }),
    )
    .default({}),
  /**
   * Collections (ADR 0062): named groups of books, by `bookKey`. A campaign listed in a
   * collection's `campaignIds` uses its books: while it is open, its compendium shows only the
   * imported books in the collections it uses (the SRD, homebrew and its own creatures always
   * show). A campaign in no collection shows every book. Kept in the Library beside the books,
   * as a file's campaigns are (ADR 0036). Additive with a default; no schema bump.
   */
  collections: z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1).max(80),
        bookKeys: z.array(z.string()).default([]),
        campaignIds: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  /**
   * Duplicates the GM settled (ADR 0063): `kind|key` → the copy that answers, as
   * `sourceId|bookKey|edition`. A chosen copy answers before homebrew and starred books, for that
   * record only. A copy that no longer exists leaves the record to the usual order. Additive with
   * a default; no schema bump.
   */
  duplicateChoices: z.record(z.string(), z.string()).default({}),
  /** Bundled sources (srd-2024, srd-2014) the user switched off; other sources carry their own flag. */
  disabledSourceIds: z.array(z.string()).default([]),
  backups: z
    .object({
      enabled: z.boolean().default(true),
      keepDays: z.number().int().min(1).max(365).default(14),
    })
    .prefault({}),
  music: MusicSettings.prefault({}),
  workspace: WorkspaceSettings.prefault({}),
  /**
   * The bundled sample campaign (ADR 0016) is added once per Library; `added` records that it
   * was, so deleting it is final. Settings › Sample campaign adds it again on request.
   */
  sampleCampaign: z.object({ added: z.boolean().default(false) }).prefault({}),
  /**
   * How this Library is used (ADR 0077), asked once of a new Library:
   * a game master gets the sample campaign, a player gets Join a campaign first. Null for a
   * Library made before the question or never asked, which works as a game master's. Additive
   * with a default; no schema bump.
   */
  role: z.enum(['gm', 'player']).nullable().default(null),
});
export type LibrarySettings = z.infer<typeof LibrarySettings>;

export function defaultLibrarySettings(): LibrarySettings {
  return LibrarySettings.parse({ schemaVersion: LIBRARY_SCHEMA_VERSION });
}
