import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientView, JoinedSummary } from '@trifold/api';
import type { Character } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { useJoinedStore } from '../../stores/joinedStore';
import type { Connection } from '../../../playerUi/connection';
import { fitTablePicture } from '../../../playerUi/picture';
import { usePictureSync } from './pictureSync';

vi.mock('../../../playerUi/picture', () => ({ fitTablePicture: vi.fn() }));
const fit = vi.mocked(fitTablePicture);

const fitted = { type: 'image/webp' as const, data: 'UklGRg==' };

const character = (portrait?: string) =>
  ({ id: 'K1', name: 'Pip', kind: 'external', ...(portrait ? { portrait } : {}) }) as Character;

const joined = (pictureSent?: string, leaving = false) =>
  ({
    campaignId: 'c1',
    sheets: [
      {
        pcId: 'p1',
        characterId: 'K1',
        synced: null,
        ...(pictureSent ? { pictureSent } : {}),
        ...(leaving ? { leaving } : {}),
      },
    ],
  }) as unknown as JoinedSummary;

const conn = (o: Partial<Connection> = {}): Connection =>
  ({
    link: 'open',
    view: { mine: [{ kind: 'pc', id: 'p1', name: 'Pip' }] } as unknown as ClientView,
    takesPictures: true,
    messages: false,
    talk: null,
    seedTalk: () => undefined,
    markRead: () => undefined,
    ...o,
  }) as unknown as Connection;

/** Lets the fetch, the fitting and the note of what was sent finish. */
const settle = () => act(async () => new Promise((r) => setTimeout(r, 0)));

describe('a player’s character picture sent to the table (ADR 0101)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fit.mockResolvedValue(fitted);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, blob: async () => new Blob(['x']) })),
    );
    useCharacterStore.setState({
      characters: [character('characters/portraits/A.png')],
      loaded: true,
    });
    useJoinedStore.setState({ current: joined() });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('sends a paired character’s picture for its PC and notes it sent', async () => {
    const c = conn();
    renderHook(() => usePictureSync(c));
    await settle();
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('characters/portraits/A.png'));
    expect(window.trifold.joined.send).toHaveBeenCalledWith('c1', {
      type: 'picture',
      creatureId: 'p1',
      picture: fitted,
    });
    expect(window.trifold.joined.pictureSent).toHaveBeenCalledWith(
      'c1',
      'p1',
      'K1',
      'characters/portraits/A.png',
    );
  });

  it('sends nothing for a picture already sent, a character with none, or one leaving', async () => {
    useJoinedStore.setState({ current: joined('characters/portraits/A.png') });
    const c = conn();
    const { rerender } = renderHook(() => usePictureSync(c));
    await settle();
    act(() => useCharacterStore.setState({ characters: [character()] }));
    rerender();
    act(() => {
      useCharacterStore.setState({ characters: [character('characters/portraits/B.png')] });
      useJoinedStore.setState({ current: joined(undefined, true) });
    });
    rerender();
    await settle();
    expect(window.trifold.joined.send).not.toHaveBeenCalled();
  });

  it('waits for an open link to a table that takes pictures', async () => {
    const older = conn({ takesPictures: false });
    renderHook(() => usePictureSync(older));
    const away = conn({ link: 'reconnecting' });
    renderHook(() => usePictureSync(away));
    await settle();
    expect(window.trifold.joined.send).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('notes a picture sent only when it went, and sends it again at the next connection', async () => {
    // The link dropped while the picture was being fitted.
    vi.mocked(window.trifold.joined.send).mockResolvedValueOnce(false);
    const { rerender } = renderHook(({ c }) => usePictureSync(c), { initialProps: { c: conn() } });
    await settle();
    expect(window.trifold.joined.send).toHaveBeenCalledTimes(1);
    expect(window.trifold.joined.pictureSent).not.toHaveBeenCalled();
    rerender({ c: conn({ link: 'reconnecting' }) });
    rerender({ c: conn() });
    await settle();
    expect(window.trifold.joined.send).toHaveBeenCalledTimes(2);
    expect(window.trifold.joined.pictureSent).toHaveBeenCalledTimes(1);
  });

  it('does not try again a picture that could not be fitted, but tries a new one', async () => {
    fit.mockResolvedValue(null);
    const c = conn();
    const { rerender } = renderHook(() => usePictureSync(c));
    await settle();
    act(() => useJoinedStore.setState({ current: joined() }));
    rerender();
    await settle();
    expect(fit).toHaveBeenCalledTimes(1);
    expect(window.trifold.joined.send).not.toHaveBeenCalled();

    fit.mockResolvedValue(fitted);
    act(() =>
      useCharacterStore.setState({ characters: [character('characters/portraits/B.png')] }),
    );
    rerender();
    await settle();
    expect(window.trifold.joined.send).toHaveBeenCalledTimes(1);
  });
});
