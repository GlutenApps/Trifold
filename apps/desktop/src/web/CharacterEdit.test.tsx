import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreatureView } from '@trifold/api';
import type { Connection } from '../playerUi/connection';
import { fitTablePicture } from '../playerUi/picture';
import { CharacterEdit } from './CharacterEdit';

vi.mock('../playerUi/picture', () => ({ fitTablePicture: vi.fn() }));
const fit = vi.mocked(fitTablePicture);

const brannoc = { kind: 'pc', id: 'brannoc', name: 'Brannoc Hale' } as CreatureView;
const fitted = { type: 'image/webp' as const, data: 'UklGRg==' };

function setup() {
  const send = vi.fn();
  render(<CharacterEdit creature={brannoc} conn={{ send } as unknown as Connection} />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit Brannoc Hale’s name and picture' }));
  return send;
}

const nameBox = () => screen.getByRole('textbox', { name: 'Name' });
const save = () => screen.getByRole('button', { name: 'Save' });
const choose = async () => {
  const input = screen.getByLabelText('Add a picture');
  await act(async () => {
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'me.jpg', { type: 'image/jpeg' })] },
    });
  });
};

describe('the character’s name and picture from the phone (ADR 0102)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fit.mockResolvedValue(fitted);
  });

  it('opens with Edit, and saves nothing until something changed', () => {
    const send = setup();
    expect(nameBox()).toHaveValue('Brannoc Hale');
    expect(save()).toBeDisabled();
    fireEvent.change(nameBox(), { target: { value: '   ' } });
    expect(save()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('sends a new name as a rename, trimmed', () => {
    const send = setup();
    fireEvent.change(nameBox(), { target: { value: ' Brannoc the Bold ' } });
    fireEvent.click(save());
    expect(send).toHaveBeenCalledWith({
      type: 'intent',
      creatureKind: 'pc',
      creatureId: 'brannoc',
      intent: { kind: 'rename', name: 'Brannoc the Bold' },
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
  });

  it('shows a chosen picture, fitted, and sends it with Save', async () => {
    const send = setup();
    await choose();
    expect(fit).toHaveBeenCalledWith(expect.any(File));
    expect(document.querySelector('.pc-edit img')).toHaveAttribute(
      'src',
      'data:image/webp;base64,UklGRg==',
    );
    fireEvent.click(save());
    expect(send).toHaveBeenCalledWith({ type: 'picture', creatureId: 'brannoc', picture: fitted });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('says so when a picture can’t be used, and sends none', async () => {
    fit.mockResolvedValue(null);
    const send = setup();
    await choose();
    expect(screen.getByRole('alert')).toHaveTextContent('That picture can’t be used.');
    expect(save()).toBeDisabled();
    expect(send).not.toHaveBeenCalled();
  });
});
