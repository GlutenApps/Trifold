import type { CampaignBundle } from '@trifold/api';
import { sortByOrder } from '@trifold/rules';
import { useCampaignStore } from './campaignStore';

/** The id of the open campaign, or null. */
export function openCampaignId(): string | null {
  return useCampaignStore.getState().current?.campaign.id ?? null;
}

/**
 * One hand-ordered list in the open campaign's bundle (counters, timers), as its store reads and
 * replaces it. The bundle stays the list's one owner.
 */
export function bundleList<K extends 'counters' | 'timers'>(field: K) {
  type Item = CampaignBundle[K][number];
  const NONE: readonly Item[] = [];
  return {
    /** The list as a hook, in list order. */
    useList: (): readonly Item[] => useCampaignStore((s) => s.current?.[field] ?? NONE),
    list: (): readonly Item[] => useCampaignStore.getState().current?.[field] ?? NONE,
    /** Replaces the list, sorted, if campaign `owner` is still the open one. */
    put(owner: string, items: readonly Item[]): void {
      const current = useCampaignStore.getState().current;
      if (!current || current.campaign.id !== owner) return;
      useCampaignStore.setState({ current: { ...current, [field]: sortByOrder(items) } });
    },
  };
}
