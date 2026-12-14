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
