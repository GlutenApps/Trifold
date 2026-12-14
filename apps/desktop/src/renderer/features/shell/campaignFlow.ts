import { useCampaignStore } from '../../stores/campaignStore';
import { leaveCampaignFight, useCombatStore } from '../../stores/combatStore';
import { useJoinedStore } from '../../stores/joinedStore';
import { endLive } from '../../stores/live';
import { usePresenterStore } from '../../stores/presenterStore';
import { useShellStore } from '../../stores/shellStore';

/**
 * One campaign at a time (ADR 0004, spaces). Closing while the table is live (ADR 0046) asks
 * first; "End live and close" closes the TV and sends phones to wait. Either way a running fight
 * is left, saved with its encounter for later.
 */

let pending: (() => Promise<void>) | null = null;

/** Whether the table is live: the TV open and phones seeing the table (ADR 0046). */
export function somethingLive(): boolean {
  return usePresenterStore.getState().state.live;
}

function leaveFight(): void {
  if (useCombatStore.getState().state) useCombatStore.getState().leave();
}

async function stopSharing(): Promise<void> {
  leaveFight();
  if (somethingLive()) await endLive();
}

/** Runs `action` now, or after the DM confirms the end-live warning. */
function guarded(action: () => Promise<void>): void {
  if (!somethingLive()) {
    leaveFight();
    void action();
    return;
  }
  pending = action;
  useShellStore.getState().setClosePrompt(true);
}

export function confirmClose(): void {
  const action = pending;
  pending = null;
  useShellStore.getState().setClosePrompt(false);
  void stopSharing().then(() => action?.());
}

export function cancelClose(): void {
  pending = null;
  useShellStore.getState().setClosePrompt(false);
}

export function closeCampaign(): void {
  guarded(() => useCampaignStore.getState().close());
}

/** Deletes a campaign; the open one goes through the same stop-sharing warning as closing. */
export function deleteCampaign(campaignId: string, slug: string): void {
  const run = async () => {
    if (await useCampaignStore.getState().remove(campaignId)) {
      useShellStore.getState().forgetConsole(slug);
    }
  };
  if (useCampaignStore.getState().current?.campaign.id === campaignId) guarded(run);
  else void run();
}

/**
 * Opens a campaign in the console (or goes back to it when it is the open one), then runs
 * `then`, which the Library's search uses to land on the item it picked. Leaving a campaign with
 * something live asks first; cancelling skips `then`.
 */
export function switchCampaign(campaignId: string, then?: () => void): void {
  const current = useCampaignStore.getState().current;
  if (current?.campaign.id === campaignId) {
    useShellStore.getState().enterConsole(current.campaign.slug);
    then?.();
    return;
  }
  guarded(async () => {
    if (current) await useCampaignStore.getState().close();
    await useCampaignStore.getState().open(campaignId);
    if (useCampaignStore.getState().current?.campaign.id === campaignId) then?.();
  });
}

/**
 * Makes a campaign and opens it (Create campaign, or a GM file imported as new): the open one is
 * left as switching leaves it, asking first while the table is live.
 */
export function newCampaign(make: () => Promise<void>): void {
  guarded(make);
}

/**
 * The open campaign was rewritten in place (a Replace import, the sample put back as it ships):
 * its id is the same, so nothing that watches for another campaign notices. The fight on the
 * tracker and what the TV shows are of the campaign as it was, and go.
 */
export function campaignRewritten(): void {
  leaveCampaignFight();
  usePresenterStore.getState().forgetCampaign();
}

/**
 * Opens a joined campaign's player console (or goes back to it), from the top bar's switcher.
 * Leaving a GM campaign with something live asks first, as switching between GM campaigns does.
 */
export function openJoined(campaignId: string): void {
  const open = () => useJoinedStore.getState().openCampaign(campaignId);
  if (useJoinedStore.getState().current?.campaignId === campaignId) void open();
  else guarded(open);
}
