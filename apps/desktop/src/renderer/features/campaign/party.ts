import { useMemo } from 'react';
import type { PCCard } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';

const NO_PCS: PCCard[] = [];

/**
 * The party (ADR 0093): the campaign's PC cards but those that left the campaign, which wait
 * under Left the campaign and are in no fight, map, encounter or picker.
 */
export function partyOf(pcs: readonly PCCard[]): PCCard[] {
  return pcs.filter((pc) => !pc.left);
}

/** The open campaign's party, the same array while the cards are the same. */
export function useParty(): PCCard[] {
  const pcs = useCampaignStore((s) => s.current?.pcs ?? NO_PCS);
  return useMemo(() => partyOf(pcs), [pcs]);
}
