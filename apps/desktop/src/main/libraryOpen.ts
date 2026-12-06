import type { LibraryInfo } from '@trifold/api';
import type { ApiContext } from './api';
import { RestoreInterrupted } from './backups';
import { errorMessage } from './log';

/**
 * Opening a Library from the app's side: the session opens it, the app config records it as
 * current and recent, the window controls take its theme, and the rolling backups run (DESIGN.md §4.2, ADR 0015). Kept apart from
 * `api.ts` because the Library picker and both restore paths go through the same steps, and the
 * backup runners are shared with startup and the close sequence in `index.ts`.
 */
const RECENT_LIBRARIES = 10;

type OpenContext = Pick<
  ApiContext,
  'session' | 'config' | 'logger' | 'windows' | 'table' | 'joined'
>;

/**
 * The open Library is about to be closed or written over: the table server stops and a joined
 * campaign's connection closes (ground rule 1 ties both to the Library and campaign in use).
 * It runs while the old session is still open, because stopping the table writes who was last
 * seen into that Library's `players.json`. Never throws.
 */
export async function leaveLibrary(
  ctx: Pick<ApiContext, 'table' | 'joined' | 'logger'>,
): Promise<void> {
  try {
    await ctx.table.stop();
  } catch (err) {
    ctx.logger.error(`stopping the table before the Library changes: ${errorMessage(err)}`);
  }
  try {
    ctx.joined.stop();
    await ctx.joined.settled();
  } catch (err) {
    ctx.logger.error(
      `closing the joined campaign before the Library changes: ${errorMessage(err)}`,
    );
  }
}

/** Opens (or reopens) a Library, records it as the current and a recent one, and runs the daily backup if due. */
export async function reopenLibrary(ctx: OpenContext, path: string): Promise<LibraryInfo> {
  // Nothing of the Library being left keeps serving or stays connected.
  await leaveLibrary(ctx);
  // The Library being left counts as recent too: the first one opened at startup is never
  // switched to, so this is how it reaches the list.
  const leaving = ctx.session.store?.root ?? null;
  const info = await ctx.session.open(path);
  if (info.ok) {
    // A restored or different Library may carry the other theme; the window controls follow.
    if (ctx.session.store) ctx.windows.setTheme(ctx.session.store.getSettings().theme);
    const recent = [
      info.path,
      ...(leaving && leaving !== info.path ? [leaving] : []),
      ...ctx.config.get().recentLibraries.filter((p) => p !== info.path && p !== leaving),
    ].slice(0, RECENT_LIBRARIES);
    await ctx.config.update({ libraryPath: info.path, recentLibraries: recent });
    void runDailyBackup(ctx);
  }
  return info;
}

/**
 * A restore replaces the files under the open session, so the Library is opened again after
 * it: the index is rebuilt from the restored files. One that stopped part-way has changed
 * them too, and the session must not carry on over a half-restored folder. The table and a
 * joined campaign stop before the restore, not after: stopping the table writes `players.json`,
 * which would put the old claims over the file just restored.
 */
export async function restoreThenReopen(
  ctx: OpenContext,
  root: string,
  restore: () => Promise<unknown>,
): Promise<LibraryInfo> {
  await leaveLibrary(ctx);
  try {
    await restore();
  } catch (err) {
    if (err instanceof RestoreInterrupted) {
      await reopenLibrary(ctx, root).catch((reopenErr: unknown) =>
        ctx.logger.error(`reopening after a failed restore: ${errorMessage(reopenErr)}`),
      );
    }
    throw err;
  }
  return reopenLibrary(ctx, root);
}

/** The daily rolling backup (DESIGN.md §4.2); called at open and on a timer. Never throws. */
export async function runDailyBackup(ctx: Pick<ApiContext, 'session' | 'logger'>): Promise<void> {
  const { backups, store } = ctx.session;
  if (!backups || !store) return;
  const settings = store.getSettings().backups;
  if (!settings.enabled) return;
  try {
    await backups.runDailyIfDue(settings.keepDays);
  } catch (err) {
    ctx.logger.error(`daily backup failed: ${errorMessage(err)}`);
  }
}

/** The on-close backup (ADR 0015): only when this session changed the Library. Never throws. */
export async function runQuitBackup(ctx: Pick<ApiContext, 'session' | 'logger'>): Promise<void> {
  const { backups, store } = ctx.session;
  if (!backups || !store) return;
  const settings = store.getSettings().backups;
  if (!settings.enabled) return;
  try {
    await backups.runOnQuitIfChanged(settings.keepDays);
  } catch (err) {
    ctx.logger.error(`on-close backup failed: ${errorMessage(err)}`);
  }
}
