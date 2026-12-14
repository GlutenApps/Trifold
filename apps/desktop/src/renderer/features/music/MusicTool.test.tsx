import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useMusicStore } from '../../stores/musicStore';
import { MusicTool } from './MusicTool';

describe('MusicTool', () => {
  it('switches Tracks and Playlists with the shared sub-tabs', async () => {
    useMusicStore.setState({
      library: { folders: [], tracks: [] } as never,
      playlists: [],
      source: 'computer',
      load: vi.fn(async () => undefined),
    } as never);
    await act(async () => {
      render(<MusicTool />);
    });
    const tabs = screen.getByRole('tablist', { name: 'Music view' });
    // ADR 0042: the one sub-tab row, not a copy of its own.
    expect(tabs).toHaveClass('subtablist');
    const tracks = within(tabs).getByRole('tab', { name: 'Tracks (0)' });
    expect(tracks).toHaveClass('subtab', 'active');
    fireEvent.click(within(tabs).getByRole('tab', { name: 'Playlists (0)' }));
    expect(within(tabs).getByRole('tab', { name: 'Playlists (0)' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tabpanel', { name: 'Playlists' })).toBeInTheDocument();
  });

  it('saves a playlist’s new name once, on Enter, and keeps the old one for an empty name', async () => {
    const savePlaylist = vi.fn(async () => undefined);
    const playlist = {
      schemaVersion: 1,
      id: 'p1',
      name: 'Tavern',
      trackIds: [],
      shuffle: false,
      loop: false,
      tags: [],
    };
    useMusicStore.setState({
      library: { folders: [], tracks: [] } as never,
      playlists: [playlist],
      source: 'computer',
      load: vi.fn(async () => undefined),
      savePlaylist,
    } as never);
    await act(async () => {
      render(<MusicTool />);
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Playlists (1)' }));
    fireEvent.click(screen.getByRole('button', { name: /Tavern/, expanded: false }));
    const field = screen.getByRole('textbox', { name: 'Playlist name' });
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.blur(field);
    expect(savePlaylist).not.toHaveBeenCalled();
    expect(field).toHaveValue('Tavern');
    fireEvent.change(field, { target: { value: 'Tav' } });
    fireEvent.change(field, { target: { value: 'Tavern at night ' } });
    expect(savePlaylist).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(savePlaylist).toHaveBeenCalledTimes(1);
    expect(savePlaylist).toHaveBeenCalledWith(expect.objectContaining({ name: 'Tavern at night' }));
  });
});
