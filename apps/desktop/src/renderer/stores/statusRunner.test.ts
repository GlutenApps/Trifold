import { describe, expect, it, vi } from 'vitest';
import { statusRunner } from './statusRunner';

describe('statusRunner', () => {
  it('keeps the status a call answers with and clears the error', async () => {
    const set = vi.fn();
    await statusRunner<number>(set)(async () => 7);
    expect(set).toHaveBeenCalledWith({ status: 7, error: null });
  });

  it('keeps the error, and leaves the status, when the call fails', async () => {
    const set = vi.fn();
    await statusRunner<number>(set)(() => Promise.reject(new Error('main is busy')));
    expect(set).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith({ error: 'main is busy' });
  });
});
