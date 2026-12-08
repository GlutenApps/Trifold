import { SHEET_NOTICES_SCHEMA_VERSION, SheetNoticesFile, type SyncNotice } from '@trifold/schema';
import type { LibraryStore } from '../library/LibraryStore';

/**
 * `campaigns/<slug>/sheet-notices.json` (ADR 0093): what players changed on their PCs, for the GM
 * to read until Got it, with the values both sides changed waiting for the GM's pick. Kept apart
 * from `players.json`, so an older build that saves that file never drops them. Written only
 * here, through `LibraryStore`'s atomic write.
 */
export class SheetNoticesStore {
  private data: SheetNoticesFile = { schemaVersion: SHEET_NOTICES_SCHEMA_VERSION, notices: [] };

  private constructor(
    private readonly store: LibraryStore,
    private readonly relative: string,
  ) {}

  /** Loads the campaign's notices; a missing file has none, and a damaged one is set aside. */
  static async open(
    store: LibraryStore,
    relative: string,
    warn: (message: string) => void = () => undefined,
  ): Promise<SheetNoticesStore> {
    const out = new SheetNoticesStore(store, relative);
    const read = await store.readJsonOrSetAside(relative, SheetNoticesFile, 'sheetNotices', warn);
    if (read) out.data = read;
    return out;
  }

  get notices(): readonly SyncNotice[] {
    return this.data.notices;
  }

  /** Replaces the notices and saves them; the oldest go past the file's limit. */
  async set(notices: readonly SyncNotice[]): Promise<void> {
    this.data = { ...this.data, notices: notices.slice(-200) };
    await this.store.writeJson(this.relative, this.data);
  }
}
