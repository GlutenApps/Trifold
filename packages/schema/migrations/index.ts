// The source files are imported one by one: `src/index.ts` re-exports this module.
import { APP_CONFIG_SCHEMA_VERSION } from '../src/appConfig';
import { CAMPAIGN_SCHEMA_VERSION, PC_SCHEMA_VERSION } from '../src/campaign';
import { CHARACTER_SCHEMA_VERSION, SheetUrl } from '../src/character';
import { JOINED_SCHEMA_VERSION } from '../src/joined';
import { LIBRARY_SCHEMA_VERSION } from '../src/library';
import { MUSIC_SCHEMA_VERSION } from '../src/music';
import { NOTE_TEMPLATE_SCHEMA_VERSION } from '../src/noteTemplate';
import { RECORD_SCHEMA_VERSION } from '../src/record';
import { SOURCE_SCHEMA_VERSION } from '../src/source';
import { SHEET_NOTICES_SCHEMA_VERSION } from '../src/sync';
import {
  CONVERSATION_SCHEMA_VERSION,
  JOINED_HANDOFFS_SCHEMA_VERSION,
  JOINED_MESSAGES_SCHEMA_VERSION,
  MESSAGE_ATTACHMENT_SCHEMA_VERSION,
} from '../src/messages';

/**
 * Forward-only migrations for every stored file kind (CLAUDE.md ground rule 6).
 * A migration takes a document at `from` and returns it at `to`. `migrate()` applies them in order
 * until the document reaches the app's current version, then stamps `schemaVersion`.
 */
export type FileKind =
  | 'appConfig'
  | 'library'
  | 'source'
  | 'record'
  | 'campaign'
  | 'pc'
  | 'encounter'
  | 'adventure'
  | 'note'
  | 'npc'
  | 'scene'
  | 'musicLibrary'
  | 'playlist'
  | 'noteTemplate'
  | 'counter'
  | 'timer'
  | 'pinnedRoll'
  | 'session'
  | 'players'
  | 'joined'
  | 'sheetNotices'
  | 'conversation'
  | 'messageAttachment'
  | 'joinedMessages'
  | 'joinedHandoffs'
  | 'character';

export type JsonObject = Record<string, unknown>;

export interface Migration {
  from: number;
  to: number;
  migrate: (doc: JsonObject) => JsonObject;
}

export type MigrationRegistry = Record<FileKind, Migration[]>;
export type VersionTable = Record<FileKind, number>;

/**
 * The version each file kind is written at: the constant its Zod schema's `schemaVersion` literal
 * uses, so the two cannot drift. Bumping one means a migration from the old version in
 * `MIGRATIONS` for every kind that shares the constant; several tests hard-code these numbers,
 * and the migration test's fixture table keeps its own.
 *
 * The rule: a new saved field whose loss would matter to the user raises its file's version, with
 * a migration (an identity one when nothing about the old shape changes). Files are read through
 * Zod, which drops keys it does not know, and written back from what was read, so an older build
 * that opened a newer file would silently lose the new fields on its next save. Raising the
 * version makes the older build refuse the file instead (`NewerFileError`).
 */
export const CURRENT_SCHEMA_VERSION: VersionTable = {
  appConfig: APP_CONFIG_SCHEMA_VERSION,
  library: LIBRARY_SCHEMA_VERSION,
  source: SOURCE_SCHEMA_VERSION,
  record: RECORD_SCHEMA_VERSION,
  campaign: CAMPAIGN_SCHEMA_VERSION,
  pc: PC_SCHEMA_VERSION,
  encounter: CAMPAIGN_SCHEMA_VERSION,
  adventure: CAMPAIGN_SCHEMA_VERSION,
  note: CAMPAIGN_SCHEMA_VERSION,
  npc: CAMPAIGN_SCHEMA_VERSION,
  scene: CAMPAIGN_SCHEMA_VERSION,
  musicLibrary: MUSIC_SCHEMA_VERSION,
  playlist: MUSIC_SCHEMA_VERSION,
  noteTemplate: NOTE_TEMPLATE_SCHEMA_VERSION,
  counter: CAMPAIGN_SCHEMA_VERSION,
  timer: CAMPAIGN_SCHEMA_VERSION,
  pinnedRoll: CAMPAIGN_SCHEMA_VERSION,
  session: CAMPAIGN_SCHEMA_VERSION,
  players: CAMPAIGN_SCHEMA_VERSION,
  joined: JOINED_SCHEMA_VERSION,
  sheetNotices: SHEET_NOTICES_SCHEMA_VERSION,
  conversation: CONVERSATION_SCHEMA_VERSION,
  messageAttachment: MESSAGE_ATTACHMENT_SCHEMA_VERSION,
  joinedMessages: JOINED_MESSAGES_SCHEMA_VERSION,
  joinedHandoffs: JOINED_HANDOFFS_SCHEMA_VERSION,
  character: CHARACTER_SCHEMA_VERSION,
};

/**
 * Every kind at `CAMPAIGN_SCHEMA_VERSION`. Changes nothing: campaign files gained fields while at
 * version 1 (the campaign's shared books, rules and setting, a scene's map and fog, the table's
 * movement locks and summoning, and more) that an older build would drop when it saves, so from
 * version 2 those builds refuse them instead (DATA-FORMATS.md §5).
 */
const CAMPAIGN_V2: Migration[] = [{ from: 1, to: 2, migrate: (doc) => doc }];

/** Registered migrations, oldest first. Add an entry whenever a schema version is bumped. */
export const MIGRATIONS: MigrationRegistry = {
  appConfig: [],
  library: [
    {
      from: 1,
      to: 2,
      // ADR 0004: the panel-column workspace became stage + dock; old layouts cannot be mapped.
      migrate: (doc) => ({ ...doc, workspace: { presets: [], seeded: false, consoles: {} } }),
    },
    {
      from: 2,
      to: 3,
      // ADR 0005: the Combat tab folded into Encounters; layouts and starters are reset.
      migrate: (doc) => ({ ...doc, workspace: { presets: [], seeded: false, consoles: {} } }),
    },
    {
      from: 3,
      to: 4,
      // ADR 0008: the TV controls tool folded into the TV tab; saved layouts drop its dock section.
      migrate: (doc) => ({ ...doc, workspace: dropDockTool(doc['workspace'], 'tv') }),
    },
    {
      from: 4,
      to: 5,
      // ADR 0009: Dice, Hotkeys and Layouts became pop-ups; saved layouts drop their dock sections.
      migrate: (doc) => ({
        ...doc,
        workspace: ['dice', 'hotkeys', 'layouts'].reduce(
          (ws, tool) => dropDockTool(ws, tool),
          doc['workspace'],
        ),
      }),
    },
    {
      from: 5,
      to: 6,
      // Changes nothing. Settings added at version 5 (recently opened campaigns, source priority,
      // books, collections, settled duplicates, the Library's role, the player's layouts) would
      // be dropped by older builds when they save, so those builds now refuse the file instead.
      migrate: (doc) => doc,
    },
    {
      from: 6,
      to: 7,
      // Changes nothing. Layouts may now name the Messages dock tool (ADR 0103), which an older
      // build's layout schema does not know, so those builds refuse the file instead.
      migrate: (doc) => doc,
    },
  ],
  source: [],
  record: [],
  campaign: CAMPAIGN_V2,
  pc: [
    {
      from: 1,
      to: 2,
      // ADR 0070: the sheet link is any sheet's, not one site's. A value that is not a web
      // address (or is too long to be one, by the shared rule) is dropped rather than kept where
      // nothing could open it.
      migrate: ({ dndBeyondUrl, ...doc }) =>
        SheetUrl.safeParse(dndBeyondUrl).success ? { ...doc, sheetUrl: dndBeyondUrl } : doc,
    },
    // ADR 0093: the card keeps the player's character it is for (`character`). Nothing older
    // changes; the bump keeps an older build from dropping it.
    { from: 2, to: 3, migrate: (doc) => doc },
  ],
  encounter: CAMPAIGN_V2,
  adventure: CAMPAIGN_V2,
  note: CAMPAIGN_V2,
  npc: CAMPAIGN_V2,
  scene: CAMPAIGN_V2,
  musicLibrary: [],
  playlist: [],
  noteTemplate: [],
  counter: CAMPAIGN_V2,
  timer: CAMPAIGN_V2,
  pinnedRoll: CAMPAIGN_V2,
  session: CAMPAIGN_V2,
  players: CAMPAIGN_V2,
  joined: [
    {
      from: 1,
      to: 2,
      // ADR 0091: the one linked character becomes a pairing with no PC yet, which the first
      // connection gives the PC held; the GM's last answer goes with it.
      migrate: (doc) => {
        const { characterId, sheetAnswered, ...rest } = doc;
        if (Array.isArray(rest['sheets'])) return rest;
        return {
          ...rest,
          sheets:
            typeof characterId === 'string' && characterId
              ? [
                  {
                    pcId: null,
                    characterId,
                    answered: typeof sheetAnswered === 'string' ? sheetAnswered : null,
                  },
                ]
              : [],
        };
      },
    },
    {
      from: 2,
      to: 3,
      // ADR 0093: the GM's last answer goes; each pairing's last synced values are found again at
      // the next connection, the sheet's numbers going to the card as a new link's would.
      migrate: (doc) => ({
        ...doc,
        sheets: Array.isArray(doc['sheets'])
          ? doc['sheets'].map((s: unknown) => {
              if (!s || typeof s !== 'object') return s;
              const { answered: _answered, ...rest } = s as JsonObject;
              return { ...rest, synced: null };
            })
          : doc['sheets'],
      }),
    },
  ],
  sheetNotices: [],
  // A message may carry a picture and then no text (ADR 0103): nothing changes in the file, but an
  // older build would refuse such a message, so it refuses the file instead.
  // A message may carry a roll (3), a record or a handout (4), or an item (5): the same, for the
  // same reason.
  conversation: [
    { from: 1, to: 2, migrate: (doc) => doc },
    { from: 2, to: 3, migrate: (doc) => doc },
    { from: 3, to: 4, migrate: (doc) => doc },
    { from: 4, to: 5, migrate: (doc) => doc },
    // A record, a handout's text and an item's record copy move to their own files (ADR 0105).
    // That move needs the file system, so `ConversationStore.open` makes it; an older build would
    // read the stubs left behind as messages it does not know, so it refuses the file instead.
    { from: 5, to: 6, migrate: (doc) => doc },
  ],
  messageAttachment: [],
  joinedMessages: [
    { from: 1, to: 2, migrate: (doc) => doc },
    { from: 2, to: 3, migrate: (doc) => doc },
    { from: 3, to: 4, migrate: (doc) => doc },
    { from: 4, to: 5, migrate: (doc) => doc },
  ],
  joinedHandoffs: [],
  character: [
    {
      from: 1,
      to: 2,
      // Changes nothing. Fields added at version 1 (the HP log, coins, conditions, death saves,
      // item uses, the build log, Pact Magic slots and more) would be dropped by older builds
      // when they save, so those builds now refuse the file instead.
      migrate: (doc) => doc,
    },
    {
      from: 2,
      to: 3,
      // ADR 0091: `builtFor` becomes `campaign`, the one campaign the character is in; `dead`
      // and `archived` are new. Older builds would drop all three when they save.
      migrate: (doc) => {
        const { builtFor, ...rest } = doc;
        return builtFor === undefined || rest['campaign'] !== undefined
          ? rest
          : { ...rest, campaign: builtFor };
      },
    },
    {
      from: 3,
      to: 4,
      // Changes nothing. A class's own spellcasting ability and a spell's class (ADR 0085 item
      // 6) are new; older builds would drop them when they save, so they refuse the file instead.
      migrate: (doc) => doc,
    },
    {
      from: 4,
      to: 5,
      // Changes nothing. The sheet's story (personality, ideals, bonds, flaws, appearance,
      // backstory, allies) is new; older builds would drop it when they save, so they refuse the
      // file instead.
      migrate: (doc) => doc,
    },
  ],
};

/** Removes one minor tool from every saved layout's dock (presets and per-campaign consoles). */
function dropDockTool(workspace: unknown, tool: string): unknown {
  if (!isJsonObject(workspace)) return workspace;
  const strip = (layout: unknown): unknown => {
    if (!isJsonObject(layout) || !isJsonObject(layout['dock'])) return layout;
    const dock = layout['dock'];
    const sections = Array.isArray(dock['sections'])
      ? dock['sections'].filter((s) => !(isJsonObject(s) && s['tool'] === tool))
      : dock['sections'];
    return { ...layout, dock: { ...dock, sections } };
  };
  const presets = Array.isArray(workspace['presets'])
    ? workspace['presets'].map((p) => (isJsonObject(p) ? { ...p, layout: strip(p['layout']) } : p))
    : workspace['presets'];
  const consoles = isJsonObject(workspace['consoles'])
    ? Object.fromEntries(Object.entries(workspace['consoles']).map(([k, v]) => [k, strip(v)]))
    : workspace['consoles'];
  return { ...workspace, presets, consoles };
}

export class MigrationError extends Error {
  override name = 'MigrationError';
}

/** The file was written by a newer app than this one: it is refused, never read and saved back. */
export class NewerFileError extends MigrationError {
  override name = 'NewerFileError';
  constructor(
    readonly kind: FileKind,
    readonly version: number,
    readonly supported: number,
  ) {
    super(
      `${kind}: schemaVersion ${version} is newer than this app supports (${supported}). Update the app.`,
    );
  }
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function createMigrator(registry: MigrationRegistry, versions: VersionTable) {
  return function migrate(kind: FileKind, doc: unknown): JsonObject {
    if (!isJsonObject(doc)) {
      throw new MigrationError(`${kind}: expected a JSON object`);
    }
    const target = versions[kind];
    const raw = doc['schemaVersion'];
    // Files written before versioning existed are treated as version 1.
    let version = typeof raw === 'number' && Number.isInteger(raw) ? raw : 1;
    if (version > target) {
      throw new NewerFileError(kind, version, target);
    }
    let current: JsonObject = { ...doc, schemaVersion: version };
    while (version < target) {
      const step = registry[kind].find((m) => m.from === version);
      if (!step) {
        throw new MigrationError(`${kind}: no migration from schemaVersion ${version}`);
      }
      current = { ...step.migrate(current), schemaVersion: step.to };
      version = step.to;
    }
    return current;
  };
}

/**
 * A PC card carries the player's shared sheet (ADR 0078), a character document inside the card
 * with its own schema version. It comes forward with the card; one that cannot (written by a
 * newer app, or with no step from its version) is left out, so the card still loads. The player
 * owns the sheet and can share it again.
 */
export function withSharedSheet(
  pc: JsonObject,
  character: (doc: unknown) => JsonObject,
): JsonObject {
  const shared = pc['playerSheet'];
  if (shared === undefined) return pc;
  if (isJsonObject(shared)) {
    try {
      return { ...pc, playerSheet: { ...shared, character: character(shared['character']) } };
    } catch {
      // Falls through: the card without the sheet.
    }
  }
  const rest = { ...pc };
  delete rest['playerSheet'];
  return rest;
}

const migrateFile = createMigrator(MIGRATIONS, CURRENT_SCHEMA_VERSION);

export function migrate(kind: FileKind, doc: unknown): JsonObject {
  const current = migrateFile(kind, doc);
  return kind === 'pc'
    ? withSharedSheet(current, (sheet) => migrateFile('character', sheet))
    : current;
}
