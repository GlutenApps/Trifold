import { describe, expect, it, vi } from 'vitest';
import { openOrRebuild } from './indexOpen';

/** A stand-in for the SQLite index: the real one cannot load in unit tests (ADR 0001). */
function fakeIndex() {
  return { close: vi.fn() };
}

describe('openOrRebuild', () => {
  it('opens and fills a good index without touching its file', async () => {
    const index = fakeIndex();
    const discard = vi.fn(async () => {});
    const result = await openOrRebuild({
      open: () => index,
      fill: async () => ({ records: 3 }),
      discard,
      onRebuild: vi.fn(),
    });
    expect(result).toEqual({ index, stats: { records: 3 } });
    expect(discard).not.toHaveBeenCalled();
    expect(index.close).not.toHaveBeenCalled();
  });

  it('deletes an index that will not open and builds it again', async () => {
    const good = fakeIndex();
    const open = vi
      .fn<() => ReturnType<typeof fakeIndex>>()
      .mockImplementationOnce(() => {
        throw new Error('file is not a database');
      })
      .mockReturnValue(good);
    const discard = vi.fn(async () => {});
    const onRebuild = vi.fn();
    const result = await openOrRebuild({ open, fill: async () => 'filled', discard, onRebuild });
    expect(result).toEqual({ index: good, stats: 'filled' });
    expect(discard).toHaveBeenCalledOnce();
    expect(onRebuild).toHaveBeenCalledWith('file is not a database');
  });

  it('closes an index that opened but could not be filled before deleting it', async () => {
    const bad = fakeIndex();
    const good = fakeIndex();
    const order: string[] = [];
    bad.close.mockImplementation(() => void order.push('close'));
    const open = vi
      .fn<() => ReturnType<typeof fakeIndex>>()
      .mockReturnValueOnce(bad)
      .mockReturnValue(good);
    const fill = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('database disk image is malformed'))
      .mockResolvedValue('filled');
    const result = await openOrRebuild({
      open,
      fill,
      discard: async () => void order.push('discard'),
      onRebuild: vi.fn(),
    });
    expect(order).toEqual(['close', 'discard']);
    expect(result.index).toBe(good);
  });

  it('gives up after one rebuild, with the handle closed', async () => {
    const first = fakeIndex();
    const second = fakeIndex();
    const open = vi
      .fn<() => ReturnType<typeof fakeIndex>>()
      .mockReturnValueOnce(first)
      .mockReturnValue(second);
    const discard = vi.fn(async () => {});
    await expect(
      openOrRebuild({
        open,
        fill: async () => {
          throw new Error('still broken');
        },
        discard,
        onRebuild: vi.fn(),
      }),
    ).rejects.toThrow('still broken');
    expect(open).toHaveBeenCalledTimes(2);
    expect(discard).toHaveBeenCalledOnce();
    expect(second.close).toHaveBeenCalledOnce();
  });

  it('reports a file it could not delete', async () => {
    await expect(
      openOrRebuild({
        open: () => {
          throw new Error('locked');
        },
        fill: async () => null,
        discard: async () => {
          throw new Error('EBUSY: index.sqlite');
        },
        onRebuild: vi.fn(),
      }),
    ).rejects.toThrow('EBUSY');
  });
});
