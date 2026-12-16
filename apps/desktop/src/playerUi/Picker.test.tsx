import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ClientView } from '@trifold/api';
import type { Connection } from './connection';
import { Picker } from './Picker';

/** Pick your character: what a claim does when the link drops under it. */
const view = {
  picker: [{ kind: 'pc', id: 'p1', name: 'Thora', inUse: false, holderOnline: false }],
  reclaimMode: 'open',
} as unknown as ClientView;

const connection = (
  link: Connection['link'],
  send = vi.fn(),
  error: string | null = null,
): Connection => ({
  link,
  view,
  error,
  clearError: vi.fn(),
  waiting: null,
  released: null,
  clearReleased: vi.fn(),
  dragEnded: null,
  sheetAnswer: null,
  addsCharacters: false,
  takesPictures: false,
  messages: false,
  tableVersion: null,
  confirmsEdits: false,
  refused: null,
  talk: null,
  seedTalk: () => undefined,
  markRead: () => undefined,
  send,
  sendMessage: vi.fn(async () => undefined),
});

describe('Picker', () => {
  it('lets a character be picked again after the link dropped on a claim', async () => {
    const user = userEvent.setup();
    const send = vi.fn();
    const { rerender } = render(
      <Picker view={view} conn={connection('open', send)} deviceName="Sam" />,
    );
    await user.click(screen.getByRole('button', { name: /Thora/ }));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'claim', creatureId: 'p1' }));
    // Waiting for the answer: no second pick.
    expect(screen.getByRole('button', { name: /Thora/ })).toBeDisabled();

    // The claim was lost with the link; no answer and no error will come for it.
    rerender(<Picker view={view} conn={connection('connecting', send)} deviceName="Sam" />);
    rerender(<Picker view={view} conn={connection('open', send)} deviceName="Sam" />);
    expect(screen.getByRole('button', { name: /Thora/ })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: /Thora/ }));
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('is the page’s main under an h1 on its own page, and a plain block under an h2 in a panel', () => {
    const page = render(<Picker view={view} conn={connection('open', vi.fn())} />);
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Pick your character' })).toBeVisible();
    page.unmount();

    render(<Picker view={view} conn={connection('open', vi.fn())} deviceName="Sam" host="panel" />);
    expect(screen.queryByRole('main')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Pick your character' })).toBeVisible();
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
  });
});

/** The steps between a tap and a claim: a PIN to choose or type, a takeover to confirm. */
describe('Picker: PIN and takeover', () => {
  const entry = (extra: Record<string, unknown> = {}) => ({
    kind: 'pc',
    id: 'p1',
    name: 'Thora',
    inUse: false,
    holderOnline: false,
    ...extra,
  });
  const viewOf = (reclaimMode: string, extra: Record<string, unknown> = {}) =>
    ({ picker: [entry(extra)], reclaimMode }) as unknown as ClientView;
  const claim = (extra: Record<string, unknown> = {}) => ({
    type: 'claim',
    creatureKind: 'pc',
    creatureId: 'p1',
    label: 'Sam',
    ...extra,
  });

  it('asks a free character’s player to choose a 4-digit PIN in PIN mode', async () => {
    const user = userEvent.setup();
    const send = vi.fn();
    render(<Picker view={viewOf('pin')} conn={connection('open', send)} deviceName="Sam" />);
    await user.click(screen.getByRole('button', { name: /Thora/ }));
    expect(send).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        'Choose a 4-digit PIN for Thora. You’ll need it to get them back on another device.',
      ),
    ).toBeVisible();
    const set = screen.getByRole('button', { name: 'Set PIN' });
    expect(set).toBeDisabled();
    // Only digits are kept, and no more than four.
    const field = screen.getByRole('textbox', { name: 'PIN' });
    await user.type(field, '1a2-3');
    expect(field).toHaveValue('123');
    expect(set).toBeDisabled();
    await user.type(field, '45');
    expect(field).toHaveValue('1234');
    await user.click(set);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(claim({ pin: '1234' }));
    // Waiting for the answer: no second send.
    expect(set).toBeDisabled();
  });

  it('goes back to the list on Cancel, and starts the PIN empty the next time', async () => {
    const user = userEvent.setup();
    const send = vi.fn();
    render(<Picker view={viewOf('pin')} conn={connection('open', send)} deviceName="Sam" />);
    await user.click(screen.getByRole('button', { name: /Thora/ }));
    await user.type(screen.getByRole('textbox', { name: 'PIN' }), '12');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('heading', { name: 'Pick your character' })).toBeVisible();
    expect(send).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /Thora/ }));
    expect(screen.getByRole('textbox', { name: 'PIN' })).toHaveValue('');
  });

  it('asks for the PIN of a character whose device is offline, and sends it', async () => {
    const user = userEvent.setup();
    const send = vi.fn();
    const v = viewOf('pin', { inUse: true });
    render(<Picker view={v} conn={connection('open', send)} deviceName="Sam" />);
    expect(screen.getByRole('button', { name: /Thora/ })).toHaveTextContent('In use');
    await user.click(screen.getByRole('button', { name: /Thora/ }));
    expect(screen.getByText('Enter Thora’s PIN.')).toBeVisible();
    await user.type(screen.getByRole('textbox', { name: 'PIN' }), '0420{Enter}');
    expect(send).toHaveBeenCalledWith(claim({ pin: '0420' }));
  });

  it('asks again when the server refuses the PIN, with what was typed still there', async () => {
    const user = userEvent.setup();
    const send = vi.fn();
    const v = viewOf('pin', { inUse: true });
    const { rerender } = render(
      <Picker view={v} conn={connection('open', send)} deviceName="Sam" />,
    );
    await user.click(screen.getByRole('button', { name: /Thora/ }));
    await user.type(screen.getByRole('textbox', { name: 'PIN' }), '0420');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    rerender(
      <Picker
        view={v}
        conn={connection('open', send, 'That PIN is not right.')}
        deviceName="Sam"
      />,
    );
    expect(screen.getByText('Enter Thora’s PIN.')).toBeVisible();
    expect(screen.getByRole('textbox', { name: 'PIN' })).toHaveValue('0420');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });

  it('claims a character whose device is offline at once in the open mode', async () => {
    const user = userEvent.setup();
    const send = vi.fn();
    const v = viewOf('open', { inUse: true });
    render(<Picker view={v} conn={connection('open', send)} deviceName="Sam" />);
    await user.click(screen.getByRole('button', { name: /Thora/ }));
    expect(send).toHaveBeenCalledWith(claim());
  });

  it('asks before taking over a character in use on a device that is online', async () => {
    const user = userEvent.setup();
    const send = vi.fn();
    const v = viewOf('open', { inUse: true, holderOnline: true });
    render(<Picker view={v} conn={connection('open', send)} deviceName="Sam" />);
    await user.click(screen.getByRole('button', { name: /Thora/ }));
    expect(screen.getByText('Thora is in use on another device. Take over?')).toBeVisible();
    expect(send).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('heading', { name: 'Pick your character' })).toBeVisible();
    expect(send).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /Thora/ }));
    await user.click(screen.getByRole('button', { name: 'Take over' }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(claim());
    // Back on the list, waiting for the answer.
    expect(screen.getByRole('button', { name: /Thora/ })).toBeDisabled();
  });

  it('asks for the PIN after Take over in PIN mode', async () => {
    const user = userEvent.setup();
    const send = vi.fn();
    const v = viewOf('pin', { inUse: true, holderOnline: true });
    render(<Picker view={v} conn={connection('open', send)} deviceName="Sam" />);
    await user.click(screen.getByRole('button', { name: /Thora/ }));
    await user.click(screen.getByRole('button', { name: 'Take over' }));
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByText('Enter Thora’s PIN.')).toBeVisible();
    await user.type(screen.getByRole('textbox', { name: 'PIN' }), '9911');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(send).toHaveBeenCalledWith(claim({ pin: '9911' }));
  });

  it('cannot take over or send a PIN while the link is down', async () => {
    const user = userEvent.setup();
    const send = vi.fn();
    const v = viewOf('pin', { inUse: true, holderOnline: true });
    const { rerender } = render(
      <Picker view={v} conn={connection('open', send)} deviceName="Sam" />,
    );
    await user.click(screen.getByRole('button', { name: /Thora/ }));
    rerender(<Picker view={v} conn={connection('connecting', send)} deviceName="Sam" />);
    expect(screen.getByRole('button', { name: 'Take over' })).toBeDisabled();
    rerender(<Picker view={v} conn={connection('open', send)} deviceName="Sam" />);
    await user.click(screen.getByRole('button', { name: 'Take over' }));
    await user.type(screen.getByRole('textbox', { name: 'PIN' }), '9911');
    rerender(<Picker view={v} conn={connection('connecting', send)} deviceName="Sam" />);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: 'PIN' }), '{Enter}');
    expect(send).not.toHaveBeenCalled();
  });

  it('waits for the GM when the claim needs their yes, and Cancel takes the ask back', async () => {
    const user = userEvent.setup();
    const send = vi.fn();
    const v = viewOf('approval', { inUse: true });
    render(
      <Picker view={v} conn={{ ...connection('open', send), waiting: 'Thora' }} deviceName="Sam" />,
    );
    expect(screen.getByText('Asked the GM for Thora…')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(send).toHaveBeenCalledWith({ type: 'cancel' });
  });
});
