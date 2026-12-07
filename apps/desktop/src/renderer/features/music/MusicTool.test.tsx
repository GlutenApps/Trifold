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
});
