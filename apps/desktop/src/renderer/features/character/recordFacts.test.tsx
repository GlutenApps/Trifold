import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompendiumRecord, SheetRef } from '@trifold/schema';
import { useCompendiumStore } from '../../stores/compendiumStore';
import { useSourcesStore } from '../../stores/sourcesStore';
import { clearRecordFacts, recordFacts, useFactsById } from './recordFacts';

const ref = (key: string, name: string): SheetRef => ({ kind: 'item', key, name });
const record = (kind: 'item' | 'spell', displayName: string) =>
  ({ kind, key: displayName.toLowerCase(), displayName, data: {} }) as unknown as CompendiumRecord;

describe('recordFacts', () => {
  const findByKey = () => vi.mocked(window.trifold.compendium.findByKey);
  beforeEach(() => findByKey().mockReset());

  it('reads a record of its kind once and keeps what it found', async () => {
    findByKey().mockResolvedValue([record('spell', 'Shield'), record('item', 'Shield')]);
    const names = recordFacts(
      'item',
      (r) => r.key,
      (r) => `${r.kind} ${r.displayName}`,
    );
    expect(await names.read(ref('shield', 'Shield'))).toBe('item Shield');
    expect(await names.read(ref('shield', 'Shield'))).toBe('item Shield');
    expect(findByKey()).toHaveBeenCalledTimes(1);
    expect(findByKey()).toHaveBeenCalledWith('item', 'shield');
  });

  it('reads the SRD record of the character’s edition, and keeps each edition’s apart', async () => {
    const srd = (edition: '2014' | '2024') =>
      ({
        kind: 'item',
        key: 'shield',
        displayName: `Shield ${edition}`,
        sourceId: `srd-${edition}`,
        edition,
        data: {},
      }) as unknown as CompendiumRecord;
    findByKey().mockResolvedValue([srd('2024'), srd('2014')]);
    const names = recordFacts(
      'item',
      (r) => r.key,
      (r) => r.displayName,
    );
    expect(await names.read(ref('shield', 'Shield'), '2014')).toBe('Shield 2014');
    expect(await names.read(ref('shield', 'Shield'), '2024')).toBe('Shield 2024');
    expect(await names.read(ref('shield', 'Shield'))).toBe('Shield 2024');
  });

  it('keeps null for a record that is gone, until cleared', async () => {
    const names = recordFacts(
      'item',
      (r) => r.key,
      (r) => r.displayName,
    );
    findByKey().mockResolvedValueOnce([]);
    expect(await names.read(ref('rope', 'Rope'))).toBeNull();
    findByKey().mockResolvedValue([record('item', 'Rope')]);
    expect(await names.read(ref('rope', 'Rope'))).toBeNull();
    expect(findByKey()).toHaveBeenCalledTimes(1);
    names.clear();
    expect(await names.read(ref('rope', 'Rope'))).toBe('Rope');
  });

  it('gives null for a read that fails and tries it again the next time', async () => {
    const names = recordFacts(
      'item',
      (r) => r.key,
      (r) => r.displayName,
    );
    findByKey().mockRejectedValueOnce(new Error('index closed'));
    expect(await names.read(ref('torch', 'Torch'))).toBeNull();
    findByKey().mockResolvedValue([record('item', 'Torch')]);
    expect(await names.read(ref('torch', 'Torch'))).toBe('Torch');
    expect(findByKey()).toHaveBeenCalledTimes(2);
  });

  it('forgets what every reader kept when the sources or a record change', async () => {
    const names = recordFacts(
      'item',
      (r) => r.key,
      (r) => r.displayName,
    );
    const read = () => names.read(ref('rope', 'Rope'));
    findByKey().mockResolvedValue([]);
    expect(await read()).toBeNull();

    findByKey().mockResolvedValue([record('item', 'Rope')]);
    useSourcesStore.setState({ sources: [] });
    expect(await read()).toBe('Rope');

    findByKey().mockResolvedValue([record('item', 'Hempen rope')]);
    expect(await read()).toBe('Rope');
    useCompendiumStore.setState({ recordEdits: useCompendiumStore.getState().recordEdits + 1 });
    expect(await read()).toBe('Hempen rope');

    findByKey().mockResolvedValue([]);
    clearRecordFacts();
    expect(await read()).toBeNull();
  });

  it('keeps what it read under the name the caller gives a link', async () => {
    findByKey().mockResolvedValue([record('item', 'Rope')]);
    const names = recordFacts(
      'item',
      (r) => `${r.name}:${r.key}`,
      (r) => r.displayName,
    );
    await names.read(ref('rope', 'Rope'));
    await names.read(ref('rope', 'Old rope'));
    await names.read(ref('rope', 'Rope'));
    expect(findByKey()).toHaveBeenCalledTimes(2);
  });
});

describe('useFactsById', () => {
  const read = async (r: SheetRef) => (r.key === 'gone' ? null : r.name.toUpperCase());
  function Facts({ rows, empty }: { rows: { id: string; ref: SheetRef }[]; empty: boolean }) {
    const facts = useFactsById(rows, read, empty);
    return <p data-testid="facts">{[...facts].map(([id, f]) => `${id}=${f}`).join(' ')}</p>;
  }
  const shown = () => screen.getByTestId('facts').textContent;
  const settle = () => act(async () => {});
  const rows = [
    { id: 'a', ref: ref('rope', 'Rope') },
    { id: 'b', ref: ref('gone', 'Lost') },
  ];

  it('gives each row’s facts by its id, and none for a record that is gone', async () => {
    render(<Facts rows={rows} empty />);
    expect(shown()).toBe('');
    await settle();
    expect(shown()).toBe('a=ROPE');
  });

  it('empties with no rows when asked to', async () => {
    const { rerender } = render(<Facts rows={rows} empty />);
    await settle();
    rerender(<Facts rows={[]} empty />);
    await settle();
    expect(shown()).toBe('');
  });

  it('reads the rows again when what was kept is cleared', async () => {
    const names = recordFacts(
      'item',
      (r) => r.key,
      (r) => r.displayName,
    );
    function Kept() {
      const facts = useFactsById([{ id: 'a', ref: ref('rope', 'Rope') }], names.read, true);
      return <p data-testid="facts">{[...facts].map(([id, f]) => `${id}=${f}`).join(' ')}</p>;
    }
    const findByKey = vi.mocked(window.trifold.compendium.findByKey);
    findByKey.mockReset();
    findByKey.mockResolvedValue([]);
    render(<Kept />);
    await settle();
    expect(shown()).toBe('');
    // The record's book is imported: the sources change, and the open sheet reads it.
    findByKey.mockResolvedValue([record('item', 'Rope')]);
    act(() => useSourcesStore.setState({ sources: [] }));
    await settle();
    expect(shown()).toBe('a=Rope');
  });

  it('otherwise keeps the last rows’ facts when there are none', async () => {
    const { rerender } = render(<Facts rows={rows} empty={false} />);
    await settle();
    rerender(<Facts rows={[]} empty={false} />);
    await settle();
    expect(shown()).toBe('a=ROPE');
  });
});
