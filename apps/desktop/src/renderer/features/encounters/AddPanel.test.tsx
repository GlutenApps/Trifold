import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompendiumRow, CompendiumSearchResult as SearchResult } from '@trifold/api';
import { AddPanel } from './AddPanel';

const creature = (id: string, name: string) =>
  ({
    id,
    kind: 'monster',
    key: name.toLowerCase(),
    name,
    displayName: name,
    edition: '2024',
    sourceId: 'srd-2024',
    sourceName: 'SRD',
    cr: '1/4',
    type: 'beast',
  }) as unknown as CompendiumRow;

const answer = (...rows: CompendiumRow[]) =>
  ({ rows, total: rows.length, tookMs: 0 }) as SearchResult;

/** The builder's and the tracker's creature search: only the newest search's answer is shown. */
describe('AddPanel creature search', () => {
  /** One per search sent, in order: call it to answer that search. */
  let answers: ((result: SearchResult) => void)[];
  const field = () => screen.getByRole('textbox', { name: 'Add creature' });
  const shown = () => screen.queryAllByRole('option').map((o) => o.textContent);
  /** Types `text` and waits out the pause before the search is sent. */
  const search = async (text: string) => {
    fireEvent.change(field(), { target: { value: text } });
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
  };
  const settle = () => act(async () => {});

  beforeEach(() => {
    vi.useFakeTimers();
    answers = [];
    vi.mocked(window.trifold.compendium.search).mockImplementation(
      () => new Promise<SearchResult>((resolve) => answers.push(resolve)),
    );
    render(
      <AddPanel pcs={[]} npcs={[]} onAddPcs={vi.fn()} onAddNpc={vi.fn()} onAddCreature={vi.fn()} />,
    );
  });
  afterEach(() => vi.useRealTimers());

  it('keeps the newer results when an older search answers last', async () => {
    await search('wo');
    await search('wolf');
    expect(answers).toHaveLength(2);

    answers[1]!(answer(creature('r1', 'Wolf')));
    await settle();
    expect(shown()).toEqual([expect.stringContaining('Wolf')]);

    answers[0]!(answer(creature('r2', 'Worg'), creature('r1', 'Wolf')));
    await settle();
    expect(shown()).toEqual([expect.stringContaining('Wolf')]);
  });

  it('shows nothing when an answer arrives after the field was cleared', async () => {
    await search('wo');
    fireEvent.change(field(), { target: { value: '' } });
    answers[0]!(answer(creature('r2', 'Worg')));
    await settle();
    expect(shown()).toEqual([]);
  });
});
