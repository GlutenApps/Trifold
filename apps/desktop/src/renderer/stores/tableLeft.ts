import { useCampaignStore } from './campaignStore';
import { useConcentrationCalls } from './concentrationCallStore';
import { useJoinedStore } from './joinedStore';
import { useRollFloatStore } from './rollFloatStore';
import { useRollLogStore } from './rollLogStore';

/**
 * What a table left behind when another campaign opens, the GM's or a joined one: its players'
 * rolls in the roll log's Table tab (a share of one would send an id the next table does not
 * know), the floats still up, and the concentration calls it made. The console's own rolls stay:
 * the roll log is one for the session (ADR 0004).
 */
export function forgetTheTable(): void {
  useRollLogStore.getState().clear((e) => e.source === 'table');
  useRollFloatStore.setState({ floats: [], unseen: 0, highlight: null });
  useConcentrationCalls.setState({ calls: {} });
}

/** Forgets the table whenever the open campaign or the joined campaign changes (AppShell). */
export function installTableForgetting(): () => void {
  const opened = () =>
    `${useCampaignStore.getState().current?.campaign.id ?? ''}|${useJoinedStore.getState().current?.campaignId ?? ''}`;
  let was = opened();
  const check = () => {
    const now = opened();
    if (now === was) return;
    was = now;
    forgetTheTable();
  };
  const offCampaign = useCampaignStore.subscribe(check);
  const offJoined = useJoinedStore.subscribe(check);
  return () => {
    offCampaign();
    offJoined();
  };
}
