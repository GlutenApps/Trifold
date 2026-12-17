import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreatureView } from '@trifold/api';
import type { Connection } from '../playerUi/connection';
import { fitTablePicture } from '../playerUi/picture';
import { CharacterEdit, SAVE_WAIT_MS, SAVED_SHOWN_MS } from './CharacterEdit';

vi.mock('../playerUi/picture', () => ({ fitTablePicture: vi.fn() }));
const fit = vi.mocked(fitTablePicture);

const brannoc = { kind: 'pc', id: 'brannoc', name: 'Brannoc Hale' } as CreatureView;
const fitted = { type: 'image/webp' as const, data: 'UklGRg==' };

function setup(over: Partial<Connection> = {}) {
  const conn = {
    link: 'open',
    error: null,
    clearError: vi.fn(),
    send: vi.fn(),
    ...over,
  } as unknown as Connection;
  const view = render(<CharacterEdit creature={brannoc} conn={conn} />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit Brannoc Hale’s name and picture' }));
  /** The table's view changed, or the link said something. */
  const update = (creature: Partial<CreatureView>, link: Partial<Connection> = {}) =>
    view.rerender(
      <CharacterEdit creature={{ ...brannoc, ...creature }} conn={{ ...conn, ...link }} />,
    );
  return { send: vi.mocked(conn.send), update };
}

const nameBox = () => screen.getByRole('textbox', { name: 'Name' });
const save = () => screen.getByRole('button', { name: 'Save' });
const status = () => screen.queryByTestId('pc-edit-status');
const choose = async () => {
  const input = screen.getByLabelText('Add a picture');
  await act(async () => {
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'me.jpg', { type: 'image/jpeg' })] },
    });
  });
};
const rename = (to: string) => {
  fireEvent.change(nameBox(), { target: { value: to } });
  fireEvent.click(save());
};

describe('the character’s name and picture from the phone (ADR 0102)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fit.mockResolvedValue(fitted);
  });
  afterEach(() => vi.useRealTimers());

  it('opens with Edit, and saves nothing until something changed', () => {
    const { send } = setup();
    expect(nameBox()).toHaveValue('Brannoc Hale');
    expect(save()).toBeDisabled();
    fireEvent.change(nameBox(), { target: { value: '   ' } });
    expect(save()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('sends a new name as a rename, trimmed', () => {
    const { send } = setup();
    rename(' Brannoc the Bold ');
    expect(send).toHaveBeenCalledWith({
      type: 'intent',
      creatureKind: 'pc',
      creatureId: 'brannoc',
      intent: { kind: 'rename', name: 'Brannoc the Bold' },
      clientId: expect.any(String),
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
  });

  it('shows a chosen picture, fitted, and sends it with Save', async () => {
    const { send } = setup();
    await choose();
    expect(fit).toHaveBeenCalledWith(expect.any(File));
    expect(document.querySelector('.pc-edit img')).toHaveAttribute(
      'src',
      'data:image/webp;base64,UklGRg==',
    );
    fireEvent.click(save());
    expect(send).toHaveBeenCalledWith({
      type: 'picture',
      creatureId: 'brannoc',
      picture: fitted,
      clientId: expect.any(String),
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('says so when a picture can’t be used, and sends none', async () => {
    fit.mockResolvedValue(null);
    const { send } = setup();
    await choose();
    expect(screen.getByRole('alert')).toHaveTextContent('That picture can’t be used.');
    expect(save()).toBeDisabled();
    expect(send).not.toHaveBeenCalled();
  });

  it('waits for a live link to save', () => {
    const { send } = setup({ link: 'reconnecting' });
    fireEvent.change(nameBox(), { target: { value: 'Brannoc the Bold' } });
    expect(save()).toBeDisabled();
    expect(screen.getByText(/Not connected to your GM’s table/)).toBeVisible();
    expect(send).not.toHaveBeenCalled();
  });

  it('shows a new name as saving until the table shows it, then Saved for a moment', () => {
    vi.useFakeTimers();
    const { update } = setup();
    rename('Brannoc the Bold');
    expect(screen.getByText('Brannoc the Bold')).toBeVisible();
    expect(status()).toHaveTextContent('Saving…');
    expect(screen.getByRole('button', { name: /^Edit/ })).toBeDisabled();
    update({ name: 'Brannoc the Bold' });
    expect(status()).toHaveTextContent('Saved.');
    expect(screen.getByRole('button', { name: /^Edit/ })).toBeEnabled();
    act(() => void vi.advanceTimersByTime(SAVED_SHOWN_MS));
    expect(status()).toBeNull();
  });

  it('keeps a new picture saving until the table shows another one', async () => {
    const { update } = setup();
    await choose();
    fireEvent.click(save());
    expect(document.querySelector('.pc-edit-row img')).toHaveAttribute(
      'src',
      'data:image/webp;base64,UklGRg==',
    );
    expect(status()).toHaveTextContent('Saving…');
    update({ portraitUrl: '/c/pc/brannoc/portrait?v=2' });
    expect(status()).toHaveTextContent('Saved.');
  });

  it('says it wasn’t saved when the table refuses it, or never shows it', () => {
    vi.useFakeTimers();
    const { update } = setup();
    rename('Brannoc the Bold');
    update({}, { error: 'That character isn’t yours on this device.' });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Not saved: That character isn’t yours on this device.',
    );
    expect(screen.getByText('Brannoc Hale')).toBeVisible();

    update({}, { error: null });
    fireEvent.click(screen.getByRole('button', { name: /^Edit/ }));
    rename('Brannoc the Bold');
    act(() => void vi.advanceTimersByTime(SAVE_WAIT_MS));
    expect(screen.getByRole('alert')).toHaveTextContent('your GM’s table didn’t take it');
  });

  it('believes only a refusal of its own Save from a table that names it (player-ui-web#8)', () => {
    const { send, update } = setup({ confirmsEdits: true, refused: null });
    rename('Brannoc the Bold');
    const { clientId } = send.mock.calls[0]![0] as { clientId: string };
    // Another refusal, of a roll tapped meanwhile: still saving.
    update(
      {},
      {
        confirmsEdits: true,
        error: 'That is a lot of rolls at once.',
        refused: { clientId: 'other', message: 'That is a lot of rolls at once.' },
      },
    );
    expect(status()).toHaveTextContent('Saving');
    update(
      {},
      {
        confirmsEdits: true,
        refused: { clientId, message: 'That is a lot of renames at once. Wait a moment.' },
      },
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Not saved: That is a lot of renames');
  });
});
