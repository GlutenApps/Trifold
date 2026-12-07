import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompendiumRow, CompendiumSearchResult as SearchResult } from '@trifold/api';
import { useCompendiumSearch, type CompendiumSearchOptions } from './useCompendiumSearch';

const row = (name: string) =>
  ({ id: name, kind: 'monster', key: name.toLowerCase(), displayName: name }) as CompendiumRow;
const answer = (...rows: CompendiumRow[]) =>
  ({ rows, total: rows.length, tookMs: 0 }) as SearchResult;

function Found({ text, options }: { text: string; options: CompendiumSearchOptions }) {
  const rows = useCompendiumSearch('monster', text, options);
  return <p data-testid="found">{rows.map((r) => r.displayName).join(', ')}</p>;
}

describe('useCompendiumSearch', () => {
  const search = () => vi.mocked(window.trifold.compendium.search);
  const found = () => screen.getByTestId('found').textContent;
  const wait = (ms: number) =>
    act(async () => {
      vi.advanceTimersByTime(ms);
    });

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('asks once typing has rested, with the text trimmed and nothing about editions', async () => {
    search().mockResolvedValue(answer(row('Wolf')));
    const { rerender } = render(<Found text=" w" options={{ limit: 8 }} />);
    await wait(100);
    rerender(<Found text=" wo " options={{ limit: 8 }} />);
    await wait(149);
    expect(search()).not.toHaveBeenCalled();
    await wait(1);
    expect(search()).toHaveBeenCalledTimes(1);
    expect(search().mock.calls[0]![0]).toStrictEqual({ kind: 'monster', text: 'wo', limit: 8 });
    expect(found()).toBe('Wolf');
  });

  it('sends the text as typed and the collapse choice when asked to', async () => {
    render(<Found text="wo " options={{ limit: 12, collapse: false, asTyped: true }} />);
    await wait(150);
    expect(search().mock.calls[0]![0]).toStrictEqual({
      kind: 'monster',
      text: 'wo ',
      limit: 12,
      collapse: false,
    });
  });

  it('asks for nothing while the box is blank, and clears what was found', async () => {
    search().mockResolvedValue(answer(row('Wolf')));
    const { rerender } = render(<Found text="wolf" options={{ limit: 8, asTyped: true }} />);
    await wait(150);
    expect(found()).toBe('Wolf');
    rerender(<Found text="  " options={{ limit: 8, asTyped: true }} />);
    expect(found()).toBe('');
    await wait(500);
    expect(search()).toHaveBeenCalledTimes(1);
  });

  it('drops an answer for earlier text', async () => {
    const answers: ((result: SearchResult) => void)[] = [];
    search().mockImplementation(() => new Promise<SearchResult>((done) => answers.push(done)));
    const { rerender } = render(<Found text="wo" options={{ limit: 8 }} />);
    await wait(150);
    rerender(<Found text="wolf" options={{ limit: 8 }} />);
    await wait(150);
    await act(async () => answers[1]!(answer(row('Wolf'))));
    await act(async () => answers[0]!(answer(row('Worg'), row('Wolf'))));
    expect(found()).toBe('Wolf');
  });

  it('drops an answer that arrives after the box is cleared', async () => {
    let done = (_: SearchResult) => {};
    search().mockImplementation(() => new Promise<SearchResult>((resolve) => (done = resolve)));
    const { rerender } = render(<Found text="wolf" options={{ limit: 8, asTyped: true }} />);
    await wait(150);
    rerender(<Found text="" options={{ limit: 8, asTyped: true }} />);
    await act(async () => done(answer(row('Wolf'))));
    expect(found()).toBe('');
  });

  it('leaves no rows when the search fails, and tells whoever asked to know', async () => {
    search().mockResolvedValueOnce(answer(row('Wolf')));
    const onError = vi.fn();
    const { rerender } = render(<Found text="wolf" options={{ limit: 8, onError }} />);
    await wait(150);
    expect(found()).toBe('Wolf');
    const failure = new Error('index closed');
    search().mockRejectedValueOnce(failure);
    rerender(<Found text="wolves" options={{ limit: 8, onError }} />);
    await wait(150);
    expect(found()).toBe('');
    expect(onError).toHaveBeenCalledWith(failure);
  });

  it('drops a failure that arrives after the hook is gone', async () => {
    let fail = (_: Error) => {};
    search().mockImplementation(() => new Promise<SearchResult>((_, no) => (fail = no)));
    const onError = vi.fn();
    const { unmount } = render(<Found text="wolf" options={{ limit: 8, onError }} />);
    await wait(150);
    unmount();
    await act(async () => fail(new Error('late')));
    expect(onError).not.toHaveBeenCalled();
  });
});
