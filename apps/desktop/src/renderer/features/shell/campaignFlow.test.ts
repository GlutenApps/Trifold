import { initialPresenterState } from '@trifold/api';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '../../stores/appStore';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { usePresenterStore } from '../../stores/presenterStore';
import { useShellStore } from '../../stores/shellStore';
import {
  campaignRewritten,
  cancelClose,
  closeCampaign,
  confirmClose,
  newCampaign,
  somethingLive,
} from './campaignFlow';

const goLive = () =>
  usePresenterStore.setState({ state: { ...initialPresenterState, live: true } });

const fight = () => useCombatStore.setState({ state: { round: 1 } as never });

describe('campaignFlow', () => {
  beforeEach(() => {
    usePresenterStore.setState({ state: { ...initialPresenterState } });
    useCombatStore.setState({ state: null });
    useShellStore.setState({ closePrompt: false });
    useCampaignStore.setState({ close: vi.fn(async () => undefined) });
    useAppStore.setState({ closePlayer: vi.fn(async () => undefined) });
  });

  it('is live only while Go live is on, whatever the active scene and the fight', () => {
    expect(somethingLive()).toBe(false);
    usePresenterStore.setState({
      state: {
        ...initialPresenterState,
        blackout: false,
        scene: { kind: 'title', id: 's1', title: 'Act one' },
      },
    });
    fight();
    expect(somethingLive()).toBe(false);
    goLive();
    expect(somethingLive()).toBe(true);
  });

  it('closes at once when not live, leaving a running fight', async () => {
    fight();
    closeCampaign();
    await Promise.resolve();
    expect(useCampaignStore.getState().close).toHaveBeenCalledTimes(1);
    expect(useShellStore.getState().closePrompt).toBe(false);
    expect(useCombatStore.getState().state).toBeNull();
  });

  it('asks first while live, and cancel keeps everything as it was', () => {
    goLive();
    fight();
    closeCampaign();
    expect(useShellStore.getState().closePrompt).toBe(true);
    expect(useCampaignStore.getState().close).not.toHaveBeenCalled();
    cancelClose();
    expect(useShellStore.getState().closePrompt).toBe(false);
    expect(usePresenterStore.getState().state.live).toBe(true);
    expect(useCombatStore.getState().state).not.toBeNull();
    expect(useCampaignStore.getState().close).not.toHaveBeenCalled();
  });

  it('"End live and close" ends live and leaves the fight before closing', async () => {
    goLive();
    fight();
    closeCampaign();
    confirmClose();
    expect(useShellStore.getState().closePrompt).toBe(false);
    expect(usePresenterStore.getState().state.live).toBe(false);
    expect(useCombatStore.getState().state).toBeNull();
    for (let i = 0; i < 4; i++) await Promise.resolve();
    expect(useAppStore.getState().closePlayer).toHaveBeenCalledTimes(1);
    expect(useCampaignStore.getState().close).toHaveBeenCalledTimes(1);
  });

  const bundle = (id: string) =>
    ({
      campaign: { id, slug: id, settings: {} },
      notes: [],
      pcs: [],
      npcs: [],
      scenes: [],
      encounters: [],
    }) as never;
  const showing = () =>
    usePresenterStore.setState((p) => ({
      state: {
        ...p.state,
        scene: { kind: 'title', id: 's1', title: 'Act one' },
        handout: { kind: 'text', title: 'A letter', body: 'Hi' } as never,
      },
      history: [{ scene: null, override: null, source: null }],
      recent: ['s1'],
    }));

  it('leaves the fight and clears the TV whenever another campaign opens, keeping live', () => {
    useCampaignStore.setState({ current: bundle('a') });
    useCombatStore.setState({ encounterId: 'e1', state: { round: 1 } as never });
    goLive();
    showing();
    // Create campaign and import as new set the new campaign straight from main's answer.
    useCampaignStore.setState({ current: bundle('b') });
    expect(useCombatStore.getState()).toMatchObject({ encounterId: null, state: null });
    expect(usePresenterStore.getState()).toMatchObject({
      history: [],
      recent: [],
      liveSource: null,
    });
    expect(usePresenterStore.getState().state).toMatchObject({
      live: true,
      scene: null,
      handout: null,
    });
  });

  it('asks before making a new campaign while live, as closing does', () => {
    const make = vi.fn(async () => undefined);
    newCampaign(make);
    expect(make).toHaveBeenCalledTimes(1);
    goLive();
    newCampaign(make);
    expect(useShellStore.getState().closePrompt).toBe(true);
    expect(make).toHaveBeenCalledTimes(1);
    cancelClose();
  });

  it('forgets the fight and the TV of a campaign rewritten in place, whose id stays', () => {
    useCampaignStore.setState({ current: bundle('a') });
    useCombatStore.setState({ encounterId: 'e1', state: { round: 1 } as never });
    showing();
    campaignRewritten();
    expect(useCombatStore.getState().encounterId).toBeNull();
    expect(usePresenterStore.getState().state.scene).toBeNull();
    expect(usePresenterStore.getState().history).toEqual([]);
  });
});
