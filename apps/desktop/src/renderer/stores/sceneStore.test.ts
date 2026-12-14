import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignBundle } from '@trifold/api';
import type { Scene } from '@trifold/schema';
import { useCampaignStore } from './campaignStore';
import { discardPendingSaves, flushPendingSaves, hasPendingSave, sceneSlot } from './pendingSaves';
import { useSceneStore } from './sceneStore';

/** The scene draft and the saved copy flowing back into it. */
const scene = (updatedAt: string, extra: Partial<Scene> = {}): Scene =>
  ({
    schemaVersion: 1,
    id: 's1',
    kind: 'blankGrid',
    title: 'Old bridge',
    tokens: [],
    updatedAt,
    ...extra,
  }) as Scene;

describe('scene draft', () => {
  beforeEach(() => {
    useCampaignStore.setState({
      current: {
        campaign: { id: 'c1' },
        scenes: [scene('2026-11-15T01:00:00.000Z')],
        sessions: [],
      } as unknown as CampaignBundle,
    });
    useSceneStore.getState().select('s1');
  });
  afterEach(() => discardPendingSaves());

  it('keeps an edit waiting to be saved when something else in the campaign is saved', () => {
    const edited = scene('2026-11-15T01:00:05.000Z', {
      fog: { enabled: true, shapes: [] },
    });
    useSceneStore.getState().setDraft(edited);
    // A session log entry lands while the scene's autosave is still waiting.
    const current = useCampaignStore.getState().current!;
    useCampaignStore.setState({ current: { ...current, sessions: [] } });
    expect(useSceneStore.getState().draft?.fog?.enabled).toBe(true);
  });

  it('takes the saved copy when nothing is waiting', () => {
    const saved = scene('2026-11-15T01:00:09.000Z', { title: 'Renamed elsewhere' });
    const current = useCampaignStore.getState().current!;
    useCampaignStore.setState({ current: { ...current, scenes: [saved] } });
    expect(useSceneStore.getState().draft?.title).toBe('Renamed elsewhere');
  });

  it('writes the scene left behind, so an edit to another does not drop this one’s', async () => {
    const other = scene('2026-11-15T01:00:00.000Z', { id: 's2', title: 'Crypt' });
    const current = useCampaignStore.getState().current!;
    useCampaignStore.setState({ current: { ...current, scenes: [...current.scenes, other] } });
    vi.mocked(window.trifold.scenes.save).mockClear();
    useSceneStore.getState().setDraft(scene('2026-11-15T01:00:00.000Z', { title: 'New bridge' }));
    useSceneStore.getState().select('s2');
    useSceneStore.getState().setDraft({ ...other, title: 'Deep crypt' });
    expect(hasPendingSave(sceneSlot('s1'))).toBe(false);
    await flushPendingSaves();
    const titles = vi.mocked(window.trifold.scenes.save).mock.calls.map((c) => c[0].title);
    expect(titles.sort()).toEqual(['Deep crypt', 'New bridge']);
  });

  it('drops a scene’s waiting save when the scene is deleted, so it is not written back', async () => {
    vi.mocked(window.trifold.scenes.save).mockClear();
    useSceneStore.getState().setDraft(scene('2026-11-15T01:00:00.000Z', { title: 'New bridge' }));
    await useCampaignStore.getState().removeScene('s1');
    await flushPendingSaves();
    expect(window.trifold.scenes.save).not.toHaveBeenCalled();
    expect(useCampaignStore.getState().current!.scenes).toEqual([]);
  });

  it('keeps a player’s drop on the scene the GM just left', async () => {
    const tokens = (x: number) => [{ id: 'a', x }] as never;
    const other = scene('2026-11-15T01:00:00.000Z', { id: 's2', title: 'Crypt' });
    const current = useCampaignStore.getState().current!;
    useCampaignStore.setState({ current: { ...current, scenes: [...current.scenes, other] } });
    vi.mocked(window.trifold.scenes.save).mockClear();
    // The GM moves the token, then at once opens another scene.
    useSceneStore.getState().setDraft(scene('2026-11-15T01:00:05.000Z', { tokens: tokens(3) }));
    useSceneStore.getState().select('s2');
    // A player's drop on the first scene lands within the draft's wait.
    useSceneStore.getState().patchTokenAnywhere('a', { x: 7 } as never);
    await flushPendingSaves();
    await Promise.resolve();
    const saves = vi.mocked(window.trifold.scenes.save).mock.calls.map((c) => c[0]);
    const last = saves.filter((s) => s.id === 's1').at(-1);
    expect(last?.tokens.map((t) => t.x)).toEqual([7]);
    const kept = useCampaignStore.getState().current!.scenes.find((s) => s.id === 's1');
    expect(kept?.tokens.map((t) => t.x)).toEqual([7]);
  });

  it('starts a second patch to a scene that is not open from the first', () => {
    useSceneStore.setState({ selectedId: null, draft: null });
    const tokens = (ids: string[]) => ids.map((id) => ({ id, dead: false }) as never);
    const current = useCampaignStore.getState().current!;
    useCampaignStore.setState({
      current: { ...current, scenes: [{ ...current.scenes[0]!, tokens: tokens(['a', 'b']) }] },
    });
    // Two creatures drop in the same moment: each patch marks one token.
    useSceneStore.getState().patchTokenAnywhere('a', { dead: true });
    useSceneStore.getState().patchTokenAnywhere('b', { dead: true });
    const shown = useCampaignStore.getState().current!.scenes[0]!;
    expect(shown.tokens.map((t) => t.dead)).toEqual([true, true]);
  });
});
