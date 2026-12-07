import { create } from 'zustand';
import {
  NO_NPC_FILTER,
  matchesNpcFilter,
  type FilterableNpc,
  type NpcFilter,
} from '@trifold/rules';

/**
 * The NPCs tab's filter choices (ADR 0092), by campaign. They last while the app is running, so
 * leaving the tab and coming back keeps them, and are never saved: a way of looking, not
 * campaign data.
 */
interface NpcFilterState {
  byCampaign: Record<string, NpcFilter>;
  set(campaignId: string, patch: Partial<NpcFilter>): void;
  /** Every choice that hides NPCs back to none; the grouping stays. */
  clear(campaignId: string): void;
  /**
   * Before landing on an NPC (a deep link, or one just added or saved): clears the choices that
   * would hide it, so the row is there to land on.
   */
  reveal(campaignId: string, npc: FilterableNpc): void;
}

export const useNpcFilterStore = create<NpcFilterState>((set, get) => ({
  byCampaign: {},
  set(campaignId, patch) {
    set((s) => ({
      byCampaign: { ...s.byCampaign, [campaignId]: { ...npcFilterOf(s, campaignId), ...patch } },
    }));
  },
  clear(campaignId) {
    const { groupBy } = npcFilterOf(get(), campaignId);
    set((s) => ({ byCampaign: { ...s.byCampaign, [campaignId]: { ...NO_NPC_FILTER, groupBy } } }));
  },
  reveal(campaignId, npc) {
    if (!matchesNpcFilter(npc, npcFilterOf(get(), campaignId))) get().clear(campaignId);
  },
}));

/** A campaign's choices: none until it has some. */
export function npcFilterOf(
  state: Pick<NpcFilterState, 'byCampaign'>,
  campaignId: string,
): NpcFilter {
  return state.byCampaign[campaignId] ?? NO_NPC_FILTER;
}
