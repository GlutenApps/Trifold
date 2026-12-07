import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CompendiumRecord } from '@trifold/schema';
import { useCompendiumRecord } from './useCompendiumRecord';

function Shown({ id }: { id: string | undefined }) {
  const record = useCompendiumRecord(id);
  return (
    <p data-testid="shown">
      {record === undefined ? 'loading' : record === null ? 'missing' : record.displayName}
    </p>
  );
}

const record = (id: string, displayName: string) => ({ id, displayName }) as CompendiumRecord;
const shown = () => screen.getByTestId('shown').textContent;
const flush = () => act(async () => {});

describe('useCompendiumRecord', () => {
  const get = () => vi.mocked(window.trifold.compendium.get);

  it('is undefined while loading, then the record', async () => {
    get().mockResolvedValue(record('a', 'Wolf'));
    render(<Shown id="a" />);
    expect(shown()).toBe('loading');
    await flush();
    expect(shown()).toBe('Wolf');
    expect(get()).toHaveBeenCalledWith('a');
  });

  it('is null when the record is gone or the read fails', async () => {
    get().mockResolvedValueOnce(null);
    const { rerender } = render(<Shown id="a" />);
    await flush();
    expect(shown()).toBe('missing');
    get().mockRejectedValueOnce(new Error('no index'));
    rerender(<Shown id="b" />);
    await flush();
    expect(shown()).toBe('missing');
  });

  it('asks for nothing without an id', async () => {
    render(<Shown id={undefined} />);
    await flush();
    expect(shown()).toBe('loading');
    expect(get()).not.toHaveBeenCalled();
  });

  it('reads a new id as loading and drops an answer for an id no longer asked for', async () => {
    let answerA: (r: CompendiumRecord) => void = () => {};
    get().mockImplementationOnce(() => new Promise((resolve) => (answerA = resolve)));
    get().mockResolvedValueOnce(record('b', 'Bear'));
    const { rerender } = render(<Shown id="a" />);
    rerender(<Shown id="b" />);
    expect(shown()).toBe('loading');
    await flush();
    expect(shown()).toBe('Bear');
    answerA(record('a', 'Wolf'));
    await flush();
    expect(shown()).toBe('Bear');
  });
});
