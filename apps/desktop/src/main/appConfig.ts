import { readFile, rename } from 'node:fs/promises';
import { basename } from 'node:path';
import {
  APP_CONFIG_SCHEMA_VERSION,
  AppConfig,
  defaultAppConfig,
  migrate,
  NewerFileError,
} from '@trifold/schema';
import { removeStaleTemps, writeJsonAtomic } from './library/atomicWrite';
import { errorMessage, type Logger } from './log';

/** Settings' note when config.json came from a newer Trifold (DESIGN.md §10 item 61). */
export const CONFIG_TOO_NEW =
  'Trifold’s settings on this computer were saved by a newer version of Trifold. This version uses them as they are but keeps any change only until it closes: update Trifold to change them for good.';

/** Settings' note when config.json could not be read and was kept under another name. */
export function configSetAsideNote(aside: string): string {
  return `Trifold’s settings on this computer could not be read, so it started with its defaults: choose your Library again, and check your second backup location and update check. The old file is kept as ${aside} in Trifold’s data folder.`;
}

/** Settings' note when config.json could not be read or moved: nothing is written over it. */
export const CONFIG_UNREADABLE =
  'Trifold’s settings on this computer could not be read, so it started with its defaults and will not save over the file. Changes last until Trifold closes.';

/**
 * `<userData>/config.json`: app-level state that belongs to this computer, not to any Library.
 * Which Library is open and which were opened recently, where the console window was, the
 * audio source and remembered phones (ADR 0007), and the second backup location (ADR 0015).
 * `update` is a shallow merge. Updates run one at a time, each merging onto the result of the
 * one before, so two at once never drop each other's change; `idle` waits for the last write,
 * which the close flow does before Trifold quits.
 *
 * A file this build cannot use is never written over (DESIGN.md §10 item 61): one from a newer
 * Trifold is used as far as this build understands it and left as it is, changes lasting until
 * Trifold closes; a damaged one is first kept under another name. `note` says which, for Settings.
 */
export class AppConfigStore {
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly file: string,
    private config: AppConfig,
    /** What Settings tells the DM about the file, or null when it was read as usual. */
    readonly note: string | null = null,
    /** True when the file on disk must be left as it is: updates stay in memory. */
    readonly readOnly = false,
  ) {}

  static async load(file: string, logger: Logger): Promise<AppConfigStore> {
    // A write cut off by the process ending leaves a temp file beside config.json; clear old ones.
    const removed = await removeStaleTemps(file);
    if (removed > 0) logger.info(`removed ${removed} leftover config.json temp file(s)`);
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(file, 'utf8'));
      return new AppConfigStore(file, AppConfig.parse(migrate('appConfig', raw)));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return new AppConfigStore(file, defaultAppConfig());
      }
      if (err instanceof NewerFileError) {
        logger.warn(`config.json is from a newer Trifold; using it without saving: ${err.message}`);
        // What this build knows of the newer file, so the Library and windows open as they were.
        const known = AppConfig.safeParse({
          ...(raw as object),
          schemaVersion: APP_CONFIG_SCHEMA_VERSION,
        });
        return new AppConfigStore(
          file,
          known.success ? known.data : defaultAppConfig(),
          CONFIG_TOO_NEW,
          true,
        );
      }
      const why = errorMessage(err);
      const aside = `${file}.unreadable-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      try {
        await rename(file, aside);
        logger.warn(`config.json unreadable, kept as ${basename(aside)}; using defaults: ${why}`);
        return new AppConfigStore(file, defaultAppConfig(), configSetAsideNote(basename(aside)));
      } catch (moveErr) {
        logger.warn(
          `config.json unreadable (${why}) and could not be set aside (${errorMessage(moveErr)}); using defaults without saving`,
        );
        return new AppConfigStore(file, defaultAppConfig(), CONFIG_UNREADABLE, true);
      }
    }
  }

  get(): AppConfig {
    return this.config;
  }

  update(patch: Partial<AppConfig>): Promise<AppConfig> {
    const run = async (): Promise<AppConfig> => {
      const next = AppConfig.parse({
        ...this.config,
        ...patch,
        schemaVersion: APP_CONFIG_SCHEMA_VERSION,
      });
      if (!this.readOnly) await writeJsonAtomic(this.file, next);
      this.config = next;
      return next;
    };
    const result = this.queue.then(run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  /** Resolves once every update asked for so far has been written (or has failed). */
  async idle(): Promise<void> {
    await this.queue;
  }
}
