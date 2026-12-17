import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ulid } from 'ulid';
import type {
  ClientMessage,
  ChangeAddressResult,
  FoundTableSummary,
  OpenPackResult,
  PlayerPackInfo,
  JoinedSummary,
  LastTableView,
  PlayerLink,
  ServerMessage,
  TablePeekResult,
} from '@trifold/api';
import {
  CharacterContent,
  JoinedCampaignId,
  SyncBase,
  SyncNotice,
  type JoinedCampaign,
  type Note,
  type PinnedRoll,
  type PlayerSheet,
  type SheetPairing,
} from '@trifold/schema';
import {
  bookKey,
  fitSheetShare,
  applyTalk,
  HOMEBREW_SOURCE_NAME,
  isTablePicturePath,
  TABLE_PICTURE_ROUTES,
  isTalkUpdate,
  type TalkState,
  sharedSourceId,
  tableUrl,
  whoMustUpdate,
} from '@trifold/rules';
import type { LibrarySession } from '../library/session';
import { errorMessage, type Logger } from '../log';
import type { FoundTable } from '../table/mdns';
import { TableDiscovery } from './discovery';
import {
  dropRemoved,
  keepSynced,
  leaveCharacter,
  notePictureSent,
  pair,
  pairHeld,
  pairingOf,
} from './pairings';
import {
  formatTableAddress,
  LanClient,
  parseTableAddress,
  peekTable,
  type LanSocket,
  type TableEndpoint,
} from './lanClient';
import { cleanShared, JoinedStore } from './store';
import { readPlayerPack, type PlayerPackManifest } from '../table/playerPack';

/**
 * What the renderer may do about joined campaigns (docs/PLAYER-MODE.md): list them, look for
 * tables on the local network, ask a typed address which campaign it is, join and leave, and
 * open one, which keeps a connection to its GM's table for as long as it is open.
 *
 * The network is used only by the search, `peek` and an open campaign, all started by the
 * player, all on the local network (CLAUDE.md ground rule 1).
 */
export interface JoinedServiceOptions {
  session: LibrarySession;
  logger: Logger;
  /** Off (in tests), nothing here searches or connects. */
  enabled: boolean;
  /** This app's version, which a table is told when this Trifold joins it (ADR 0076). */
  appVersion?: string;
  /** The list of tables changed while Join a campaign is searching. */
  onTables(tables: FoundTableSummary[]): void;
  /** The open campaign's link changed. */
  onLink?(event: { campaignId: string; link: PlayerLink; tableVersion?: string }): void;
  /** The open campaign's table sent something. */
  onMessage?(event: { campaignId: string; message: ServerMessage }): void;
  /** Where pictures fetched from tables are kept: derived data, outside the Library. */
  cacheDir?: string;
  /**
   * A joined campaign's shared content changed on disk (synced, unshared, or the campaign was
   * left), or the campaign was opened: the index is brought in line, and the console is told
   * how many records the campaign holds.
   */
  onShared?(campaignId: string, records: number): void | Promise<void>;
  /** A joined campaign's pairings changed without the console asking (ADR 0091). */
  onChanged?(summary: JoinedSummary): void;
  /**
   * One of the Library's characters as its sheet shows it (ADR 0078), shared with the GM to read
   * on the PC card the player holds; null when the character is gone.
   */
  characterSheet?(characterId: string): Promise<PlayerSheet | null>;
  /** How long after a change the sheet is shared; tests shorten it. */
  shareDelayMs?: number;
  /** Tests replace the search, the socket and the fetches. */
  discovery?: (
    onChange: (tables: FoundTable[]) => void,
  ) => Pick<TableDiscovery, 'start' | 'stop' | 'list'>;
  open?: (url: string, origin: string) => LanSocket;
  fetchPicture?: (url: string) => Promise<{ body: Uint8Array; type: string } | null>;
  fetchShared?: (
    url: string,
    token: string,
  ) => Promise<{ hash: string; records: unknown[] } | null>;
}

/**
 * The campaign's rules and setting from a table or a player pack (ADR 0086), checked: they came
 * from another computer. Whatever does not parse is left as it was.
 */
export function campaignRules(
  raw: unknown,
): Partial<Pick<JoinedCampaign, 'preferredEdition' | 'allowLegacy' | 'characterContent'>> {
  if (!raw || typeof raw !== 'object') return {};
  const r = raw as Record<string, unknown>;
  const content = CharacterContent.safeParse(r['characterContent']);
  return {
    ...(r['preferredEdition'] === '2014' || r['preferredEdition'] === '2024'
      ? { preferredEdition: r['preferredEdition'] }
      : {}),
    ...(typeof r['allowLegacy'] === 'boolean' ? { allowLegacy: r['allowLegacy'] } : {}),
    ...(content.success ? { characterContent: content.data } : {}),
  };
}

/** What the renderer sees of a joined campaign: never the device token, only that there is one. */
export function summarize(joined: JoinedCampaign): JoinedSummary {
  return {
    campaignId: joined.campaignId,
    campaignName: joined.campaignName,
    displayName: joined.displayName,
    sheets: joined.sheets.map((s) => ({
      pcId: s.pcId,
      characterId: s.characterId,
      ...(s.synced ? { synced: s.synced } : {}),
      ...(s.leaving ? { leaving: true as const } : {}),
      ...(s.pictureSent ? { pictureSent: s.pictureSent } : {}),
    })),
    ...(joined.notices.length ? { notices: joined.notices } : {}),
    joinedAt: joined.joinedAt,
    lastLiveAt: joined.lastLiveAt,
    openedAt: joined.openedAt,
    claimed: !!joined.deviceToken,
    ...(joined.preferredEdition ? { preferredEdition: joined.preferredEdition } : {}),
    ...(joined.allowLegacy !== undefined ? { allowLegacy: joined.allowLegacy } : {}),
    ...(joined.characterContent ? { characterContent: joined.characterContent } : {}),
    ...(joined.archived ? { archived: true as const } : {}),
  };
}

const PICTURE_MAX_BYTES = 16 * 1024 * 1024;
/** The cache folder of message pictures, one folder in it per conversation. */
const MESSAGE_PICTURES = 'm';

/** The conversation a message picture's path is of, when it is one and its id is safe as a name. */
function messagePictureConversation(path: string): string | null {
  const match = TABLE_PICTURE_ROUTES.messagePicture.exec(path);
  if (!match) return null;
  let id: string;
  try {
    id = decodeURIComponent(match[1]!);
  } catch {
    return null;
  }
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null;
}
const PICTURE_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
/** The newest view is written to the cache this long after it arrived, not once per message. */
const VIEW_SAVE_MS = 2000;
/** The player's conversations are written at most this often (ADR 0103). */
const TALK_SAVE_MS = 2000;
const VIEW_FILE = 'last-view.json';
/** Failed attempts at one address before the next one is tried. */
const TRIES_PER_ADDRESS = 2;

/**
 * A response's body, or null once it passes `max` bytes: read piece by piece, so a table that
 * declares no length (or a false one) cannot make this app hold more than the limit.
 */
export async function readLimited(res: Response, max: number): Promise<Uint8Array | null> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

async function fetchPicture(url: string): Promise<{ body: Uint8Array; type: string } | null> {
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
  const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (!res.ok || !type.startsWith('image/')) return null;
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > PICTURE_MAX_BYTES) return null;
  const body = await readLimited(res, PICTURE_MAX_BYTES);
  return body ? { body, type } : null;
}

/** Shared content larger than this is not fetched. */
const SHARED_MAX_BYTES = 64 * 1024 * 1024;

/**
 * Asks a table for what its campaign shares (ADR 0060). The device token goes in a header: it
 * is what proves this is a device the table knows.
 */
async function fetchShared(
  url: string,
  token: string,
): Promise<{ hash: string; records: unknown[] } | null> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok || Number(res.headers.get('content-length') ?? 0) > SHARED_MAX_BYTES) return null;
  const bytes = await readLimited(res, SHARED_MAX_BYTES);
  if (!bytes) return null;
  const body = JSON.parse(new TextDecoder().decode(bytes)) as {
    hash?: unknown;
    records?: unknown;
  } | null;
  if (!body || typeof body.hash !== 'string' || !Array.isArray(body.records)) return null;
  return { hash: body.hash, records: body.records as unknown[] };
}

/**
 * A pack is older than what a Library holds when the content differs and the Library's was made
 * later: the table's sync, or a newer pack.
 */
export function packIsOlder(
  held: { hash: string; at: string } | null,
  pack: Pick<PlayerPackManifest, 'hash' | 'createdAt'>,
): boolean {
  if (!held || held.hash === pack.hash) return false;
  return Date.parse(held.at) > Date.parse(pack.createdAt);
}

/** The one joined campaign that is open, and its connection. */
interface OpenCampaign {
  campaignId: string;
  client: LanClient | null;
  endpoint: TableEndpoint | null;
  link: PlayerLink;
  /** The table's app version, as it last said (ADR 0076). */
  tableVersion?: string;
  failures: number;
  /** Addresses that worked before, from `joined.json`. */
  saved: TableEndpoint[];
  token: string | undefined;
  /**
   * Which character is the sheet for which PC (ADR 0091), each with what it and the card last
   * showed in step (ADR 0093), as `joined.json` keeps them.
   */
  sheets: readonly SheetPairing[];
  /** The PCs this connection holds, each with what was sent for it on this connection. */
  held: Map<string, HeldSheet>;
  /** The conversations the table sent on this connection (ADR 0103); null until it has. */
  talk: TalkState | null;
}

/** What a connection sent for one PC it holds (ADR 0078). */
interface HeldSheet {
  /** The last sheet shared, and the share waiting to go. */
  shared: string | null;
  timer: ReturnType<typeof setTimeout> | null;
}

/** A sheet is shared this long after its last change, so one being edited goes once. */
const SHARE_DELAY_MS = 1500;

export class JoinedService {
  private readonly discovery: Pick<TableDiscovery, 'start' | 'stop' | 'list'>;
  /** Join a campaign is listing tables. */
  private searching = false;
  private discovering = false;
  private current: OpenCampaign | null = null;
  /** The campaigns this Library has joined, so a found table can say it is one of them. */
  private joinedIds = new Set<string>();

  constructor(private readonly opts: JoinedServiceOptions) {
    const onChange = () => {
      if (this.searching) this.opts.onTables(this.tables());
      this.tableSeen();
    };
    this.discovery = opts.discovery ? opts.discovery(onChange) : new TableDiscovery(onChange);
  }

  /** Changes to `joined.json` in the order they were asked for, each starting from the last. */
  private writes: Promise<unknown> = Promise.resolve();

  /**
   * Runs one change to a joined campaign's file after the ones before it. A connection that
   * opens saves its address, its claim and the campaign's name within moments of each other;
   * each is a read and a write, and unqueued the last one to land dropped the others.
   */
  private save(what: string, change: (store: JoinedStore) => Promise<unknown>): void {
    const run = this.writes.then(() => change(this.store()));
    this.writes = run.catch((err: unknown) => {
      this.opts.logger.warn(`joined: could not save ${what}: ${errorMessage(err)}`);
    });
  }

  /**
   * Runs one change in the same queue and hands back what it made: the caller hears of a
   * failure, and the queue goes on to the next change.
   */
  private queued<T>(change: (store: JoinedStore) => Promise<T>): Promise<T> {
    const run = this.writes.then(() => change(this.store()));
    this.writes = run.catch(() => undefined);
    return run;
  }

  /** Resolves once every save asked for so far has been written (quitting, and tests). */
  async settled(): Promise<void> {
    this.flushView();
    await Promise.all([this.writes, this.viewWrites, this.sharedSync]);
  }

  // ---------- shared content (ADR 0060) ----------

  private sharedSync: Promise<void> = Promise.resolve();

  /**
   * The player's own sources changed (an import, a re-parse, a book turned on or off): which
   * shared records step aside for their own copies may have too, so the console hears again.
   */
  async ownSourcesChanged(): Promise<void> {
    const current = this.current;
    if (!current) return;
    const count = await this.store().sharedCount(current.campaignId);
    await this.opts.onShared?.(current.campaignId, count);
  }

  /** The open joined campaign's shared source, which the compendium shows while it is open. */
  openSharedSourceId(): string | null {
    return this.current ? sharedSourceId(this.current.campaignId) : null;
  }

  /**
   * The table said what its campaign shares now. When this Library holds something else, it
   * fetches the whole set and replaces its copy; an empty hash means nothing is shared, and the
   * copy goes. What arrives is checked record by record before it is kept.
   */
  private syncShared(current: OpenCampaign, hash: string): void {
    const { campaignId } = current;
    this.sharedSync = this.sharedSync
      .then(async () => {
        const store = this.store();
        const held = await store.sharedInfo(campaignId);
        // Nothing shared and nothing held, or the same set: done.
        if (hash ? held?.hash === hash : !held) return;
        let count = 0;
        if (!hash) {
          await store.removeShared(campaignId);
        } else {
          if (this.current !== current || !current.endpoint || !current.token) return;
          const url = `${tableUrl(current.endpoint.host, current.endpoint.port)}/shared`;
          const got = await (this.opts.fetchShared ?? fetchShared)(url, current.token);
          if (!got) return;
          if (!got.hash) {
            // The GM unshared everything while this was on its way: the answer is the newer
            // word, and an empty copy would only hide that nothing is shared.
            await store.removeShared(campaignId);
          } else {
            const records = cleanShared(campaignId, got.records);
            await store.writeShared(campaignId, { hash: got.hash, records });
            count = records.length;
            this.opts.logger.info(`joined: shared content updated, ${records.length} records`);
          }
        }
        await this.opts.onShared?.(campaignId, count);
      })
      .catch((err: unknown) => {
        this.opts.logger.warn(`joined: shared content did not sync: ${errorMessage(err)}`);
      });
  }

  /**
   * What a content set reads for a character built for a joined campaign (ADR 0086): the
   * campaign's setting and rules, and its shared records that are the GM's homebrew, by id.
   * Null when this Library has not joined it.
   */
  async contentContext(
    campaignId: string,
  ): Promise<{ joined: JoinedCampaign; homebrewIds: string[] } | null> {
    if (!this.opts.session.store) return null;
    const joined = await this.store()
      .get(campaignId)
      .catch(() => null);
    if (!joined) return null;
    const content = joined.characterContent;
    const wantsHomebrew =
      content?.mode === 'onlyBooks' && content.books.some((b) => b.kind === 'homebrew');
    const homebrewIds = wantsHomebrew
      ? (await this.store().sharedRecords(sharedSourceId(campaignId)))
          .filter((r) => r.sharedFrom?.sourceName === HOMEBREW_SOURCE_NAME)
          .map((r) => r.id)
      : [];
    return { joined, homebrewIds };
  }

  /** The books a joined campaign's shared content holds records of, as `bookKey`s. */
  async sharedBookKeys(campaignId: string): Promise<Set<string>> {
    if (!this.opts.session.store) return new Set();
    const records = await this.store().sharedRecords(sharedSourceId(campaignId));
    return new Set(records.flatMap((r) => (r.sourceBook ? [bookKey(r.sourceBook)] : [])));
  }

  private store(): JoinedStore {
    const store = this.opts.session.store;
    if (!store) throw new Error('No Library is open');
    return new JoinedStore(store, (message) => this.opts.logger.warn(`joined: ${message}`));
  }

  /** The search runs while Join a campaign is listing or a campaign is open, and never else. */
  private syncDiscovery(): void {
    const want = this.opts.enabled && (this.searching || this.current !== null);
    if (want === this.discovering) return;
    this.discovering = want;
    if (want) this.discovery.start();
    else this.discovery.stop();
    this.opts.logger.info(
      want ? 'joined: looking for tables on the local network' : 'joined: stopped looking',
    );
  }

  async list(): Promise<JoinedSummary[]> {
    const all = await this.store().list();
    this.joinedIds = new Set(all.map((j) => j.campaignId));
    return all.map(summarize);
  }

  /** One row per campaign found, at the first address it gave. */
  private tables(): FoundTableSummary[] {
    if (!this.searching) return [];
    const seen = new Set<string>();
    const out: FoundTableSummary[] = [];
    for (const table of this.discovery.list()) {
      const host = table.addresses[0];
      if (!host || seen.has(table.campaignId)) continue;
      seen.add(table.campaignId);
      out.push({
        campaignId: table.campaignId,
        campaignName: table.campaignName,
        address: formatTableAddress({ host, port: table.port }),
        joined: this.joinedIds.has(table.campaignId),
        ...(table.appVersion ? { appVersion: table.appVersion } : {}),
        // A search hears the table's protocol before anything connects (ADR 0076).
        ...(whoMustUpdate(table.protocol) ? { update: whoMustUpdate(table.protocol)! } : {}),
      });
    }
    return out;
  }

  /** Starts looking for tables on the local network; `onTables` follows the list. */
  async startSearch(): Promise<FoundTableSummary[]> {
    if (!this.opts.enabled) return [];
    await this.list().catch(() => undefined);
    this.searching = true;
    this.syncDiscovery();
    return this.tables();
  }

  stopSearch(): void {
    this.searching = false;
    this.syncDiscovery();
  }

  /** Asks the table at a typed address which campaign it is. Nothing is sent to it. */
  async peek(address: string): Promise<TablePeekResult> {
    const endpoint = parseTableAddress(address);
    if (!endpoint) return { ok: false, reason: 'address' };
    if (!this.opts.enabled) return { ok: false, reason: 'noAnswer' };
    const answer = await peekTable(endpoint, this.opts.open);
    if (!answer) return { ok: false, reason: 'noAnswer' };
    await this.list().catch(() => undefined);
    return {
      ok: true,
      table: {
        campaignId: answer.campaignId,
        campaignName: answer.campaignName,
        address: formatTableAddress(endpoint),
        joined: this.joinedIds.has(answer.campaignId),
        ...(answer.appVersion ? { appVersion: answer.appVersion } : {}),
        ...(answer.update ? { update: answer.update } : {}),
      },
    };
  }

  async join(input: {
    campaignId: string;
    campaignName: string;
    displayName: string;
    address: string;
  }): Promise<JoinedSummary> {
    const endpoint = parseTableAddress(input.address);
    if (!endpoint) throw new Error('That is not an address on the local network.');
    // Joining again changes a file an open connection may be saving to: in the queue with those.
    const joined = await this.queued((store) =>
      store.join({
        campaignId: input.campaignId,
        campaignName: input.campaignName.trim().slice(0, 200),
        displayName: input.displayName,
        address: formatTableAddress(endpoint),
      }),
    );
    this.joinedIds.add(joined.campaignId);
    // The id is the GM's; the name is free text from the network, so it stays out of the log.
    this.opts.logger.info(`joined: joined campaign ${joined.campaignId}`);
    if (this.searching) this.opts.onTables(this.tables());
    return summarize(joined);
  }

  /**
   * A character of the Library changed (ADR 0078): for each PC held that it is paired with, its
   * sheet is shared again. Its values reach the card through the console (ADR 0093).
   */
  characterChanged(characterId: string): void {
    const current = this.current;
    if (!current) return;
    for (const pcId of current.held.keys()) {
      if (pairingOf(current.sheets, pcId)?.characterId !== characterId) continue;
      this.queueShare(current, pcId);
    }
  }

  /**
   * Shares the sheet paired with a PC held (ADR 0078), a moment after the last change; when the
   * player unpairs it, takes it back.
   */
  private queueShare(current: OpenCampaign, pcId: string): void {
    const held = current.held.get(pcId);
    if (!held) return;
    if (held.timer) clearTimeout(held.timer);
    held.timer = setTimeout(() => {
      held.timer = null;
      void this.shareSheet(current, pcId);
    }, this.opts.shareDelayMs ?? SHARE_DELAY_MS);
  }

  private async shareSheet(current: OpenCampaign, pcId: string): Promise<void> {
    const held = current.held.get(pcId);
    const characterId = pairingOf(current.sheets, pcId)?.characterId ?? null;
    if (this.current !== current || current.link !== 'open' || !held) return;
    if (!this.opts.characterSheet) return;
    const whole = characterId
      ? await this.opts.characterSheet(characterId).catch(() => null)
      : null;
    if (this.current !== current || current.held.get(pcId) !== held) return;
    if ((pairingOf(current.sheets, pcId)?.characterId ?? null) !== characterId) return;
    const character = whole ? fitSheetShare(whole) : null;
    if (whole && !character) {
      this.opts.logger.warn(`joined: the sheet for pc ${pcId} is too large to share`);
      return;
    }
    // Nothing shared on this connection and nothing to share: nothing to take back either.
    if (!character && held.shared === null) return;
    const key = JSON.stringify({ pcId, character });
    if (key === held.shared) return;
    held.shared = key;
    current.client?.send({ type: 'sheetShare', creatureId: pcId, character });
    this.opts.logger.info(`joined: ${character ? 'shared' : 'took back'} the sheet for pc ${pcId}`);
  }

  /**
   * Pairs a character of the Library with a PC held in a joined campaign, or with the next PC
   * (`pcId` null), or takes the PC's pairing away with null (ADR 0068, ADR 0091). A character
   * paired here leaves the other joined campaigns: waiting there, it goes; with a PC there, it is
   * taken out of that campaign at its next connection (ADR 0093).
   */
  async linkCharacter(
    campaignId: string,
    pcId: string | null,
    characterId: string | null,
  ): Promise<JoinedSummary> {
    // In the same queue as the connection's saves to the file, so neither undoes the other.
    const next = await this.queued(async (store) => {
      const made = await store.changeSheets(campaignId, (sheets) =>
        pair(sheets, pcId, characterId),
      );
      if (made && characterId) {
        for (const other of await store.list()) {
          if (other.campaignId === campaignId) continue;
          if (!other.sheets.some((s) => s.characterId === characterId)) continue;
          await store.changeSheets(other.campaignId, (sheets) =>
            leaveCharacter(sheets, characterId),
          );
        }
      }
      return made;
    });
    if (!next) throw new Error('This campaign is not joined.');
    const current = this.current;
    if (current?.campaignId === campaignId) {
      const before = current.sheets;
      current.sheets = next.sheets;
      this.serveHeld(current, before);
    } else if (current && characterId) {
      // Paired elsewhere: it leaves the open campaign.
      const before = current.sheets;
      current.sheets = leaveCharacter(current.sheets, characterId);
      this.serveHeld(current, before);
    }
    return summarize(next);
  }

  /**
   * The player took a character out of the campaign (ADR 0093): waiting for its card, it simply
   * goes; with a PC, it is marked leaving, and the table hears it at once or at the next
   * connection (`leave`), then answers `removed`.
   */
  async leaveCharacter(campaignId: string, characterId: string): Promise<JoinedSummary> {
    const next = await this.queued((store) =>
      store.changeSheets(campaignId, (sheets) => leaveCharacter(sheets, characterId)),
    );
    if (!next) throw new Error('This campaign is not joined.');
    const current = this.current;
    if (current?.campaignId === campaignId) {
      const before = current.sheets;
      current.sheets = next.sheets;
      this.serveHeld(current, before);
    }
    return summarize(next);
  }

  /** Archives a joined campaign or brings it back, in this Library only (DESIGN.md §6.3). */
  async setArchived(campaignId: string, archived: boolean): Promise<JoinedSummary> {
    const next = await this.queued((store) =>
      store.update(campaignId, { archived: archived || undefined }),
    );
    if (!next) throw new Error('This campaign is not joined.');
    return summarize(next);
  }

  /**
   * Which joined campaign each paired character is in (ADR 0091). The pairing wins over the
   * character's own campaign, which the characters list then brings in line. A character paired
   * in two joined campaigns stays with the one opened most recently and leaves the other.
   */
  async pairedCampaigns(): Promise<Map<string, { campaignId: string; name: string }>> {
    return this.queued(async (store) => {
      const recent = (await store.list()).sort(
        (a, b) =>
          (b.openedAt ?? '').localeCompare(a.openedAt ?? '') ||
          b.joinedAt.localeCompare(a.joinedAt),
      );
      const found = new Map<string, { campaignId: string; name: string }>();
      for (const joined of recent) {
        // One leaving a campaign (ADR 0093) is in no campaign by it.
        const sheets = joined.sheets.filter((s) => !s.leaving);
        const twice = new Set(
          sheets.flatMap((s) => (found.has(s.characterId) ? [s.characterId] : [])),
        );
        if (twice.size > 0) {
          const keep = (list: readonly SheetPairing[]) =>
            list.filter((s) => s.leaving || !twice.has(s.characterId));
          const next = await store.changeSheets(joined.campaignId, keep);
          if (next) this.opts.onChanged?.(summarize(next));
          const current = this.current;
          if (current?.campaignId === joined.campaignId) {
            const before = current.sheets;
            current.sheets = keep(before);
            this.serveHeld(current, before);
          }
          this.opts.logger.info(
            `joined: ${twice.size} character(s) paired in a more recent campaign left ${joined.campaignId}`,
          );
        }
        for (const s of sheets) {
          if (!found.has(s.characterId)) {
            found.set(s.characterId, { campaignId: joined.campaignId, name: joined.campaignName });
          }
        }
      }
      return found;
    });
  }

  /**
   * The open campaign's pairings changed: each PC held whose character changed has its sheet
   * shared again (or taken back).
   */
  private serveHeld(current: OpenCampaign, before: readonly SheetPairing[]): void {
    for (const pcId of current.held.keys()) {
      if (pairingOf(before, pcId)?.characterId === pairingOf(current.sheets, pcId)?.characterId) {
        continue;
      }
      this.queueShare(current, pcId);
    }
  }

  /**
   * Keeps what a PC's paired sheet and its card last showed in step (ADR 0093), while the same
   * character is still paired with it.
   */
  async keepSynced(
    campaignId: string,
    pcId: string,
    characterId: string,
    synced: SyncBase,
  ): Promise<JoinedSummary | null> {
    const base = SyncBase.parse(synced);
    const next = await this.queued((store) =>
      store.changeSheets(campaignId, (sheets) => keepSynced(sheets, pcId, characterId, base)),
    );
    if (next && this.current?.campaignId === campaignId) this.current.sheets = next.sheets;
    return next ? summarize(next) : null;
  }

  /** Notes the character picture sent for a PC (ADR 0101), so it is not sent again. */
  async pictureSent(
    campaignId: string,
    pcId: string,
    characterId: string,
    path: string,
  ): Promise<JoinedSummary | null> {
    const next = await this.queued((store) =>
      store.changeSheets(campaignId, (sheets) => notePictureSent(sheets, pcId, characterId, path)),
    );
    if (next && this.current?.campaignId === campaignId) this.current.sheets = next.sheets;
    return next ? summarize(next) : null;
  }

  /**
   * A notice of what the GM changed (ADR 0093): added to the one still unread for the same PC,
   * when nothing in it waits for the GM's pick, or kept as a new one.
   */
  async addNotice(
    campaignId: string,
    notice: Omit<SyncNotice, 'id' | 'at'>,
  ): Promise<JoinedSummary | null> {
    const at = new Date().toISOString();
    const made = SyncNotice.parse({ ...notice, id: ulid(), at });
    const next = await this.queued((store) =>
      store.changeNotices(campaignId, (notices) => {
        const list = [...notices];
        const mine = list.filter((n) => n.pcId === made.pcId);
        // A round run again before the last one's save landed tells nothing twice.
        const waiting = new Set(
          mine.flatMap((n) => n.conflicts.filter((c) => !c.picked).map((c) => c.field)),
        );
        const conflicts = made.conflicts.filter((c) => !waiting.has(c.field));
        const open = list.findIndex(
          (n) => n.pcId === made.pcId && n.conflicts.every((c) => c.picked),
        );
        const told = new Set(open >= 0 ? list[open]!.changes : []);
        const changes = made.changes.filter((c) => !told.has(c));
        if (!changes.length && !conflicts.length) return notices;
        if (open >= 0 && !conflicts.length) {
          const had = list[open]!;
          list[open] = {
            ...had,
            at,
            name: made.name,
            changes: [...had.changes, ...changes].slice(-40),
          };
        } else {
          list.push({ ...made, changes, conflicts });
        }
        return list.slice(-100);
      }),
    );
    return next ? summarize(next) : null;
  }

  /** A notice changed in place, or taken away with Got it (`null`). */
  async setNotice(
    campaignId: string,
    noticeId: string,
    notice: SyncNotice | null,
  ): Promise<JoinedSummary | null> {
    const parsed = notice ? SyncNotice.parse(notice) : null;
    const next = await this.queued((store) =>
      store.changeNotices(campaignId, (notices) =>
        parsed
          ? notices.map((n) => (n.id === noticeId ? { ...parsed, id: noticeId } : n))
          : notices.filter((n) => n.id !== noticeId),
      ),
    );
    return next ? summarize(next) : null;
  }

  async leave(campaignId: string): Promise<void> {
    if (this.current?.campaignId === campaignId) this.close(campaignId);
    // Saves still waiting finish first, so none of them brings the folder back.
    await Promise.all([this.writes, this.viewWrites, this.sharedSync]);
    await this.store().leave(campaignId);
    this.joinedIds.delete(campaignId);
    // Its shared content went with the folder: the index lets go of it too.
    await this.opts.onShared?.(campaignId, 0);
    if (this.opts.cacheDir && JoinedCampaignId.safeParse(campaignId).success) {
      await rm(join(this.opts.cacheDir, campaignId), { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
    this.opts.logger.info(`joined: left campaign ${campaignId}`);
    if (this.searching) this.opts.onTables(this.tables());
  }

  // ---------- player packs (ADR 0064): files only, no network ----------

  /** A pack read but not opened: what the Join panel shows before the player says yes. */
  async inspectPack(path: string): Promise<PlayerPackInfo> {
    const { manifest } = await readPlayerPack(path);
    const store = this.store();
    const held = await store.sharedInfo(manifest.campaignId);
    return {
      path,
      campaignId: manifest.campaignId,
      campaignName: manifest.campaignName,
      records: manifest.records,
      createdAt: manifest.createdAt,
      sourcesNotIncluded: manifest.sourcesNotIncluded,
      joined: !!(await store.get(manifest.campaignId)),
      older: packIsOlder(held, manifest),
    };
  }

  /**
   * Opens a pack: joins its campaign if this Library has not, and keeps its shared content as
   * the campaign's read-only source, every record checked first. A pack older than what this
   * Library holds is refused, so a stale file never undoes what the table sent.
   */
  async openPack(path: string, displayName: string): Promise<OpenPackResult> {
    let pack: Awaited<ReturnType<typeof readPlayerPack>>;
    try {
      pack = await readPlayerPack(path);
    } catch (err) {
      return { ok: false, reason: 'unreadable', message: errorMessage(err) };
    }
    const { manifest } = pack;
    const store = this.store();
    if (packIsOlder(await store.sharedInfo(manifest.campaignId), manifest)) {
      return {
        ok: false,
        reason: 'older',
        message: 'You already have newer content from your GM for this campaign.',
      };
    }
    // In the queue with the connection's saves: a pack opened for the campaign that is open
    // reads and writes the same file they do.
    const joined = await this.queued(async (shells) => {
      const made =
        (await shells.get(manifest.campaignId)) ??
        (await shells.join({
          campaignId: manifest.campaignId,
          campaignName: manifest.campaignName.trim().slice(0, 200),
          displayName,
        }));
      // The campaign's rules and setting (ADR 0086), as the pack says them.
      return (await shells.update(made.campaignId, campaignRules(manifest))) ?? made;
    });
    this.joinedIds.add(joined.campaignId);
    const records = cleanShared(manifest.campaignId, pack.records);
    await store.writeShared(
      manifest.campaignId,
      { hash: manifest.hash, records },
      manifest.createdAt,
    );
    await this.opts.onShared?.(manifest.campaignId, records.length);
    this.opts.logger.info(
      `joined: opened a player pack for campaign ${manifest.campaignId}, ${records.length} records`,
    );
    return { ok: true, campaign: summarize(joined), records: records.length };
  }

  // ---------- the player's own notes and pinned rolls: files only, no network ----------

  notes(campaignId: string): Promise<Note[]> {
    return this.store().notes(campaignId);
  }

  saveNote(campaignId: string, note: Note): Promise<Note> {
    return this.store().saveNote(campaignId, note);
  }

  removeNote(campaignId: string, id: string): Promise<void> {
    return this.store().removeNote(campaignId, id);
  }

  pinnedRolls(campaignId: string): Promise<PinnedRoll[]> {
    return this.store().pinnedRolls(campaignId);
  }

  savePinnedRoll(campaignId: string, pin: PinnedRoll): Promise<PinnedRoll> {
    return this.store().savePinnedRoll(campaignId, pin);
  }

  removePinnedRoll(campaignId: string, id: string): Promise<void> {
    return this.store().removePinnedRoll(campaignId, id);
  }

  // ---------- an open campaign ----------

  /**
   * Opens a joined campaign: looks for its table and stays connected to it, trying the addresses
   * the search finds and the ones that worked before, until `close`. One campaign at a time.
   */
  async open(campaignId: string): Promise<JoinedSummary | null> {
    const joined = await this.store().get(campaignId);
    if (!joined) return null;
    if (this.current?.campaignId === campaignId) return summarize(joined);
    if (this.current) this.close(this.current.campaignId);
    // The lists put recently opened campaigns first. Queued with the file's other changes.
    this.save('when it was opened', (store) => store.opened(campaignId));
    this.current = {
      campaignId,
      client: null,
      endpoint: null,
      link: 'connecting',
      failures: 0,
      saved: joined.addresses.flatMap((a) => parseTableAddress(a) ?? []),
      token: joined.deviceToken,
      sheets: joined.sheets,
      held: new Map(),
      talk: null,
    };
    // What the campaign's GM shared last time is here before the table is found.
    this.sharedSync = this.sharedSync
      .then(async () =>
        this.opts.onShared?.(campaignId, await this.store().sharedCount(campaignId)),
      )
      .catch(() => undefined);
    if (!this.opts.enabled) return summarize(joined);
    void this.trimPictures(campaignId);
    this.syncDiscovery();
    this.connectNext();
    this.opts.logger.info(`joined: opened campaign ${campaignId}`);
    return summarize(joined);
  }

  /**
   * Change address (PLAYER-MODE.md, "What the player sees when it fails"): the player typed
   * where their GM's table is, because their network blocks the search. The address is asked
   * which campaign it is, and nothing more is sent to it unless it is this one; then it is kept
   * in `joined.json` and the open campaign connects there.
   */
  async changeAddress(campaignId: string, address: string): Promise<ChangeAddressResult> {
    const endpoint = parseTableAddress(address);
    if (!endpoint) return { ok: false, reason: 'address' };
    if (!this.opts.enabled || !(await this.store().get(campaignId))) {
      return { ok: false, reason: 'noAnswer' };
    }
    const answer = await peekTable(endpoint, this.opts.open);
    if (!answer) return { ok: false, reason: 'noAnswer' };
    if (answer.campaignId !== campaignId) return { ok: false, reason: 'otherCampaign' };
    const text = formatTableAddress(endpoint);
    this.save('the address', (store) => store.addAddress(campaignId, text));
    const current = this.current;
    if (current?.campaignId === campaignId) {
      current.saved = [endpoint, ...current.saved.filter((e) => formatTableAddress(e) !== text)];
      if (current.link !== 'open') this.connectTo(current, endpoint);
    }
    this.opts.logger.info(`joined: address changed for campaign ${campaignId}`);
    return { ok: true };
  }

  /** Closes the open campaign's connection. */
  close(campaignId: string): void {
    const current = this.current;
    if (!current || current.campaignId !== campaignId) return;
    this.current = null;
    this.dropHeld(current);
    current.client?.stop();
    this.flushView();
    this.flushTalk();
    this.syncDiscovery();
    this.opts.logger.info(`joined: closed campaign ${campaignId}`);
  }

  /** A request from the player console to the open campaign's table; whether it went. */
  send(campaignId: string, message: ClientMessage): boolean {
    if (this.current?.campaignId !== campaignId) return false;
    return this.current.client?.send(message) ?? false;
  }

  /** Where the open campaign's table may be: what the search found first, then what worked. */
  private candidates(current: OpenCampaign): TableEndpoint[] {
    const found = this.discovery
      .list()
      .filter((t) => t.campaignId === current.campaignId)
      .flatMap((t) => t.addresses.map((host) => ({ host, port: t.port })));
    const all = [...found, ...current.saved];
    const seen = new Set<string>();
    return all.filter((e) => {
      const key = formatTableAddress(e);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  /** Connects to the next place the table may be; with nowhere to try, the search goes on. */
  private connectNext(): void {
    const current = this.current;
    if (!current) return;
    const options = this.candidates(current);
    const at = current.endpoint
      ? options.findIndex((e) => formatTableAddress(e) === formatTableAddress(current.endpoint!))
      : -1;
    const next = options[(at + 1) % Math.max(1, options.length)];
    if (!next) {
      this.setLink(current, 'reconnecting');
      return;
    }
    this.connectTo(current, next);
  }

  private connectTo(current: OpenCampaign, endpoint: TableEndpoint): void {
    current.client?.stop();
    current.endpoint = endpoint;
    current.failures = 0;
    const address = formatTableAddress(endpoint);
    const client = new LanClient({
      endpoint,
      ...(this.opts.appVersion ? { appVersion: this.opts.appVersion } : {}),
      campaignId: current.campaignId,
      ...(current.token ? { token: current.token } : {}),
      ...(this.opts.open ? { open: this.opts.open } : {}),
      warn: (message) => this.opts.logger.warn(`joined: ${message}`),
      onLink: (link) => {
        if (this.current !== current || current.client !== client) return;
        this.setLink(current, link);
        if (link === 'open') {
          current.failures = 0;
          this.save('the address', (store) => store.connected(current.campaignId, address));
        } else if (link === 'reconnecting') {
          current.failures += 1;
          // This address is not answering: the table may have moved.
          if (current.failures >= TRIES_PER_ADDRESS && this.candidates(current).length > 1) {
            this.connectNext();
          }
        }
      },
      onMessage: (message) => {
        if (this.current !== current || current.client !== client) return;
        // The token is the claim and stays in main; the console is told only that there is one.
        if (message.type === 'token') return;
        // What the campaign shares is main's to fetch and file; the console only reads it.
        if (message.type === 'shared') return this.syncShared(current, message.hash);
        if (message.type === 'removed') {
          const characterId = this.removed(current, message);
          // The console clears the character's campaign by it, when the GM took it out.
          return this.opts.onMessage?.({
            campaignId: current.campaignId,
            message: characterId ? { ...message, character: characterId } : message,
          });
        }
        if (isTalkUpdate(message)) this.rememberTalk(current, message);
        if (message.type === 'state') {
          this.rememberView(current.campaignId, message);
          const pcs = message.mine.filter((c) => c.kind === 'pc');
          this.holdPcs(
            current,
            pcs.map((c) => ({ id: c.id, ...(c.character ? { character: c.character } : {}) })),
            // A table that keeps sheets in step names each card's character (ADR 0093).
            pcs.some((c) => c.card),
          );
        }
        this.opts.onMessage?.({ campaignId: current.campaignId, message });
      },
      onToken: (token) => {
        current.token = token;
        this.save('the claim', (store) => store.update(current.campaignId, { deviceToken: token }));
      },
      onCampaign: (campaignName, appVersion, rules) => {
        current.tableVersion = appVersion;
        this.save('the campaign’s name', (store) =>
          store.update(current.campaignId, {
            campaignName: campaignName.trim().slice(0, 200),
            ...campaignRules(rules),
          }),
        );
      },
    });
    current.client = client;
    this.setLink(current, 'connecting');
    client.start();
  }

  /**
   * A PC out of the campaign (ADR 0093): its pairing goes. When the GM took it out, rather than
   * the player, the player is told, kept until Got it. Returns the character it was paired with.
   */
  private removed(
    current: OpenCampaign,
    message: { creatureId: string; name: string; character?: string | undefined },
  ): string | undefined {
    const { sheets, gone, asked } = dropRemoved(
      current.sheets,
      message.creatureId,
      message.character,
    );
    if (!gone) return undefined;
    const before = current.sheets;
    current.sheets = sheets;
    this.serveHeld(current, before);
    const notice = asked
      ? null
      : SyncNotice.parse({
          id: ulid(),
          at: new Date().toISOString(),
          pcId: message.creatureId,
          name: message.name || 'Your character',
          event: 'removed',
        });
    this.save('a character out of the campaign', async (store) => {
      let next = await store.changeSheets(
        current.campaignId,
        (list) => dropRemoved(list, message.creatureId, message.character).sheets,
      );
      if (notice) {
        next = await store.changeNotices(current.campaignId, (list) =>
          [...list, notice].slice(-100),
        );
      }
      if (next) this.opts.onChanged?.(summarize(next));
    });
    this.opts.logger.info(
      `joined: pc ${message.creatureId} is out of the campaign${asked ? '' : ', by the GM'}`,
    );
    return gone.characterId;
  }

  /**
   * The PCs the table says this Library holds (ADR 0091, ADR 0093): each newly held finds its
   * character (`pairHeld`), and each is shared its sheet. Only a PC newly held takes a waiting
   * character by order from an older table: a player who holds one without a sheet and brings a
   * second character keeps the character they brought for the new card.
   */
  private holdPcs(
    current: OpenCampaign,
    pcs: { id: string; character?: string }[],
    byCharacter: boolean,
  ): void {
    const pcIds = pcs.map((pc) => pc.id);
    for (const [pcId, held] of current.held) {
      if (pcIds.includes(pcId)) continue;
      if (held.timer) clearTimeout(held.timer);
      current.held.delete(pcId);
    }
    const fresh = pcIds.filter((id) => !current.held.has(id));
    const filled = pairHeld(current.sheets, pcs, fresh, byCharacter);
    if (filled !== current.sheets) {
      const before = current.sheets;
      current.sheets = filled;
      this.serveHeld(current, before);
      this.save('the sheet’s PC', async (store) => {
        const next = await store.changeSheets(current.campaignId, (sheets) =>
          pairHeld(sheets, pcs, fresh, byCharacter),
        );
        if (next) this.opts.onChanged?.(summarize(next));
      });
    }
    for (const pcId of pcIds) {
      if (current.held.has(pcId)) continue;
      current.held.set(pcId, { shared: null, timer: null });
      this.queueShare(current, pcId);
    }
  }

  /** Forgets what was sent for the PCs held, so the next connection sends it again. */
  private dropHeld(current: OpenCampaign): void {
    for (const held of current.held.values()) if (held.timer) clearTimeout(held.timer);
    current.held.clear();
  }

  private setLink(current: OpenCampaign, link: PlayerLink): void {
    current.link = link;
    // What was shared for the PCs held is shared again at the next connection.
    if (link !== 'open') this.dropHeld(current);
    this.opts.onLink?.({
      campaignId: current.campaignId,
      link,
      ...(current.tableVersion ? { tableVersion: current.tableVersion } : {}),
    });
  }

  /**
   * The search heard something: an open campaign that is not connected goes where its table was
   * just found. Only a table found for this campaign moves it; hearing about other tables, or
   * about none, leaves the attempt in hand alone.
   */
  private tableSeen(): void {
    const current = this.current;
    if (!current || current.link === 'open') return;
    const table = this.discovery.list().find((t) => t.campaignId === current.campaignId);
    const host = table?.addresses[0];
    if (!table || !host) return;
    const found = { host, port: table.port };
    const sameAsNow =
      current.endpoint && formatTableAddress(current.endpoint) === formatTableAddress(found);
    if (!current.client || !sameAsNow) this.connectTo(current, found);
  }

  // ---------- the last view, for the offline view ----------

  /** The newest view not yet written to the cache. */
  private pendingView: (LastTableView & { campaignId: string }) | null = null;
  private viewTimer: ReturnType<typeof setTimeout> | null = null;
  private viewWrites: Promise<unknown> = Promise.resolve();

  private viewFile(campaignId: string): string | null {
    if (!this.opts.cacheDir || !JoinedCampaignId.safeParse(campaignId).success) return null;
    return join(this.opts.cacheDir, campaignId, VIEW_FILE);
  }

  /**
   * Keeps what the table last showed this player (PLAYER-MODE.md, "Not live"), beside its
   * pictures in the cache: derived data, outside the Library. It is the player's own view, as
   * the table filtered it for them, and nothing more.
   */
  private rememberView(campaignId: string, message: ServerMessage & { type: 'state' }): void {
    if (!this.viewFile(campaignId)) return;
    const { type: _type, ...view } = message;
    this.pendingView = { campaignId, view, at: new Date().toISOString() };
    if (!this.viewTimer) {
      this.viewTimer = setTimeout(() => this.flushView(), VIEW_SAVE_MS);
      this.viewTimer.unref?.();
    }
  }

  // ---------- messages (ADR 0103) ----------

  private talkTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingTalk: { campaignId: string; talk: TalkState } | null = null;

  /** The table's conversations, applied to what this connection has, written soon after. */
  private rememberTalk(current: OpenCampaign, update: Parameters<typeof applyTalk>[1]): void {
    // A connection starts with the whole list; anything before it waits for it.
    if (!current.talk && update.type !== 'conversations') return;
    current.talk = applyTalk(current.talk ?? { party: [], list: [] }, update);
    this.pendingTalk = { campaignId: current.campaignId, talk: current.talk };
    if (!this.talkTimer) {
      this.talkTimer = setTimeout(() => this.flushTalk(), TALK_SAVE_MS);
      this.talkTimer.unref?.();
    }
  }

  private flushTalk(): void {
    if (this.talkTimer) clearTimeout(this.talkTimer);
    this.talkTimer = null;
    const pending = this.pendingTalk;
    this.pendingTalk = null;
    if (!pending) return;
    this.save('the messages', async (store) => {
      await store.saveMessages(pending.campaignId, pending.talk);
      await this.forgetMessagePictures(pending.campaignId, pending.talk);
    });
  }

  /** What this Library did to its sheets for items given in messages (ADR 0103). */
  handoffs(campaignId: string): Promise<string[]> {
    return this.queued((store) => store.handoffs(campaignId));
  }

  /** Notes handoffs done, one write after another. */
  noteHandoffs(campaignId: string, keys: readonly string[]): Promise<void> {
    return this.queued((store) => store.noteHandoffs(campaignId, keys));
  }

  /** The player's conversations in a joined campaign: this connection's, or the last kept. */
  async messages(campaignId: string): Promise<TalkState | null> {
    const current = this.current;
    if (current?.campaignId === campaignId && current.talk) return current.talk;
    const kept = await this.store().messages(campaignId);
    return kept ? { party: kept.party, list: kept.list } : null;
  }

  private flushView(): void {
    if (this.viewTimer) clearTimeout(this.viewTimer);
    this.viewTimer = null;
    const pending = this.pendingView;
    this.pendingView = null;
    const file = pending && this.viewFile(pending.campaignId);
    if (!pending || !file) return;
    const { campaignId: _campaignId, ...last } = pending;
    this.viewWrites = this.viewWrites
      .then(async () => {
        await mkdir(join(file, '..'), { recursive: true });
        await writeFile(`${file}.tmp`, JSON.stringify(last), 'utf8');
        await rename(`${file}.tmp`, file);
      })
      .catch((err: unknown) => {
        this.opts.logger.warn(`joined: could not keep the last view: ${errorMessage(err)}`);
      });
  }

  /** What a joined campaign's table last showed this player, and when; null when never seen. */
  async lastView(campaignId: string): Promise<LastTableView | null> {
    if (this.pendingView?.campaignId === campaignId) {
      return { view: this.pendingView.view, at: this.pendingView.at };
    }
    const file = this.viewFile(campaignId);
    if (!file) return null;
    await this.viewWrites;
    try {
      const last = JSON.parse(await readFile(file, 'utf8')) as Partial<LastTableView> | null;
      const view = last?.view;
      // The file is this app's own, but a cache can be damaged: anything not a view is nothing.
      if (!view || !Array.isArray(view.mine) || !Array.isArray(view.picker)) return null;
      if (typeof last.at !== 'string' || Number.isNaN(Date.parse(last.at))) return null;
      return { view, at: last.at };
    } catch {
      return null;
    }
  }

  // ---------- pictures ----------

  private pictureFile(campaignId: string, path: string): string | null {
    if (!this.opts.cacheDir || !JoinedCampaignId.safeParse(campaignId).success) return null;
    const name = createHash('sha256').update(path, 'utf8').digest('hex');
    // A message's picture is kept by its conversation (audit msg-player#13): it goes when the
    // conversation does, and not before.
    const conversationId = messagePictureConversation(path);
    if (conversationId) {
      return join(this.opts.cacheDir, campaignId, MESSAGE_PICTURES, conversationId, name);
    }
    return join(this.opts.cacheDir, campaignId, name);
  }

  /** Message pictures of conversations this player no longer has go (ADR 0103). */
  private async forgetMessagePictures(campaignId: string, kept: TalkState): Promise<void> {
    if (!this.opts.cacheDir || !JoinedCampaignId.safeParse(campaignId).success) return;
    const dir = join(this.opts.cacheDir, campaignId, MESSAGE_PICTURES);
    const ids = new Set(kept.list.map((c) => c.id));
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      if (ids.has(name)) continue;
      await rm(join(dir, name), { recursive: true, force: true }).catch((err: unknown) => {
        this.opts.logger.warn(
          `joined: could not remove old message pictures: ${errorMessage(err)}`,
        );
      });
    }
  }

  /**
   * A picture from a joined campaign's table, by the path its view names (PLAYER-MODE.md,
   * "Pictures"): from the cache, else fetched from the table while the campaign is open and
   * connected, and kept. A changed picture has a new path, so a cached one is never stale. The
   * renderer never reaches the network for these itself.
   */
  async picture(
    campaignId: string,
    path: string,
  ): Promise<{ body: Uint8Array; type: string } | null> {
    // Anything but a table's picture path is refused before it reaches the network.
    if (!isTablePicturePath(path)) return null;
    const file = this.pictureFile(campaignId, path);
    if (file) {
      try {
        const [body, type] = await Promise.all([readFile(file), readFile(`${file}.type`, 'utf8')]);
        if (type.startsWith('image/')) return { body, type };
      } catch {
        // Not cached yet.
      }
    }
    const current = this.current;
    if (!this.opts.enabled || current?.campaignId !== campaignId) return null;
    if (current.link !== 'open' || !current.endpoint) return null;
    const url = tableUrl(current.endpoint.host, current.endpoint.port) + path;
    let got: { body: Uint8Array; type: string } | null;
    try {
      got = await (this.opts.fetchPicture ?? fetchPicture)(url);
    } catch (err) {
      this.opts.logger.warn(`joined: a picture did not load: ${errorMessage(err)}`);
      return null;
    }
    if (got && file) {
      try {
        await mkdir(join(file, '..'), { recursive: true });
        await writeFile(file, got.body);
        await writeFile(`${file}.type`, got.type, 'utf8');
      } catch (err) {
        this.opts.logger.warn(`joined: could not cache a picture: ${errorMessage(err)}`);
      }
    }
    return got;
  }

  /** Old pictures go: a map's image changes its path with the fog, so they pile up. */
  private async trimPictures(campaignId: string): Promise<void> {
    if (!this.opts.cacheDir || !JoinedCampaignId.safeParse(campaignId).success) return;
    const dir = join(this.opts.cacheDir, campaignId);
    const now = Date.now();
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      // Message pictures stay while their conversation does.
      if (name === VIEW_FILE || name === MESSAGE_PICTURES) continue;
      const info = await stat(join(dir, name)).catch(() => null);
      if (info && now - info.mtimeMs > PICTURE_KEEP_MS) {
        await rm(join(dir, name), { force: true }).catch(() => undefined);
      }
    }
  }

  /**
   * Closes the joined campaign that is open and stops looking for tables: nothing stays connected.
   * Called when the app quits, and by leaveLibrary when the open Library is closed or written over.
   */
  stop(): void {
    if (this.current) this.close(this.current.campaignId);
    this.searching = false;
    this.syncDiscovery();
    this.joinedIds.clear();
  }
}
