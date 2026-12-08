import type { PCCard } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { flushPendingSaves } from '../../stores/pendingSaves';
import { editEncounterRows } from '../encounters/builderDraft';
import { planRemoval, type RefTest } from './npcRemoval';

/**
 * A PC card leaving the campaign (ADR 0093): the player took the character out, or the GM
 * removed it. It leaves every encounter, fight and map, as a deleted NPC does (ADR 0037), and the
 * card is kept, marked as having left, under Left the campaign. A device holding it is let go by
 * main, which sees the card in the table's snapshot as having left, and the player is told.
 */
export async function pcLeaves(pcId: string, by: 'player' | 'gm'): Promise<void> {
  await flushPendingSaves();
  const current = useCampaignStore.getState().current;
  const pc = current?.pcs.find((p) => p.id === pcId);
  if (!current || !pc || pc.left) return;
  const test: RefTest = (ref) => ref.kind === 'pc' && ref.pcId === pcId;
  const combat = useCombatStore.getState();
  const plan = planRemoval(
    current,
    test,
    combat.encounterId && combat.state
      ? { encounterId: combat.encounterId, combatants: combat.state.combatants }
      : null,
  );
  for (const encounter of plan.encounters) {
    await editEncounterRows(encounter.id, combat, {
      fight: () => combat.removeWhere(test),
      rows: (templates) => templates.filter((t) => !test(t.ref)),
      saved: () => useCampaignStore.getState().saveEncounter(encounter),
    });
  }
  for (const scene of plan.scenes) await useCampaignStore.getState().saveScene(scene);
  const latest = useCampaignStore.getState().current?.pcs.find((p) => p.id === pcId) ?? pc;
  await useCampaignStore
    .getState()
    .savePc({ ...latest, left: { at: new Date().toISOString(), by } });
}

/** Bring back (ADR 0093): a card that left the campaign rejoins the party. */
export async function bringBack(pc: PCCard): Promise<PCCard | null> {
  const latest = useCampaignStore.getState().current?.pcs.find((p) => p.id === pc.id) ?? pc;
  const { left: _left, ...back } = latest;
  return useCampaignStore.getState().savePc(back);
}
