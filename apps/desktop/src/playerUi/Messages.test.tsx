import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TableConversation } from '@trifold/rules';
import { Messages, type MessagesProps } from './Messages';

const party = [
  { id: 'brannoc', name: 'Brannoc' },
  { id: 'wren', name: 'Wren' },
];

const direct: TableConversation = {
  id: 'd1',
  kind: 'direct',
  members: ['brannoc'],
  startedBy: 'gm',
  createdAt: '2026-12-13T09:00:00.000Z',
  messages: [
    { id: '01', at: '2026-12-13T09:00:01.000Z', from: 'gm', text: 'The bridge creaks.' },
    { id: '02', at: '2026-12-13T09:00:02.000Z', from: 'gm', text: 'Roll for it.' },
  ],
  more: false,
  read: {},
};

const group: TableConversation = {
  id: 'g1',
  kind: 'group',
  members: ['brannoc', 'wren'],
  startedBy: 'brannoc',
  createdAt: '2026-12-13T08:00:00.000Z',
  messages: [],
  more: false,
  read: {},
};

function renderMessages(over: Partial<MessagesProps> = {}) {
  const props: MessagesProps = {
    list: [direct, group],
    party,
    readers: ['brannoc'],
    offline: null,
    send: vi.fn(),
    start: vi.fn(),
    edit: vi.fn(),
    read: vi.fn(),
    more: vi.fn(),
    pictureUrl: (conversationId, m) => `/m/${conversationId}/${m.id}`,
    variant: 'console',
    ...over,
  };
  render(<Messages {...props} />);
  return props;
}

describe('Messages (ADR 0103)', () => {
  it('lists a player’s conversations, newest first, with unread counts and names as they see them', () => {
    renderMessages();
    const rows = within(screen.getByRole('list', { name: 'Conversations' })).getAllByRole(
      'listitem',
    );
    expect(rows.map((r) => r.querySelector('.talk-row-name')?.textContent)).toEqual([
      'Your GM',
      'Wren and the GM',
    ]);
    expect(within(rows[0]!).getByLabelText('2 unread')).toBeTruthy();
  });

  it('opens a thread, marks it read, and sends from the composer', () => {
    const props = renderMessages();
    fireEvent.click(screen.getByText('Your GM'));
    expect(screen.getByText('Roll for it.')).toBeTruthy();
    expect(props.read).toHaveBeenCalledWith('d1', 'brannoc', '02');
    const box = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.change(box, { target: { value: 'Rolling now' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(props.send).toHaveBeenCalledWith({
      conversationId: 'd1',
      as: 'brannoc',
      text: 'Rolling now',
    });
    expect((box as HTMLTextAreaElement).value).toBe('');
  });

  it('shows a message’s picture, and sends one with or without text', async () => {
    const withPicture: TableConversation = {
      ...direct,
      messages: [
        ...direct.messages,
        { id: '03', at: '2026-12-13T09:00:03.000Z', from: 'gm', attachment: { kind: 'picture' } },
      ],
    };
    const ready = {
      preview: 'data:image/png;base64,AAAA',
      table: { type: 'image/png' as const, data: 'AAAA' },
    };
    const preparePicture = vi.fn(async () => ready);
    const props = renderMessages({ list: [withPicture], preparePicture });
    expect(screen.getByText('GM: Picture')).toBeTruthy();
    fireEvent.click(screen.getByText('Your GM'));
    const img = screen.getByRole('img', { name: 'Picture from GM' });
    expect(img.getAttribute('src')).toBe('/m/d1/03');
    const file = new File([new Uint8Array([1])], 'map.png', { type: 'image/png' });
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } });
    await screen.findByRole('img', { name: 'Picture to send' });
    expect(preparePicture).toHaveBeenCalledWith(file);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(props.send).toHaveBeenCalledWith({
      conversationId: 'd1',
      as: 'brannoc',
      text: '',
      picture: ready,
    });
    expect(screen.queryByRole('img', { name: 'Picture to send' })).toBeNull();
  });

  it('gives a PC with no conversation yet a row to write to their GM from', () => {
    const props = renderMessages({ list: [] });
    fireEvent.click(screen.getByText('Write to your GM'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), {
      target: { value: 'Hello' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(props.send).toHaveBeenCalledWith({ as: 'brannoc', text: 'Hello' });
  });

  it('starts a group as a player, who needs a first message', () => {
    const props = renderMessages();
    fireEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    // The player's own PC is not offered: they are always in it.
    expect(screen.queryByRole('checkbox', { name: 'Brannoc' })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Wren' }));
    const start = screen.getByRole('button', { name: 'Start' }) as HTMLButtonElement;
    expect(start.disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: 'First message' }), {
      target: { value: 'Plan?' },
    });
    fireEvent.click(start);
    expect(props.start).toHaveBeenCalledWith({
      as: 'brannoc',
      members: ['wren'],
      title: '',
      text: 'Plan?',
    });
  });

  it('shows the GM every conversation by its PCs, and keeps the composer shut while offline', () => {
    renderMessages({ readers: ['gm'], offline: 'Not at the table: messages are read-only.' });
    expect(screen.getByText('Brannoc')).toBeTruthy();
    expect(screen.getByText('Brannoc and Wren')).toBeTruthy();
    fireEvent.click(screen.getByText('Brannoc'));
    const box = screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
    expect(box.disabled).toBe(true);
  });

  it('lets the player who started a group add to it, keeping its members ticked', () => {
    const props = renderMessages({
      party: [...party, { id: 'pip', name: 'Pip' }],
    });
    fireEvent.click(screen.getByText('Wren and the GM'));
    fireEvent.click(screen.getByRole('button', { name: 'Add people' }));
    expect((screen.getByRole('checkbox', { name: 'Wren' }) as HTMLInputElement).disabled).toBe(
      true,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pip' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(props.edit).toHaveBeenCalledWith('g1', { members: ['pip'] });
  });
});
