import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryInfo } from '@trifold/api';
import { defaultLibrarySettings, type LibrarySettings } from '@trifold/schema';
import { useAppStore } from './appStore';
import { useCampaignStore } from './campaignStore';
import { useCombatStore } from './combatStore';
import { useJoinedStore } from './joinedStore';
import { openLibrary, reloadForLibrary } from './libraryChange';
import { usePresenterStore } from './presenterStore';
import { discardPendingSaves, flushPendingSaves, scheduleSave } from './pendingSaves';
import { defaultLayout, STARTER_PRESETS } from './shellLayout';
import { useShellStore } from './shellStore';

/**
 * Another Library opening, or a backup restored over the open one: nothing the stores read from
 * the last session may stay on screen or be written into the new one.
 */
const shell = () => useShellStore.getState();
const theirs = STARTER_PRESETS[1]!.layout;
const ours = STARTER_PRESETS[2]!.layout;

function library(path: string, workspace: Partial<LibrarySettings['workspace']>): LibraryInfo {
  const settings = defaultLibrarySettings();
  return {
    path,
    ok: true,
    error: null,
    settings: { ...settings, workspace: { ...settings.workspace, seeded: true, ...workspace } },
    index: { ok: true } as LibraryInfo['index'],
  };
}

/** What AppShell does when the open campaign changes. */
function shellFollowsCampaign(): () => void {
  return useCampaignStore.subscribe((s, prev) => {
    if (s.current?.campaign.id === prev.current?.campaign.id) return;
    if (s.current) shell().enterConsole(s.current.campaign.slug);
    else shell().leaveCampaign();
  });
}

beforeEach(() => {
  discardPendingSaves();
  useAppStore.setState({ library: library('C:\\old', {}), error: null });
  useShellStore.setState({
    space: 'library',
    role: 'gm',
    campaignSlug: null,
    joinedId: null,
    layout: defaultLayout(),
    presets: [{ name: 'Old Library layout', layout: defaultLayout() }],
    consoles: {},
    playerConsoles: {},
    playerPresets: [],
    webTabs: [
      {
        id: 'w1',
        title: 'Old tab',
        url: 'https://example.invalid/',
        autoTitle: false,
        icon: 'globe',
        zoom: 1,
      },
    ],
    hydratedFor: 'C:\\old',
  });
  useCampaignStore.setState({
    current: {
      campaign: { id: 'c1', slug: 'greyford', name: 'Greyford', settings: {} },
      notes: [],
      pcs: [],
      npcs: [],
      scenes: [],
      encounters: [],
    } as never,
    campaigns: [{ id: 'c1' } as never],
    error: null,
  });
  shell().enterConsole('greyford');
  useShellStore.setState({ layout: ours });
  vi.mocked(window.trifold.campaigns.list).mockResolvedValue([]);
  vi.mocked(window.trifold.campaigns.current).mockResolvedValue(null);
});

describe('opening another Library', () => {
  it('writes what was waiting first, then shows the new Library with no campaign open', async () => {
    const order: string[] = [];
    scheduleSave('late-edit', async () => void order.push('save'), 400);
    const next = library('D:\\new', {
      presets: [{ name: 'Theirs', layout: theirs }],
      consoles: { greyford: theirs },
    });
    vi.mocked(window.trifold.library.open).mockImplementation(async () => {
      order.push('open');
      return next;
    });
    const off = shellFollowsCampaign();

    await openLibrary('D:\\new');
    off();

    expect(order).toEqual(['save', 'open']);
    expect(useAppStore.getState().library?.path).toBe('D:\\new');
    expect(useCampaignStore.getState()).toMatchObject({ current: null, campaigns: [] });
    expect(shell()).toMatchObject({ space: 'library', campaignSlug: null, hydratedFor: 'D:\\new' });
    expect(shell().presets.map((p) => p.name)).toEqual(['Theirs']);
    expect(shell().webTabs).toEqual([]);
    expect(window.trifold.joined.list).toHaveBeenCalled();
    expect(window.trifold.characters.list).toHaveBeenCalled();
    expect(window.trifold.sources.list).toHaveBeenCalled();
  });

  it('never writes the last Library’s console into the new one’s settings', async () => {
    vi.mocked(window.trifold.library.open).mockResolvedValue(
      library('D:\\new', { consoles: { greyford: theirs } }),
    );
    const off = shellFollowsCampaign();
    await openLibrary('D:\\new');
    off();
    await flushPendingSaves();

    expect(window.trifold.library.updateSettings).toHaveBeenCalled();
    for (const [patch] of vi.mocked(window.trifold.library.updateSettings).mock.calls) {
      const consoles = (patch as Partial<LibrarySettings>).workspace?.consoles;
      expect(consoles).toEqual({ greyford: theirs });
    }
    expect(shell().consoles).toEqual({ greyford: theirs });
  });

  it('ends live and leaves the fight: the TV showed the last Library’s campaign', async () => {
    const closePlayer = vi.fn(async () => undefined);
    useAppStore.setState({ closePlayer });
    useCombatStore.setState({ encounterId: 'e1', state: { round: 1 } as never });
    usePresenterStore.setState((p) => ({
      state: { ...p.state, live: true, scene: { kind: 'title', id: 's1', title: 'Act one' } },
    }));
    vi.mocked(window.trifold.library.open).mockResolvedValue(library('D:\\new', {}));
    await openLibrary('D:\\new');
    expect(closePlayer).toHaveBeenCalled();
    expect(usePresenterStore.getState().state).toMatchObject({ live: false, scene: null });
    expect(useCombatStore.getState()).toMatchObject({ encounterId: null, state: null });
  });

  it('closes a joined campaign’s console too', async () => {
    useJoinedStore.setState({ current: { campaignId: 'j1' } as never });
    vi.mocked(window.trifold.library.open).mockResolvedValue(library('D:\\new', {}));
    await openLibrary('D:\\new');
    expect(useJoinedStore.getState().current).toBeNull();
  });

  it('leaves nothing waiting to save when the Library could not be opened', async () => {
    vi.mocked(window.trifold.library.open).mockResolvedValue({
      ...library('D:\\broken', {}),
      ok: false,
      error: 'library.json could not be read',
      settings: null,
    });
    const off = shellFollowsCampaign();
    await openLibrary('D:\\broken');
    off();
    vi.mocked(window.trifold.library.updateSettings).mockClear();
    await flushPendingSaves();

    expect(useAppStore.getState().error).toBe('library.json could not be read');
    expect(shell()).toMatchObject({ campaignSlug: null, hydratedFor: null });
    expect(window.trifold.library.updateSettings).not.toHaveBeenCalled();
  });

  it('reports a switch main refused', async () => {
    vi.mocked(window.trifold.library.open).mockRejectedValue(new Error('not a folder'));
    await openLibrary('D:\\nope');
    expect(useAppStore.getState().error).toBe('not a folder');
    expect(useAppStore.getState().library?.path).toBe('C:\\old');
  });
});

describe('a backup restored over the open Library', () => {
  it('opens the console again when main still has the campaign open', async () => {
    const bundle = useCampaignStore.getState().current;
    vi.mocked(window.trifold.campaigns.current).mockResolvedValue(bundle);
    const off = shellFollowsCampaign();
    await reloadForLibrary(library('C:\\old', { consoles: { greyford: theirs } }));
    off();
    expect(useCampaignStore.getState().current).toBe(bundle);
    expect(shell()).toMatchObject({ space: 'console', campaignSlug: 'greyford' });
  });

  it('reads the layouts again though the path is the same, and keeps them', async () => {
    const restored = library('C:\\old', {
      presets: [{ name: 'From the backup', layout: theirs }],
      consoles: { greyford: theirs },
    });
    const off = shellFollowsCampaign();
    await reloadForLibrary(restored);
    off();
    await flushPendingSaves();

    expect(shell().presets.map((p) => p.name)).toEqual(['From the backup']);
    expect(shell().consoles).toEqual({ greyford: theirs });
    expect(shell().campaignSlug).toBeNull();
    expect(window.trifold.library.updateSettings).toHaveBeenCalled();
    for (const [patch] of vi.mocked(window.trifold.library.updateSettings).mock.calls) {
      const workspace = (patch as Partial<LibrarySettings>).workspace;
      expect(workspace?.consoles).toEqual({ greyford: theirs });
      expect(workspace?.presets.map((p) => p.name)).toEqual(['From the backup']);
    }
  });
});
