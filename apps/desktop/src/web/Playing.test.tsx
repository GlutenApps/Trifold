import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ClientView, CreatureView } from '@trifold/api';
import type { Connection } from '../playerUi/connection';
import { Playing } from './Playing';
import type { Layout } from './useLayout';

const brannoc = {
  kind: 'pc',
  id: 'brannoc',
  name: 'Brannoc Hale',
  hp: { current: 20, max: 30, temp: 0 },
  ac: 15,
  conditions: [],
  editable: { hp: true, maxHp: true, ac: true, conditions: true },
  inFight: false,
  movementLocked: false,
} as unknown as CreatureView;

const view: ClientView = {
  campaignName: 'Sunken Keep',
  live: true,
  mine: [brannoc],
  picker: [],
  map: null,
  reclaimMode: 'open',
};

const conn = {
  link: 'open',
  view,
  error: null,
  clearError: vi.fn(),
  send: vi.fn(),
  messages: false,
  talk: null,
  addsCharacters: true,
  takesPictures: true,
  markRead: vi.fn(),
  sendMessage: vi.fn(),
} as unknown as Connection;

describe('the phone page’s tools', () => {
  const at = (layout: Layout, over: Partial<Connection> = {}) => (
    <Playing view={view} conn={{ ...conn, ...over } as Connection} layout={layout} header={null} />
  );
  const tab = (name: string) => screen.queryByRole('button', { name });

  it('opens a tool on a phone and closes it at a second tap', () => {
    render(at('phonePortrait'));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(tab('Conditions')!);
    expect(screen.getByRole('dialog', { name: 'Conditions' })).toBeInTheDocument();
    fireEvent.click(tab('Conditions')!);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('always shows one tool on a wide page: a second tap leaves it open', () => {
    render(at('wide'));
    expect(screen.getByRole('region', { name: 'Health' })).toBeInTheDocument();
    fireEvent.click(tab('Conditions')!);
    fireEvent.click(tab('Conditions')!);
    expect(screen.getByRole('region', { name: 'Conditions' })).toBeInTheDocument();
  });

  it('offers Messages only for a PC at a table that keeps messages', () => {
    const page = render(at('wide'));
    expect(tab('Messages')).toBeNull();
    page.rerender(at('wide', { messages: true }));
    expect(tab('Messages')).not.toBeNull();
    const companionOnly = { ...view, mine: [{ ...brannoc, kind: 'summon' } as CreatureView] };
    page.rerender(
      <Playing
        view={companionOnly}
        conn={{ ...conn, messages: true } as Connection}
        layout="wide"
        header={null}
      />,
    );
    expect(tab('Messages')).toBeNull();
  });

  it('closes Messages when the table stops offering them: back to Health, or shut on a phone', () => {
    const wide = render(at('wide', { messages: true }));
    fireEvent.click(tab('Messages')!);
    expect(screen.getByRole('region', { name: 'Messages' })).toBeInTheDocument();
    wide.rerender(at('wide', { messages: false }));
    expect(screen.getByRole('region', { name: 'Health' })).toBeInTheDocument();
    wide.unmount();

    const portrait = render(at('phonePortrait', { messages: true }));
    fireEvent.click(tab('Messages')!);
    expect(screen.getByRole('dialog', { name: 'Messages' })).toBeInTheDocument();
    portrait.rerender(at('phonePortrait', { messages: false }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the phone page turned between layouts', () => {
  it('keeps the open tool as it was: the Edit form and what was typed in it', () => {
    const at = (layout: Layout) => (
      <Playing view={view} conn={conn} layout={layout} header={null} />
    );
    const page = render(at('wide'));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Brannoc Hale’s name and picture' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), {
      target: { value: 'Brannoc the Bold' },
    });

    // Turned to landscape on a phone: the tool moves into the panel beside the rail.
    page.rerender(at('phoneLandscape'));
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Brannoc the Bold');
    expect(screen.getByRole('region', { name: 'Health' })).toContainElement(
      screen.getByRole('textbox', { name: 'Name' }),
    );

    page.rerender(at('phonePortrait'));
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Brannoc the Bold');
    expect(screen.getByRole('dialog', { name: 'Health' })).toContainElement(
      screen.getByRole('textbox', { name: 'Name' }),
    );
  });
});
