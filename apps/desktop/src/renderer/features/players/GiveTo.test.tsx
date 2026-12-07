import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { TableStatus } from '@trifold/api';
import { useCampaignStore } from '../../stores/campaignStore';
import { useTableStore } from '../../stores/tableStore';
import { TABLE_OFF } from '../../test/setup';
import { GiveTo } from './GiveTo';

const seen = new Date().toISOString();

const ON: TableStatus = {
  ...TABLE_OFF,
  state: 'on',
  campaignId: 'c1',
  port: 8130,
  urls: ['http://192.168.1.23:8130'],
  startedAt: seen,
  anyConnected: true,
  connections: 2,
  devices: [
    {
      deviceId: 'd1',
      label: 'Sam’s phone',
      online: true,
      lastSeen: seen,
      claims: [{ kind: 'pc', id: 'lamplighter', name: 'Lamplighter' }],
    },
    { deviceId: 'd2', label: '', online: true, lastSeen: seen, claims: [] },
    { deviceId: 'd3', label: 'Old tablet', online: false, lastSeen: seen, claims: [] },
  ],
};

function openCampaign(id = 'c1') {
  useCampaignStore.setState({
    current: { campaign: { id, slug: 'g', name: 'Copper Ward', settings: {} } } as never,
  });
}

describe('Give to…', () => {
  beforeEach(() => {
    openCampaign();
    useTableStore.setState({ status: ON, error: null });
  });

  it('lists only the devices online, and marks the one that has the character', () => {
    render(<GiveTo kind="pc" id="lamplighter" name="Lamplighter" variant="button" />);
    fireEvent.click(screen.getByRole('button', { name: 'Give to…' }));
    const dialog = screen.getByRole('dialog', { name: 'Give Lamplighter to a player' });
    const list = within(dialog).getByRole('list', { name: 'Devices online' });
    const buttons = within(list).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['Sam’s phone (has it)', 'Unnamed device']);
    expect(buttons[0]).toBeDisabled();
    expect(buttons[1]).toBeEnabled();
    expect(within(dialog).queryByText(/Old tablet/)).toBeNull();
  });

  it('gives the character to the chosen device and closes', async () => {
    render(<GiveTo kind="pc" id="lamplighter" name="Lamplighter" variant="button" />);
    fireEvent.click(screen.getByRole('button', { name: 'Give to…' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Unnamed device' }));
    });
    expect(window.trifold.table.give).toHaveBeenCalledWith({ kind: 'pc', id: 'lamplighter' }, 'd2');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('gives an NPC that no one holds to any device online', async () => {
    render(<GiveTo kind="npc" id="ward-captain" name="Copper Ward captain" variant="icon" />);
    const trigger = screen.getByRole('button', { name: 'Give Copper Ward captain to a player' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(trigger).toHaveClass('on');
    const phone = screen.getByRole('button', { name: 'Sam’s phone' });
    expect(phone).toBeEnabled();
    await act(async () => {
      fireEvent.click(phone);
    });
    expect(window.trifold.table.give).toHaveBeenCalledWith(
      { kind: 'npc', id: 'ward-captain' },
      'd1',
    );
  });

  it('closes on Escape without giving', () => {
    render(<GiveTo kind="pc" id="lamplighter" name="Lamplighter" variant="button" />);
    fireEvent.click(screen.getByRole('button', { name: 'Give to…' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.trifold.table.give).not.toHaveBeenCalled();
  });

  it('shows nothing while the table is off', () => {
    useTableStore.setState({ status: TABLE_OFF });
    const { container } = render(
      <GiveTo kind="pc" id="lamplighter" name="Lamplighter" variant="button" />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing when the table serves another campaign', () => {
    openCampaign('c2');
    const { container } = render(
      <GiveTo kind="pc" id="lamplighter" name="Lamplighter" variant="button" />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing when no device is online', () => {
    useTableStore.setState({
      status: { ...ON, devices: ON.devices.map((d) => ({ ...d, online: false })) },
    });
    const { container } = render(
      <GiveTo kind="pc" id="lamplighter" name="Lamplighter" variant="button" />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing for a creature not saved yet (no id)', () => {
    const { container } = render(<GiveTo kind="npc" id="" name="New NPC" variant="button" />);
    expect(container).toBeEmptyDOMElement();
  });
});
