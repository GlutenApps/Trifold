import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TableConversation } from '@trifold/rules';
import type { Connection } from '../playerUi/connection';
import type { MessagesProps } from '../playerUi/Messages';
import type * as MessagesModule from '../playerUi/Messages';
import { PhoneMessages, usePhoneUnread } from './PhoneMessages';

// The tool itself is tested in Messages.test.tsx; here, what the phone wires each of its props to.
let shown: MessagesProps | null = null;
vi.mock('../playerUi/Messages', async (actual) => ({
  ...(await actual<typeof MessagesModule>()),
  Messages: (props: MessagesProps) => {
    shown = props;
    return null;
  },
}));

const direct: TableConversation = {
  id: 'd1',
  kind: 'direct',
  members: ['brannoc'],
  startedBy: 'gm',
  createdAt: '2026-12-13T09:00:00.000Z',
  messages: [{ id: '01', at: '2026-12-13T09:00:01.000Z', from: 'gm', text: 'The bridge creaks.' }],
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

function phone(over: Partial<Connection> = {}) {
  return {
    link: 'open',
    talk: { list: [direct, group], party: [{ id: 'brannoc', name: 'Brannoc' }] },
    send: vi.fn(),
    markRead: vi.fn(),
    sendMessage: vi.fn(() => Promise.resolve()),
    ...over,
  } as unknown as Connection;
}

function props(): MessagesProps {
  if (!shown) throw new Error('Messages was not drawn');
  return shown;
}

beforeEach(() => {
  shown = null;
});

describe('the phone’s Messages tool (ADR 0103)', () => {
  it('waits for the table’s conversations before drawing any', () => {
    render(<PhoneMessages conn={phone({ talk: null })} pcIds={['brannoc']} />);
    expect(screen.getByText('Loading messages…')).toBeInTheDocument();
    expect(shown).toBeNull();
  });

  it('reads as the PCs the phone holds, and says when the link is down', () => {
    const { rerender } = render(<PhoneMessages conn={phone()} pcIds={['brannoc']} />);
    expect(props().readers).toEqual(['brannoc']);
    expect(props().offline).toBeNull();
    expect(props().rolls).toBe(true);
    expect(props().pictureUrl('d1', direct.messages[0]!, 0)).toContain('d1');

    rerender(<PhoneMessages conn={phone({ link: 'reconnecting' })} pcIds={['brannoc']} />);
    expect(props().offline).toBe('Reconnecting to your GM’s table…');
  });

  it('sends a message through the table’s confirmed send', async () => {
    const conn = phone();
    render(<PhoneMessages conn={conn} pcIds={['brannoc']} />);
    await props().send({ as: 'brannoc', conversationId: 'd1', text: 'On my way' });
    expect(conn.sendMessage).toHaveBeenCalledWith({
      type: 'messageSend',
      as: 'brannoc',
      conversationId: 'd1',
      text: 'On my way',
    });
  });

  it('marks a conversation read only while the link is open', () => {
    const open = phone();
    render(<PhoneMessages conn={open} pcIds={['brannoc']} />);
    props().read('d1', 'brannoc', '01');
    expect(open.markRead).toHaveBeenCalledWith('d1', 'brannoc', '01');

    const down = phone({ link: 'reconnecting' });
    render(<PhoneMessages conn={down} pcIds={['brannoc']} />);
    props().read('d1', 'brannoc', '01');
    expect(down.markRead).not.toHaveBeenCalled();
  });

  it('starts a group, with a title only when one was given', () => {
    const conn = phone();
    render(<PhoneMessages conn={conn} pcIds={['brannoc']} />);
    props().start({ as: 'brannoc', members: ['brannoc', 'wren'], title: '', text: 'Plan?' });
    props().start({ as: 'brannoc', members: ['brannoc', 'wren'], title: 'The heist', text: '' });
    expect(conn.sendMessage).toHaveBeenNthCalledWith(1, {
      type: 'conversationStart',
      as: 'brannoc',
      members: ['brannoc', 'wren'],
      text: 'Plan?',
    });
    expect(conn.sendMessage).toHaveBeenNthCalledWith(2, {
      type: 'conversationStart',
      as: 'brannoc',
      members: ['brannoc', 'wren'],
      text: '',
      title: 'The heist',
    });
  });

  it('adds to a group only as the PC that started it', () => {
    const conn = phone();
    render(<PhoneMessages conn={conn} pcIds={['brannoc']} />);
    props().edit?.('g1', { members: ['brannoc', 'wren', 'tamsin'] });
    expect(conn.sendMessage).toHaveBeenCalledWith({
      type: 'conversationAdd',
      as: 'brannoc',
      conversationId: 'g1',
      members: ['brannoc', 'wren', 'tamsin'],
    });

    // The GM started d1, and a phone that does not hold Brannoc started nothing.
    vi.mocked(conn.sendMessage).mockClear();
    props().edit?.('d1', { members: ['brannoc', 'wren'] });
    render(<PhoneMessages conn={conn} pcIds={['wren']} />);
    props().edit?.('g1', { members: ['brannoc', 'wren', 'tamsin'] });
    expect(conn.sendMessage).not.toHaveBeenCalled();
  });

  it('asks for older messages and takes an item, each as one table message', () => {
    const conn = phone();
    render(<PhoneMessages conn={conn} pcIds={['brannoc']} />);
    props().more('d1', '01');
    props().handItem?.('d1', '01', 'brannoc', 'take');
    expect(conn.send).toHaveBeenCalledWith({
      type: 'messageHistory',
      conversationId: 'd1',
      before: '01',
    });
    expect(conn.sendMessage).toHaveBeenCalledWith({
      type: 'messageItem',
      as: 'brannoc',
      conversationId: 'd1',
      messageId: '01',
      action: 'take',
    });
  });

  it('counts unread messages for the PCs held, and none before the table has sent any', () => {
    expect(usePhoneUnread(phone(), ['brannoc'])).toBe(1);
    expect(usePhoneUnread(phone(), ['wren'])).toBe(0);
    expect(usePhoneUnread(phone({ talk: null }), ['brannoc'])).toBe(0);
  });
});
