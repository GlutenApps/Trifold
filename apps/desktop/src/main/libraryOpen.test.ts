import { describe, expect, it, vi } from 'vitest';
import { RestoreInterrupted } from './backups';
import { leaveLibrary, reopenLibrary, restoreThenReopen } from './libraryOpen';

/**
 * The Library changing under main (finding main-runtime#22): the table server and a joined
 * campaign's connection stop before the old session closes or a restore writes over its files.
 */
function context(open: { ok: boolean } = { ok: false }) {
  const calls: string[] = [];
  const step = (name: string) => vi.fn(async () => void calls.push(name));
  const ctx = {
    session: {
      store: null,
      backups: null,
      open: vi.fn(async (path: string) => {
        calls.push('session.open');
        return { ...open, path };
      }),
    },
    config: { get: () => ({ recentLibraries: [] }), update: vi.fn(async () => undefined) },
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    windows: { setTheme: vi.fn() },
    table: { stop: step('table.stop') },
    joined: { stop: vi.fn(() => void calls.push('joined.stop')), settled: step('joined.settled') },
  };
  return { ctx: ctx as unknown as Parameters<typeof restoreThenReopen>[0], raw: ctx, calls };
}

describe('the Library changing under main', () => {
  it('stops the table and closes the joined campaign before another Library opens', async () => {
    const { ctx, calls } = context({ ok: true });
    await reopenLibrary(ctx, 'C:/other');
    expect(calls).toEqual(['table.stop', 'joined.stop', 'joined.settled', 'session.open']);
  });

  it('stops both before a restore writes anything, so the table does not save over it', async () => {
    const { ctx, calls } = context({ ok: true });
    await restoreThenReopen(ctx, 'C:/library', async () => void calls.push('restore'));
    expect(calls.slice(0, 4)).toEqual(['table.stop', 'joined.stop', 'joined.settled', 'restore']);
    expect(calls.indexOf('session.open')).toBeGreaterThan(calls.indexOf('restore'));
  });

  it('opens the Library again after a restore that stopped part-way, and still fails', async () => {
    const { ctx, calls } = context({ ok: true });
    const interrupted = new RestoreInterrupted('the disk filled', null);
    await expect(
      restoreThenReopen(ctx, 'C:/library', async () => {
        throw interrupted;
      }),
    ).rejects.toBe(interrupted);
    expect(calls).toContain('session.open');
  });

  it('leaves the session alone when a restore was refused before it began', async () => {
    const { ctx, calls } = context({ ok: true });
    await expect(
      restoreThenReopen(ctx, 'C:/library', async () => {
        throw new Error('not a backup');
      }),
    ).rejects.toThrow('not a backup');
    expect(calls).not.toContain('session.open');
  });

  it('goes on when the table will not stop, and says so in the log', async () => {
    const { ctx, raw, calls } = context();
    raw.table.stop.mockRejectedValueOnce(new Error('port busy'));
    await leaveLibrary(ctx);
    expect(calls).toEqual(['joined.stop', 'joined.settled']);
    expect(raw.logger.error).toHaveBeenCalledWith(expect.stringContaining('port busy'));
  });
});
