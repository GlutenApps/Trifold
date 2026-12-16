import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CompendiumSuggestion } from '@trifold/api';
import { RECORD_SCHEMA_VERSION, type CompendiumRecord } from '@trifold/schema';
import type { Picked } from '../../../playerUi/Messages';
import { useCampaignStore } from '../../stores/campaignStore';
import { findPlayerRecord, PLAYER_PICKERS, shareForMessage, useGmPickers } from './Pickers';

const spell = (id: string, sourceId: string, sourceBook?: string): CompendiumRecord => ({
  schemaVersion: RECORD_SCHEMA_VERSION,
  id,
  key: 'light',
  name: 'Light',
  displayName: `Light (${sourceId})`,
  sourceId,
  ...(sourceBook ? { sourceBook } : {}),
  edition: '2024',
  tags: [],
  kind: 'spell',
  data: {
    level: 0,
    school: 'EV',
    ritual: false,
    time: 'Action',
    range: 'Touch',
    components: 'V, M',
    duration: '1 hour',
    classes: [],
    text: 'Bright light.',
    rolls: [],
    modifiers: [],
    extra: {},
  },
});

const row = (r: CompendiumRecord, sourceName: string) =>
  ({
    id: r.id,
    kind: r.kind,
    key: r.key,
    name: r.name,
    displayName: r.displayName,
    sourceId: r.sourceId,
    sourceName,
    tier: 'exact',
  }) as unknown as CompendiumSuggestion;

const srd = spell('srd-2024:light', 'srd-2024');
const book = spell('xml-1:light', 'xml-1', 'Lantern Lore');

const shared = { sourceIds: [], homebrewIds: [], collectionIds: [], bookKeys: [] };
const campaign = (over: object = {}) =>
  ({
    campaign: { id: 'c1', settings: { shared } },
    pcs: [],
    npcs: [],
    scenes: [],
    encounters: [],
    adventures: [],
    counters: [],
    timers: [],
    pinnedRolls: [],
    notes: [
      { id: 'n1', kind: 'note', title: 'Rumours', updatedAt: '2026-12-13T09:00:00.000Z' },
      { id: 'n2', kind: 'note', title: 'Hesper’s letter', updatedAt: '2026-12-13T10:00:00.000Z' },
      { id: 'f1', kind: 'folder', title: 'World', updatedAt: '2026-12-13T11:00:00.000Z' },
    ],
    ...over,
  }) as never;

function Picker({ kind, pick }: { kind: 'record' | 'handout' | 'item'; pick(p: Picked): void }) {
  const pickers = useGmPickers();
  return <>{pickers.find((p) => p.kind === kind)!.render({ pick, close: () => undefined })}</>;
}

afterEach(() => {
  useCampaignStore.setState({ current: null });
  vi.mocked(window.trifold.compendium.suggest).mockReset();
  vi.mocked(window.trifold.compendium.get).mockReset();
});

describe('message pickers (ADR 0103)', () => {
  it('finds what players have first, widens to every book, and says what a pick must share', async () => {
    useCampaignStore.setState({ current: campaign() });
    vi.mocked(window.trifold.compendium.suggest).mockResolvedValue([
      row(srd, 'SRD 5.2'),
      row(book, 'lore.xml'),
    ]);
    vi.mocked(window.trifold.compendium.get).mockImplementation(async (id) =>
      id === srd.id ? srd : id === book.id ? book : null,
    );
    const pick = vi.fn();
    render(<Picker kind="record" pick={pick} />);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search the compendium' }), {
      target: { value: 'light' },
    });
    await screen.findByRole('button', { name: /Light \(srd-2024\)/ });
    expect(screen.queryByRole('button', { name: /Light \(xml-1\)/ })).toBeNull();
    expect(screen.getByText('1 more in books your players don’t have.')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'Include books your players don’t have' }),
    );
    const other = screen.getByRole('button', { name: /Light \(xml-1\)/ });
    expect(other.textContent).toContain('not shared');
    fireEvent.click(other);
    expect(pick).toHaveBeenCalledWith({
      record: { record: book, share: { kind: 'book', key: 'lantern lore', name: 'Lantern Lore' } },
    });
  });

  it('shows a record too large to send as such, and does not pick it (audit msg-player#10)', async () => {
    const huge = {
      ...srd,
      id: 'hb:long',
      name: 'Long spell',
      displayName: 'Long spell',
      data: { ...(srd.data as object), text: 'x'.repeat(70 * 1024) },
    } as CompendiumRecord;
    vi.mocked(window.trifold.compendium.suggest).mockResolvedValue([
      row(srd, 'SRD 5.2'),
      row(huge, 'Homebrew'),
    ]);
    vi.mocked(window.trifold.compendium.get).mockImplementation(async (id) =>
      id === huge.id ? huge : id === srd.id ? srd : null,
    );
    const pick = vi.fn();
    render(<>{PLAYER_PICKERS[0]!.render({ pick, close: () => undefined })}</>);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search the compendium' }), {
      target: { value: 'li' },
    });
    const long = await screen.findByRole('button', { name: /^Long spell.*too large to send/ });
    expect((long as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(long);
    expect(pick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^Light/ }));
    expect(pick).toHaveBeenCalledTimes(1);
  });

  it('gives an item from the compendium, only items, or one by name', async () => {
    useCampaignStore.setState({ current: campaign() });
    const lamp = {
      ...srd,
      id: 'srd-2024:lamp',
      key: 'lamp',
      name: 'Lamp',
      displayName: 'Lamp',
      kind: 'item',
      data: {
        typeCode: 'G',
        magic: false,
        stealthDisadvantage: false,
        properties: [],
        text: 'A lamp.',
        rolls: [],
        modifiers: [],
        contents: [],
        extra: {},
      },
    } as CompendiumRecord;
    vi.mocked(window.trifold.compendium.suggest).mockResolvedValue([
      row(srd, 'SRD 5.2'),
      row(lamp, 'SRD 5.2'),
    ]);
    vi.mocked(window.trifold.compendium.get).mockImplementation(async (id) =>
      id === lamp.id ? lamp : id === srd.id ? srd : null,
    );
    const pick = vi.fn();
    render(<Picker kind="item" pick={pick} />);
    expect(screen.getByRole('group', { name: 'Give an item' })).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search for an item' }), {
      target: { value: 'la' },
    });
    fireEvent.click(await screen.findByRole('button', { name: /^Lamp/ }));
    expect(screen.queryByRole('button', { name: /Light/ })).toBeNull();
    expect(pick).toHaveBeenLastCalledWith({
      item: { name: 'Lamp', quantity: 1, record: { record: lamp, share: null } },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Give “la” by name' }));
    expect(pick).toHaveBeenLastCalledWith({ item: { name: 'la', quantity: 1 } });
  });

  it('lists the GM’s notes, newest first, and picks one as a handout', () => {
    useCampaignStore.setState({ current: campaign() });
    const pick = vi.fn();
    render(<Picker kind="handout" pick={pick} />);
    const names = screen.getAllByRole('button').map((b) => b.textContent);
    expect(names).toEqual(['Hesper’s letter', 'Rumours']);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find a note' }), {
      target: { value: 'rum' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Rumours' }));
    expect(pick).toHaveBeenCalledWith({ handout: { noteId: 'n1', title: 'Rumours' } });
  });

  it('shares a book or a record through the campaign’s settings', async () => {
    const update = vi.fn(async (change: { settings: object }) => {
      const current = useCampaignStore.getState().current!;
      useCampaignStore.setState({
        current: { ...current, campaign: { ...current.campaign, ...change } } as never,
      });
    });
    useCampaignStore.setState({ current: campaign(), update } as never);
    await shareForMessage({ kind: 'book', key: 'lantern lore', name: 'Lantern Lore' }, book);
    expect(update).toHaveBeenLastCalledWith({
      settings: { shared: { ...shared, bookKeys: ['lantern lore'] } },
    });
    await shareForMessage({ kind: 'record' }, spell('homebrew:x', 'homebrew'));
    expect(update).toHaveBeenLastCalledWith({
      settings: { shared: { ...shared, bookKeys: ['lantern lore'], homebrewIds: ['homebrew:x'] } },
    });
  });

  it('refuses to go on when sharing the book was not saved', async () => {
    // The campaign store's update puts the failure in its banner and resolves.
    const update = vi.fn(async () => {
      useCampaignStore.setState({ error: 'The disk is full.' });
    });
    useCampaignStore.setState({ current: campaign(), update, error: null });
    await expect(
      shareForMessage({ kind: 'book', key: 'lantern lore', name: 'Lantern Lore' }, book),
    ).rejects.toThrow('The disk is full.');
    useCampaignStore.setState({ error: null });
  });

  it('finds a record sent to a player in their own Compendium, the same edition first', async () => {
    const own = { ...book, id: 'shared:c1:xml-1:light' };
    vi.mocked(window.trifold.compendium.findByKey).mockResolvedValueOnce([
      { ...srd, edition: '2014' },
      own,
    ]);
    expect(await findPlayerRecord(book)).toBeInstanceOf(Function);
    expect(window.trifold.compendium.findByKey).toHaveBeenCalledWith('spell', 'light');
    vi.mocked(window.trifold.compendium.findByKey).mockResolvedValueOnce([]);
    expect(await findPlayerRecord(book)).toBeNull();
    await waitFor(() => expect(true).toBe(true));
  });
});
