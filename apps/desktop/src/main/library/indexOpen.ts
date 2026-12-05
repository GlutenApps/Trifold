import { errorMessage } from '../log';

/** The derived index's file in the Library root, and the files SQLite keeps beside it. */
export const INDEX_FILE = 'index.sqlite';
export const INDEX_FILES = [
  INDEX_FILE,
  `${INDEX_FILE}-wal`,
  `${INDEX_FILE}-shm`,
  `${INDEX_FILE}-journal`,
];

/**
 * Opens the derived index and fills it from the Library's files. An index that cannot be
 * opened or filled is closed, deleted and built again, once: it is never the only copy of
 * anything (DESIGN.md §4.3), so a damaged file is not something the DM should have to find and
 * delete by hand. A second failure is thrown for the caller to report.
 *
 * The steps are passed in so this is testable without SQLite (ADR 0001).
 */
export async function openOrRebuild<T extends { close(): void }, S>(steps: {
  open(): T;
  fill(index: T): Promise<S>;
  /** Deletes the index's files; the handle is closed by then (Windows keeps open files). */
  discard(): Promise<void>;
  onRebuild(reason: string): void;
}): Promise<{ index: T; stats: S }> {
  for (let attempt = 1; ; attempt += 1) {
    let index: T | null = null;
    try {
      index = steps.open();
      return { index, stats: await steps.fill(index) };
    } catch (err) {
      try {
        index?.close();
      } catch {
        // Already unusable; the delete below or the report says the rest.
      }
      if (attempt > 1) throw err;
      steps.onRebuild(errorMessage(err));
      await steps.discard();
    }
  }
}
