import { fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TableConversation } from '@trifold/rules';
import { useCampaignStore } from '../../stores/campaignStore';
import { useMessagesStore } from '../../stores/messagesStore';
import { useShellStore } from '../../stores/shellStore';
import { useTableStore } from '../../stores/tableStore';

const table = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('../joined/PlayerTable', async (load) => ({
  ...(await load<object>()),
  usePlayerTableIfAny: () => table.value,
}));

const { MessagesTool, useMessagesUnread } = await import('./MessagesTool');

const pc = (id: string, name: string, over: object = {}) => ({ id, name, ...over });

const shared = { sourceIds: [], homebrewIds: [], collectionIds: [], bookKeys: [] };
const campaign = (pcs: object[]) =>
  ({
    campaign: { id: 'c1', slug: 'c1', settings: { shared } },
    pcs,
    npcs: [],
    scenes: [],
    encounters: [],
    adventures: [],
    counters: [],
    timers: [],
    pinnedRolls: [],
    notes: [],
  }) as never;

const unread: TableConversation = {
  id: 'd1',
  kind: 'direct',
  members: ['brannoc'],
  startedBy: 'gm',
  createdAt: '2026-12-13T09:00:00.000Z',
  messages: [{ id: '01', at: '2026-12-13T09:00:01.000Z', from: 'gm', text: 'Psst.' }],
  more: false,
  read: {},
};

afterEach(() => {
  table.value = null;
  useShellStore.setState({ role: 'gm' } as never);
  useCampaignStore.setState({ current: null });
  useMessagesStore.setState({ campaignId: null, list: [] });
  useTableStore.setState({ status: null });
});

describe('MessagesTool', () => {
  it('offers the GM only PCs a player can hold, and still names the others', () => {
    useShellStore.setState({ role: 'gm' } as never);
    useCampaignStore.setState({
      current: campaign([
        pc('brannoc', 'Brannoc'),
        pc('wren', 'Wren', { left: { at: '2026-12-13T08:00:00.000Z' } }),
        pc('odo', 'Odo', { playerControllable: false }),
        pc('pip', 'Pip', { playerControllable: false }),
      ]),
    });
    // Pip is not offered, but a device holds them.
    useTableStore.setState({
      status: { devices: [{ claims: [{ kind: 'pc', id: 'pip' }] }], approvals: [] } as never,
    });
    useMessagesStore.setState({
      campaignId: 'c1',
      list: [{ ...unread, id: 'g1', kind: 'group', members: ['brannoc', 'wren'] }],
    });
    render(<MessagesTool />);
    expect(screen.getByText('Brannoc and Wren')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    const picks = screen.getAllByRole('checkbox').map((c) => c.closest('label')?.textContent);
    expect(picks).toEqual(['Brannoc', 'Pip']);
  });

  it('keeps a member who left in a group’s Edit, so the GM can take them off', () => {
    useShellStore.setState({ role: 'gm' } as never);
    useCampaignStore.setState({
      current: campaign([
        pc('brannoc', 'Brannoc'),
        pc('wren', 'Wren', { left: { at: '2026-12-13T08:00:00.000Z' } }),
        pc('odo', 'Odo'),
      ]),
    });
    useMessagesStore.setState({
      campaignId: 'c1',
      list: [{ ...unread, id: 'g1', kind: 'group', members: ['brannoc', 'wren'] }],
    });
    render(<MessagesTool />);
    fireEvent.click(screen.getByText('Brannoc and Wren'));
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const picks = screen.getAllByRole('checkbox').map((c) => c.closest('label')?.textContent);
    expect(picks).toEqual(['Brannoc', 'Odo', 'Wren']);
  });

  it('counts a player’s unread messages away from the table, as the tool shows them', () => {
    useShellStore.setState({ role: 'player' } as never);
    table.value = {
      conn: { talk: { party: [], list: [unread] }, view: null },
      last: { view: { mine: [{ kind: 'pc', id: 'brannoc' }] } },
    };
    const { result } = renderHook(() => useMessagesUnread());
    expect(result.current).toBe(1);
  });
});
