import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultLibrarySettings } from '@trifold/schema';
import { useAppStore } from '../../stores/appStore';
import { useUpdateStore } from '../../stores/updateStore';
import { SettingsPage } from './SettingsPage';

/** Library › Settings (ADR 0054): sections in order, and the settings added with it. */
beforeEach(() => {
  useAppStore.setState({
    info: null,
    library: {
      ok: true,
      path: '/library',
      error: null,
      settings: defaultLibrarySettings(),
      index: { ok: true, error: null },
    } as never,
    displays: [
      {
        id: 7,
        number: 1,
        label: 'Display 1',
        bounds: { x: 0, y: 0, width: 2560, height: 1440 },
        scaleFactor: 1,
        isPrimary: true,
        isInternal: true,
      },
      {
        id: 9,
        number: 2,
        label: 'Display 2 · LG TV',
        bounds: { x: 2560, y: 0, width: 1920, height: 1080 },
        scaleFactor: 1,
        isPrimary: false,
        isInternal: false,
      },
    ],
  });
});

describe('SettingsPage', () => {
  it('lists the sections in priority order', async () => {
    await useUpdateStore.getState().load();
    render(<SettingsPage />);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Table display',
      'Appearance',
      'Backups',
      'Updates',
      'Library',
      'Troubleshooting',
      'About',
    ]);
  });

  it('says at the top when this computer’s settings file could not be used as usual', () => {
    const { unmount } = render(<SettingsPage />);
    expect(screen.queryByTestId('config-note')).toBeNull();
    unmount();
    const note = 'Trifold’s settings on this computer were saved by a newer version of Trifold.';
    useAppStore.setState({
      info: {
        version: '0.0.0-test',
        electron: '0',
        chrome: '0',
        node: '0',
        platform: 'win32',
        userDataPath: 'C:\\test',
        configNote: note,
      },
    });
    render(<SettingsPage />);
    expect(screen.getByTestId('config-note')).toHaveTextContent(note);
  });

  it('names screens by number, picks the TV and identifies them', async () => {
    render(<SettingsPage />);
    const group = screen.getByRole('radiogroup', { name: 'TV screen' });
    expect(group).toHaveTextContent('Display 2 · LG TV · 1920×1080');
    await userEvent.click(screen.getByRole('radio', { name: /Display 2 · LG TV/ }));
    expect(window.trifold.library.updateSettings).toHaveBeenCalledWith({ playerDisplayId: 9 });
    await userEvent.click(screen.getByRole('button', { name: 'Identify' }));
    expect(window.trifold.displays.identify).toHaveBeenCalledOnce();
  });

  it('shows why Identify failed in the Table display section', async () => {
    vi.mocked(window.trifold.displays.identify).mockRejectedValueOnce(new Error('No screens'));
    render(<SettingsPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Identify' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not identify the screens: No screens',
    );
  });

  it('a failed role change lands in the app banner instead of rejecting', async () => {
    useAppStore.setState({ error: null });
    vi.mocked(window.trifold.library.setRole).mockRejectedValueOnce(new Error('Disk is full'));
    await expect(useAppStore.getState().setRole('player')).resolves.toBe(false);
    expect(useAppStore.getState().error).toBe('Disk is full');
  });

  it('changes the text size on this computer', async () => {
    render(<SettingsPage />);
    const select = screen.getByRole('combobox', { name: 'Text size' });
    await waitFor(() => expect(select).toBeEnabled());
    await userEvent.selectOptions(select, 'Extra large');
    expect(window.trifold.app.setTextSize).toHaveBeenCalledWith('larger');
  });

  it('shows recent Libraries only when there are others, and opens or forgets one', async () => {
    render(<SettingsPage />);
    await waitFor(() => expect(window.trifold.library.recent).toHaveBeenCalled());
    expect(screen.queryByRole('list', { name: 'Recent Libraries' })).toBeNull();
  });

  it('opens a recent Library and takes one off the list', async () => {
    vi.mocked(window.trifold.library.recent).mockResolvedValue([
      { path: 'D:\\Games\\Home', exists: true },
      { path: 'E:\\Gone', exists: false },
    ]);
    vi.mocked(window.trifold.library.forgetRecent).mockResolvedValue([
      { path: 'D:\\Games\\Home', exists: true },
    ]);
    render(<SettingsPage />);
    const list = await screen.findByRole('list', { name: 'Recent Libraries' });
    expect(list).toHaveTextContent('Folder not found');
    expect(screen.getByRole('button', { name: 'Open E:\\Gone' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Open D:\\Games\\Home' }));
    expect(window.trifold.library.open).toHaveBeenCalledWith('D:\\Games\\Home');
    await userEvent.click(
      screen.getByRole('button', { name: 'Remove E:\\Gone from recent Libraries' }),
    );
    expect(window.trifold.library.forgetRecent).toHaveBeenCalledWith('E:\\Gone');
    await waitFor(() => expect(list).not.toHaveTextContent('E:\\Gone'));
  });

  it('rebuilds the index and reports the count', async () => {
    vi.mocked(window.trifold.sources.rebuildIndex).mockResolvedValue({
      records: 1234,
      sources: 3,
      version: 1,
      tookMs: 2500,
    });
    render(<SettingsPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Rebuild index' }));
    expect(window.trifold.sources.rebuildIndex).toHaveBeenCalledOnce();
    expect(await screen.findByTestId('rebuild-status')).toHaveTextContent(
      'Rebuilt: 1234 records from 3 sources in 2.5 s.',
    );
  });

  it('shows the GPL notice and its full text in About (ADR 0056)', () => {
    render(<SettingsPage />);
    const licence = screen.getByTestId('app-licence');
    expect(licence).toHaveTextContent('copyright © 2026 Ian duPont');
    expect(licence).toHaveTextContent('GNU General Public License');
    expect(licence).toHaveTextContent('ABSOLUTELY NO WARRANTY');
    expect(licence.querySelector('pre')?.textContent).toContain('Version 3, 29 June 2007');
  });

  it('opens the logs folder', async () => {
    render(<SettingsPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Open logs folder' }));
    expect(window.trifold.app.openLogsFolder).toHaveBeenCalledOnce();
  });

  it('shows a failed rebuild as an error banner until it is dismissed', async () => {
    vi.mocked(window.trifold.sources.rebuildIndex).mockRejectedValue(new Error('disk full'));
    render(<SettingsPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Rebuild index' }));
    const banner = await screen.findByTestId('rebuild-status');
    expect(banner).toHaveTextContent('Could not rebuild the index: disk full');
    expect(banner).toHaveClass('banner', 'error');
    expect(banner).toHaveAttribute('role', 'alert');
    await userEvent.click(within(banner).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('rebuild-status')).toBeNull();
  });

  it('shows a logs folder that will not open as an error banner until it is dismissed', async () => {
    vi.mocked(window.trifold.app.openLogsFolder).mockRejectedValue(new Error('no such folder'));
    render(<SettingsPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Open logs folder' }));
    const text = await screen.findByText('Could not open the logs folder: no such folder');
    const banner = text.closest('[role="alert"]') as HTMLElement;
    expect(banner).toHaveClass('banner', 'error');
    await userEvent.click(within(banner).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/Could not open the logs folder/)).toBeNull();
  });
});
