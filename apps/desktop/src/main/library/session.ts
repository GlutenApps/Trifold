import { JoinedStore } from '../joined/store';
import { join } from 'node:path';
import type { LibraryInfo } from '@trifold/api';
import { INDEX_VERSION, IndexDb } from '../index/IndexDb';
import { syncIndex } from '../index/sync';
import { CampaignPackager } from '../campaign/campaignPackage';
import { CampaignRepository } from '../campaign/repository';
import { SAMPLE_PACKAGE, SampleCampaign } from '../campaign/sampleCampaign';
import { BackupService, type BackupOptions } from '../backups';
import { MusicRepository } from '../music/repository';
import { errorMessage, type Logger } from '../log';
import { BundledSources } from '../sources/bundled';
import { CombinedCatalog } from '../sources/catalog';
import { campaignCreatures, campaignSourceId, HomebrewRepository } from '../sources/homebrew';
import { linkCampaignFileSources, type CampaignView } from '../sources/campaignScope';
import { SourceRepository } from '../sources/repository';
import { listBooks } from '../sources/books';
import { LibraryStore } from './LibraryStore';

/**
 * Everything that exists while a Library is open: the store, the source repositories and
 * catalog, the index, and the campaign, music and backup services. Opening a different Library
 * tears all of it down and builds it again (`LibrarySession` below). A Library that fails to
 * open leaves the session empty and reports why through `LibraryInfo` instead of throwing. Once
 * the index is ready, a Library that has never had the bundled sample campaign gets it (ADR 0016).
 */
export interface OpenSession {
  store: LibraryStore;
  sources: SourceRepository;
  bundled: BundledSources;
  catalog: CombinedCatalog;
  index: IndexDb;
}

/** The one open Library (DESIGN.md §4.2: several Libraries are supported, one open at a time). */
/**
 * Whether a Library waits for the first-run choice (ADR 0077): only while player mode is on, only
 * a new one (never asked, no sample added, no campaigns), so existing Libraries work as before.
 */
export function waitsForRole(l: {
  role: 'gm' | 'player' | null;
  sampleAdded: boolean;
  campaigns: number;
}): boolean {
  return l.role === null && !l.sampleAdded && l.campaigns === 0;
}

export class LibrarySession {
  store: LibraryStore | null = null;
  sources: SourceRepository | null = null;
  catalog: CombinedCatalog | null = null;
  homebrew: HomebrewRepository | null = null;
  campaigns: CampaignRepository | null = null;
  music: MusicRepository | null = null;
  backups: BackupService | null = null;
  index: IndexDb | null = null;
  readonly bundled: BundledSources;
  /** The bundled sample campaign (ADR 0016). */
  readonly sample: SampleCampaign;
  private path = '';
  private error: string | null = null;
  /** The open Library is new and waiting for that choice. */
  private needsRole = false;
  private indexError: string | null = null;

  constructor(
    private readonly logger: Logger,
    bundledResourcesDir: string,
    /** App version and the second backup location, for every Library this session opens. */
    private readonly backupOptions?: BackupOptions,
  ) {
    this.bundled = new BundledSources(bundledResourcesDir, logger);
    this.sample = new SampleCampaign(join(bundledResourcesDir, SAMPLE_PACKAGE), logger);
  }

  get logDir(): string | null {
    return this.store?.logDir ?? null;
  }

  /** Never throws: a Library that fails to open is reported through `LibraryInfo`. */
  async open(path: string): Promise<LibraryInfo> {
    this.close();
    this.path = path;
    try {
      this.store = await LibraryStore.open(path);
      this.sources = new SourceRepository(this.store, this.logger);
      await this.bundled.load();
      this.homebrew = new HomebrewRepository(this.store, this.logger);
      this.campaigns = new CampaignRepository(this.store, this.logger);
      this.catalog = new CombinedCatalog(
        this.bundled,
        this.sources,
        this.store,
        this.homebrew,
        () => this.allCreatureFolders(),
        new JoinedStore(this.store),
      );
      this.music = new MusicRepository(this.store, this.logger);
      this.backups = new BackupService(this.store, this.logger, this.backupOptions);
      this.error = null;
      this.logger.info(`Library opened: ${this.store.root}`);
    } catch (err) {
      this.store = null;
      this.sources = null;
      this.catalog = null;
      this.homebrew = null;
      this.campaigns = null;
      this.music = null;
      this.backups = null;
      this.error = errorMessage(err);
      this.logger.error(`Library failed to open at ${path}: ${this.error}`);
    }

    if (this.store && this.catalog) {
      try {
        this.index = IndexDb.open(join(this.store.root, 'index.sqlite'));
        this.indexError = null;
        const stats = await syncIndex(this.index, this.catalog, this.store, this.logger);
        this.logger.info(
          `index ready: ${stats.records} records from ${stats.sources} sources (${stats.tookMs} ms)`,
        );
        if (this.sources && this.campaigns) {
          await linkCampaignFileSources(
            { store: this.store, sources: this.sources, index: this.index, logger: this.logger },
            await this.campaigns.list(),
          );
        }
        // A new Library waits for Game master or Player (ADR 0077): only a
        // game master's gets the sample campaign.
        const settings = this.store.getSettings();
        this.needsRole = waitsForRole({
          role: settings.role,
          sampleAdded: settings.sampleCampaign.added,
          campaigns: (await this.campaigns?.list())?.length ?? 0,
        });
        if (!this.needsRole) await this.sample.seedOnce(this.store, this.packager());
      } catch (err) {
        this.index = null;
        this.indexError = errorMessage(err);
        this.logger.error(`Index failed to open: ${this.indexError}`);
      }
    }
    return this.info();
  }

  /** The open store, sources, catalog and index, or a clear error for API callers. */
  require(): OpenSession {
    if (!this.store || !this.sources || !this.catalog) throw new Error('No Library is open');
    if (!this.index) {
      throw new Error(`The search index is unavailable: ${this.indexError ?? 'unknown'}`);
    }
    return {
      store: this.store,
      sources: this.sources,
      bundled: this.bundled,
      catalog: this.catalog,
      index: this.index,
    };
  }

  /** Every campaign's creature folder (ADR 0035), for the index. */
  async allCreatureFolders(): Promise<HomebrewRepository[]> {
    const { store, campaigns, logger } = this;
    if (!store || !campaigns) return [];
    return (await campaigns.list()).map(
      (c) => new HomebrewRepository(store, logger, campaignCreatures(c.slug, c.name)),
    );
  }

  /** The open campaign's creature source id, the one campaign source the compendium shows. */
  openCampaignSourceId(): string | null {
    const slug = this.campaigns?.current;
    return slug ? campaignSourceId(slug) : null;
  }

  /** The open campaign's id (ADR 0036), for sources limited to some campaigns. */
  openCampaignId(): string | null {
    return this.campaigns?.currentId ?? null;
  }

  /** The open campaign as source visibility sees it (ADR 0036), or null when none is open. */
  openCampaignView(): CampaignView | null {
    const id = this.openCampaignId();
    const sourceId = this.openCampaignSourceId();
    return id && sourceId ? { id, sourceId } : null;
  }

  /** The creature folder behind a campaign source id, when that campaign exists. */
  async creaturesFor(sourceId: string): Promise<HomebrewRepository | null> {
    return (await this.allCreatureFolders()).find((f) => f.sourceId === sourceId) ?? null;
  }

  /** Campaign export and import (ADR 0015) for the open Library. */
  packager(): CampaignPackager {
    const { store, index } = this.require();
    if (!this.campaigns || !this.homebrew) throw new Error('No Library is open');
    return new CampaignPackager({
      store,
      campaigns: this.campaigns,
      homebrew: this.homebrew,
      backups: this.backups,
      logger: this.logger,
      appVersion: this.backupOptions?.appVersion ?? '',
      hasRecord: (ref) => index.get(ref.recordId) !== null,
      bookNames: (keys) => {
        const wanted = new Set(keys);
        return listBooks(index, store.getSettings().books)
          .filter((b) => wanted.has(b.key))
          .map((b) => ({ key: b.key, name: b.name }));
      },
    });
  }

  info(): LibraryInfo {
    return {
      path: this.store?.root ?? this.path,
      ok: this.store !== null,
      error: this.error,
      settings: this.store?.getSettings() ?? null,
      index: { ok: this.index !== null, version: INDEX_VERSION, error: this.indexError },
      ...(this.needsRole ? { needsRole: true } : {}),
    };
  }

  /** The first-run choice, or a later change in Settings (ADR 0077). */
  async setRole(role: 'gm' | 'player'): Promise<LibraryInfo> {
    const store = this.require().store;
    const first = this.needsRole;
    await store.updateSettings({ role });
    this.needsRole = false;
    if (first && role === 'gm') await this.sample.seedOnce(store, this.packager());
    this.logger.info(`library role: ${role}${first ? ' (first run)' : ''}`);
    return this.info();
  }

  close(): void {
    this.index?.close();
    this.index = null;
    this.catalog = null;
    this.homebrew = null;
    this.campaigns = null;
    this.music = null;
    this.backups = null;
    this.sources = null;
    this.store = null;
  }
}
