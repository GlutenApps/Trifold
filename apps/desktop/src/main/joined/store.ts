import { readdir, readFile } from 'node:fs/promises';
import { ulid } from 'ulid';
import type { ZodType } from 'zod';
import {
  CAMPAIGN_SCHEMA_VERSION,
  CompendiumRecord,
  JOINED_SCHEMA_VERSION,
  JoinedCampaign,
  JoinedCampaignId,
  JOINED_HANDOFFS_MAX,
  JOINED_HANDOFFS_SCHEMA_VERSION,
  JOINED_MESSAGES_SCHEMA_VERSION,
  JoinedHandoffs,
  JoinedMessages,
  HandoffKey,
  TALK_UPDATE_CONVERSATIONS_MAX,
  TALK_UPDATE_MESSAGES_MAX,
  Note,
  nowIso,
  PinnedRoll,
  Source,
  SOURCE_SCHEMA_VERSION,
  TableAddress,
  type FileKind,
  type SheetPairing,
} from '@trifold/schema';
import {
  compareRecent,
  handoffKeysOf,
  quickNoteTitle,
  isSharedSource,
  sharedSourceId,
  SHARED_SOURCE_PREFIX,
} from '@trifold/rules';
import type { LibraryStore } from '../library/LibraryStore';
import { countsOf } from '../sources/deleteBooks';

/** The player's own files in a joined campaign, one JSON file each. */
type OwnFolder = 'notes' | 'pinnedRolls';

/** How many working addresses a joined campaign remembers. */
const ADDRESSES_KEPT = 4;

/**
 * The Library's joined campaigns (docs/PLAYER-MODE.md): one folder each under `joined/`, named
 * by the GM's campaign id, with `joined.json` inside. Every write and every delete goes through
 * `LibraryStore`. Nothing here touches the network.
 */
export class JoinedStore {
  constructor(
    private readonly store: LibraryStore,
    private readonly warn: (message: string) => void = () => undefined,
  ) {}

  private file(campaignId: string): string {
    // The id names a folder, and it came from the network: refuse anything but a plain name.
    return `joined/${JoinedCampaignId.parse(campaignId)}/joined.json`;
  }

  /**
   * Every joined campaign, most recently opened first (`compareRecent`; one never opened by when
   * it was last live, else joined), then by name. Unreadable ones are skipped.
   */
  async list(): Promise<JoinedCampaign[]> {
    let names: string[];
    try {
      names = await readdir(this.store.resolvePath('joined'));
    } catch {
      return [];
    }
    const out: JoinedCampaign[] = [];
    for (const name of names) {
      const joined = JoinedCampaignId.safeParse(name).success ? await this.get(name) : null;
      // A folder renamed by hand is not the campaign its file says it is.
      if (joined && joined.campaignId === name) out.push(joined);
    }
    const recent = (j: JoinedCampaign) => ({
      name: j.campaignName,
      openedAt: j.openedAt,
      fallbackAt: j.lastLiveAt ?? j.joinedAt,
    });
    return out.sort((a, b) => compareRecent(recent(a), recent(b)));
  }

  async get(campaignId: string): Promise<JoinedCampaign | null> {
    try {
      return await this.store.readJson(this.file(campaignId), JoinedCampaign, 'joined');
    } catch {
      return null;
    }
  }

  /**
   * Joins a campaign, or joins it again: an existing shell keeps its token, its character and
   * its notes, and takes the new name, display name and address.
   */
  async join(input: {
    campaignId: string;
    campaignName: string;
    displayName: string;
    address?: string;
    now?: Date;
  }): Promise<JoinedCampaign> {
    // A shell that cannot be read is kept beside the new one: it holds this device's token and
    // its character link.
    const existing = await this.store.readJsonOrSetAside(
      this.file(input.campaignId),
      JoinedCampaign,
      'joined',
      this.warn,
    );
    const next = JoinedCampaign.parse({
      ...(existing ?? {
        schemaVersion: JOINED_SCHEMA_VERSION,
        campaignId: input.campaignId,
        joinedAt: (input.now ?? new Date()).toISOString(),
      }),
      campaignName: input.campaignName,
      displayName: input.displayName.trim().slice(0, 40),
      addresses: withAddress(existing?.addresses ?? [], input.address),
    });
    await this.store.writeJson(this.file(next.campaignId), next);
    return next;
  }

  /** Changes a joined campaign's own fields. Resolves to null when it is not joined. */
  async update(
    campaignId: string,
    patch: Partial<
      Pick<
        JoinedCampaign,
        | 'campaignName'
        | 'displayName'
        | 'deviceToken'
        | 'preferredEdition'
        | 'allowLegacy'
        | 'characterContent'
        | 'archived'
      >
    >,
  ): Promise<JoinedCampaign | null> {
    return this.change(campaignId, () => patch);
  }

  /** Reads a joined campaign's shell, applies `change` to it and writes it. Null when not joined. */
  private async change(
    campaignId: string,
    change: (existing: JoinedCampaign) => Partial<JoinedCampaign>,
  ): Promise<JoinedCampaign | null> {
    const existing = await this.get(campaignId);
    if (!existing) return null;
    const next = JoinedCampaign.parse({ ...existing, ...change(existing) });
    await this.store.writeJson(this.file(campaignId), next);
    return next;
  }

  /**
   * Changes a joined campaign's notices (ADR 0093) from what the file holds now. Null when not
   * joined.
   */
  async changeNotices(
    campaignId: string,
    change: (notices: JoinedCampaign['notices']) => JoinedCampaign['notices'],
  ): Promise<JoinedCampaign | null> {
    return this.change(campaignId, (existing) => ({ notices: change(existing.notices) }));
  }

  /**
   * Changes a joined campaign's pairings (ADR 0091) from what the file holds now, so a change
   * made elsewhere in the meantime is kept. Null when not joined.
   */
  async changeSheets(
    campaignId: string,
    change: (sheets: readonly SheetPairing[]) => readonly SheetPairing[],
  ): Promise<JoinedCampaign | null> {
    return this.change(campaignId, (existing) => ({ sheets: [...change(existing.sheets)] }));
  }

  /** Records that the player opened the campaign now. Null when not joined. */
  async opened(campaignId: string, now: Date = new Date()): Promise<JoinedCampaign | null> {
    return this.change(campaignId, () => ({ openedAt: now.toISOString() }));
  }

  /** Keeps an address the player typed, first among those to try. Null when not joined. */
  async addAddress(campaignId: string, address: string): Promise<JoinedCampaign | null> {
    return this.change(campaignId, (existing) => ({
      addresses: withAddress(existing.addresses, address),
    }));
  }

  /** Records a connection that worked: its address goes first, and the campaign was live now. */
  async connected(
    campaignId: string,
    address: string,
    now: Date = new Date(),
  ): Promise<JoinedCampaign | null> {
    return this.change(campaignId, (existing) => ({
      addresses: withAddress(existing.addresses, address),
      lastLiveAt: now.toISOString(),
    }));
  }

  // ---------- the player's own notes and pinned rolls ----------

  /**
   * A file of the player's in a joined campaign. Both ids name a path and reach here from the
   * renderer, so each is held to a plain name first.
   */
  private own(campaignId: string, folder: OwnFolder, id?: string): string {
    const dir = `joined/${JoinedCampaignId.parse(campaignId)}/${folder}`;
    return id === undefined ? dir : `${dir}/${JoinedCampaignId.parse(id)}.json`;
  }

  private async readOwn<T>(
    campaignId: string,
    folder: OwnFolder,
    schema: ZodType<T>,
    kind: FileKind,
  ): Promise<T[]> {
    const dir = this.own(campaignId, folder);
    let files: string[];
    try {
      files = await readdir(this.store.resolvePath(dir));
    } catch {
      return [];
    }
    const out: T[] = [];
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      try {
        out.push(await this.store.readJson(`${dir}/${file}`, schema, kind));
      } catch {
        // One unreadable file does not hide the rest.
      }
    }
    return out;
  }

  /** Nothing is written into a campaign this Library has left, which would bring it back. */
  private async mustBeJoined(campaignId: string): Promise<void> {
    if (!(await this.get(campaignId))) throw new Error('This Library has not joined that campaign');
  }

  /** The player's notes in a joined campaign, newest first. They are flat: no folders. */
  async notes(campaignId: string): Promise<Note[]> {
    const notes = await this.readOwn(campaignId, 'notes', Note, 'note');
    return notes.sort((a, b) =>
      (b.capture?.at ?? b.createdAt).localeCompare(a.capture?.at ?? a.createdAt),
    );
  }

  /** Saves a note of the player's; one with no id is new, stamped as captured now. */
  async saveNote(campaignId: string, input: Note): Promise<Note> {
    await this.mustBeJoined(campaignId);
    const at = nowIso();
    const title = quickNoteTitle(input.title);
    if (!title) throw new Error('A note needs a title');
    const note = Note.parse({
      ...input,
      schemaVersion: CAMPAIGN_SCHEMA_VERSION,
      id: input.id || ulid(),
      kind: 'note',
      title,
      parentId: null,
      role: undefined,
      capture: input.capture ?? { at: input.createdAt || at },
      createdAt: input.createdAt || at,
      updatedAt: at,
    });
    await this.store.writeJson(this.own(campaignId, 'notes', note.id), note);
    return note;
  }

  async removeNote(campaignId: string, id: string): Promise<void> {
    await this.store.removeFile(this.own(campaignId, 'notes', id));
  }

  /** The rolls the player pinned in a joined campaign, in the order they were pinned. */
  async pinnedRolls(campaignId: string): Promise<PinnedRoll[]> {
    const pins = await this.readOwn(campaignId, 'pinnedRolls', PinnedRoll, 'pinnedRoll');
    return pins.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /** Pins a roll (no id) or renames one, as a running campaign does. */
  async savePinnedRoll(campaignId: string, input: PinnedRoll): Promise<PinnedRoll> {
    await this.mustBeJoined(campaignId);
    const at = nowIso();
    const pin = PinnedRoll.parse({
      ...input,
      schemaVersion: CAMPAIGN_SCHEMA_VERSION,
      id: input.id || ulid(),
      name: input.name.trim() || input.label || 'Roll',
      createdAt: input.createdAt || at,
      updatedAt: at,
    });
    await this.store.writeJson(this.own(campaignId, 'pinnedRolls', pin.id), pin);
    return pin;
  }

  async removePinnedRoll(campaignId: string, id: string): Promise<void> {
    await this.store.removeFile(this.own(campaignId, 'pinnedRolls', id));
  }

  // ---------- messages (ADR 0103) ----------

  private messagesFile(campaignId: string): string {
    return `joined/${JoinedCampaignId.parse(campaignId)}/messages.json`;
  }

  /** What the table last sent of the player's conversations; null when it never has. */
  async messages(campaignId: string): Promise<JoinedMessages | null> {
    try {
      return await this.store.readJson(
        this.messagesFile(campaignId),
        JoinedMessages,
        'joinedMessages',
      );
    } catch {
      return null;
    }
  }

  /** Keeps the player's conversations as the table last sent them. */
  async saveMessages(
    campaignId: string,
    talk: Omit<JoinedMessages, 'schemaVersion'>,
  ): Promise<void> {
    await this.mustBeJoined(campaignId);
    // Kept to what a table sends at once: the latest messages of each conversation, more of them
    // a page of history away. Scrolling back or a long session must not grow the file for good.
    const list = talk.list
      .slice(0, TALK_UPDATE_CONVERSATIONS_MAX)
      .map((c) =>
        c.messages.length > TALK_UPDATE_MESSAGES_MAX
          ? { ...c, messages: c.messages.slice(-TALK_UPDATE_MESSAGES_MAX), more: true }
          : c,
      );
    // Checked as it will be read back: a file that would not read is not written over a good one.
    const file = JoinedMessages.parse({
      schemaVersion: JOINED_MESSAGES_SCHEMA_VERSION,
      ...talk,
      list,
    });
    await this.store.writeJson(this.messagesFile(campaignId), file);
  }

  private handoffsFile(campaignId: string): string {
    return `joined/${JoinedCampaignId.parse(campaignId)}/handoffs.json`;
  }

  /**
   * What this Library has done to its characters' sheets for items given in messages (ADR 0103).
   * None before the first. Read as none, every item given or taken would be done again, so a
   * file that cannot be opened (another program holding it, say) fails the read, to be tried
   * again; a damaged one is set aside and made again from the kept conversations, every item
   * they show taken counted as done; one from a newer Trifold is refused.
   */
  handoffs(campaignId: string): Promise<string[]> {
    return this.inHandoffQueue(campaignId, () => this.readHandoffs(campaignId));
  }

  /** Notes handoffs done; the oldest are let go past `JOINED_HANDOFFS_MAX`. */
  noteHandoffs(campaignId: string, keys: readonly string[]): Promise<void> {
    // One at a time: two notes close together would each add to the same list, and one be lost.
    return this.inHandoffQueue(campaignId, async () => {
      await this.mustBeJoined(campaignId);
      // Checked before they are kept: one the schema refuses would make the file unreadable.
      const fresh = keys.map((k) => HandoffKey.parse(k));
      const done = [...new Set([...(await this.readHandoffs(campaignId)), ...fresh])];
      await this.writeHandoffs(campaignId, done);
    });
  }

  private handoffQueues = new Map<string, Promise<unknown>>();

  private inHandoffQueue<T>(campaignId: string, job: () => Promise<T>): Promise<T> {
    const run = (this.handoffQueues.get(campaignId) ?? Promise.resolve()).then(job, job);
    this.handoffQueues.set(
      campaignId,
      run.catch(() => undefined),
    );
    return run;
  }

  private async readHandoffs(campaignId: string): Promise<string[]> {
    const path = this.handoffsFile(campaignId);
    try {
      return (await this.store.readJson(path, JoinedHandoffs, 'joinedHandoffs')).done;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') return [];
      if (code) throw err;
    }
    const again = await this.store.readJsonOrSetAside(
      path,
      JoinedHandoffs,
      'joinedHandoffs',
      this.warn,
    );
    if (again) return again.done;
    const done = handoffKeysOf((await this.messages(campaignId))?.list ?? []);
    await this.writeHandoffs(campaignId, done);
    this.warn(`${path} was made again: ${done.length} items in messages counted as done`);
    return done.slice(-JOINED_HANDOFFS_MAX);
  }

  private async writeHandoffs(campaignId: string, done: readonly string[]): Promise<void> {
    const file: JoinedHandoffs = {
      schemaVersion: JOINED_HANDOFFS_SCHEMA_VERSION,
      done: done.slice(-JOINED_HANDOFFS_MAX),
    };
    await this.store.writeJson(this.handoffsFile(campaignId), file);
  }

  // ---------- shared content (ADR 0060) ----------

  private sharedDir(campaignId: string): string {
    return `joined/${JoinedCampaignId.parse(campaignId)}/shared`;
  }

  /** The hash of the shared content this Library holds for a campaign; '' when it holds none. */
  async sharedHash(campaignId: string): Promise<string> {
    return (await this.sharedSource(campaignId))?.fileHash ?? '';
  }

  /** The shared content this Library holds for a campaign: its hash and when it was made. */
  async sharedInfo(campaignId: string): Promise<{ hash: string; at: string } | null> {
    const source = await this.sharedSource(campaignId);
    return source ? { hash: source.fileHash ?? '', at: source.importedAt } : null;
  }

  /** How many shared records this Library holds for a campaign. */
  async sharedCount(campaignId: string): Promise<number> {
    const counts = (await this.sharedSource(campaignId))?.recordCounts ?? {};
    return Object.values(counts).reduce((n: number, c) => n + (c ?? 0), 0);
  }

  private async sharedSource(campaignId: string): Promise<Source | null> {
    try {
      return await this.store.readJson(
        `${this.sharedDir(campaignId)}/source.json`,
        Source,
        'source',
      );
    } catch {
      return null;
    }
  }

  /**
   * Replaces what a GM shared with this campaign's players: one read-only source in the joined
   * campaign's folder, `shared/source.json` and `shared/records.jsonl`, the same two files an
   * imported source has. It shows only while that campaign is open.
   */
  async writeShared(
    campaignId: string,
    content: { hash: string; records: readonly CompendiumRecord[] },
    /** When the content was made: a pack's date; now when it came from the table. */
    at: string = nowIso(),
  ): Promise<Source> {
    const joined = await this.get(campaignId);
    if (!joined) throw new Error('This Library has not joined that campaign');
    const dir = this.sharedDir(campaignId);
    const counts = countsOf(content.records);
    const source = Source.parse({
      schemaVersion: SOURCE_SCHEMA_VERSION,
      id: sharedSourceId(campaignId),
      name: `Shared in ${joined.campaignName || 'a joined campaign'}`,
      kind: 'shared',
      enabled: true,
      fileHash: content.hash,
      campaignIds: [campaignId],
      defaultEdition: '2024',
      license: {
        attribution: null,
        nonSrd: content.records.some((r) => r.sharedFrom?.nonSrd),
      },
      importedAt: at,
      recordCounts: counts,
    });
    const lines = content.records.map((r) => JSON.stringify(r));
    await this.store.writeText(`${dir}/records.jsonl`, `${lines.join('\n')}\n`);
    await this.store.writeJson(`${dir}/source.json`, source);
    return source;
  }

  /** The GM unshared everything: the source goes. */
  async removeShared(campaignId: string): Promise<void> {
    await this.store.removeDir(this.sharedDir(campaignId));
  }

  /** Every joined campaign's shared source, for the index. */
  async sharedSources(): Promise<Source[]> {
    const out: Source[] = [];
    for (const joined of await this.list()) {
      const source = await this.sharedSource(joined.campaignId);
      // A folder renamed by hand does not get to show under another campaign.
      if (source && source.id === sharedSourceId(joined.campaignId)) out.push(source);
    }
    return out;
  }

  /** A shared source's records; unreadable lines are skipped. */
  async sharedRecords(sourceId: string): Promise<CompendiumRecord[]> {
    const campaignId = sourceId.slice(SHARED_SOURCE_PREFIX.length);
    if (!isSharedSource(sourceId) || !JoinedCampaignId.safeParse(campaignId).success) {
      return [];
    }
    let text: string;
    try {
      text = await readFile(
        this.store.resolvePath(`${this.sharedDir(campaignId)}/records.jsonl`),
        'utf8',
      );
    } catch {
      return [];
    }
    return cleanShared(
      campaignId,
      text.split('\n').flatMap((line) => {
        if (!line.trim()) return [];
        try {
          return [JSON.parse(line) as unknown];
        } catch {
          return [];
        }
      }),
    );
  }

  /** Leave campaign: the whole shell goes, the player's notes in it included. */
  async leave(campaignId: string): Promise<void> {
    await this.store.removeDir(`joined/${JoinedCampaignId.parse(campaignId)}`);
  }
}

/** More records than this from one table is not shared content. */
const SHARED_MAX_RECORDS = 50_000;

/**
 * Shared records as this Library will keep them. They came from another computer, so each must
 * be a record, sit under this campaign's shared source and carry an id of that source's own:
 * nothing a table sends can land in, or stand in for, another source's records.
 */
export function cleanShared(campaignId: string, raw: readonly unknown[]): CompendiumRecord[] {
  const sourceId = sharedSourceId(campaignId);
  const out: CompendiumRecord[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, SHARED_MAX_RECORDS)) {
    const parsed = CompendiumRecord.safeParse(item);
    if (!parsed.success) continue;
    const record = parsed.data;
    if (record.sourceId !== sourceId || !record.id.startsWith(`${sourceId}:`)) continue;
    if (seen.has(record.id)) continue;
    seen.add(record.id);
    out.push(record);
  }
  return out;
}

/** `address` first, the rest after it without repeats; an address that does not parse is ignored. */
function withAddress(addresses: readonly string[], address: string | undefined): string[] {
  if (!address || !TableAddress.safeParse(address).success) return [...addresses];
  return [address, ...addresses.filter((a) => a !== address)].slice(0, ADDRESSES_KEPT);
}
