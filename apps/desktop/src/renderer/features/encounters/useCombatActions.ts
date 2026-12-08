import { useEffect, useState } from 'react';
import { comboOf, registerHotkey } from '../../hotkeys';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { useDamageRequest, type ManualDamage } from './useDamageRequest';

/**
 * The combat tracker's own state and actions (CombatView): what is open (Add to fight, the
 * selected combatant's drawer, the notes, the log), the damage pop-up's request, and ending the
 * fight.
 */
export function useCombatActions() {
  const selectedId = useCombatStore((s) => s.selectedId);
  const select = useCombatStore((s) => s.select);
  const end = useCombatStore((s) => s.end);
  const reload = useCampaignStore((s) => s.load);
  const [showLog, setShowLog] = useState(true);
  const [adding, setAdding] = useState(false);
  useEffect(
    () =>
      registerHotkey({
        id: 'combat.add',
        combo: comboOf('combat.add'),
        description: 'Add to the fight',
        run: () => setAdding((v) => !v),
      }),
    [],
  );
  const [drawerOpen, setDrawerOpen] = useState(true);
  /** The encounter's notes start open when there are any; collapsing them sticks for the fight. */
  const [notesOpen, setNotesOpen] = useState(() => {
    const { encounterId } = useCombatStore.getState();
    const encounter = useCampaignStore
      .getState()
      .current?.encounters.find((e) => e.id === encounterId);
    return !!encounter?.notes?.trim();
  });
  const [manual, setManual] = useState<ManualDamage | null>(null);
  const { request, queued } = useDamageRequest(manual, () => setManual(null));

  // A new selection (a click, or the turn moving on) opens its drawer.
  useEffect(() => setDrawerOpen(true), [selectedId]);

  return {
    showLog,
    toggleLog: () => setShowLog((v) => !v),
    adding,
    toggleAdding: () => setAdding((v) => !v),
    closeAdding: () => setAdding(false),
    drawerOpen,
    notesOpen,
    toggleNotes: () => setNotesOpen((v) => !v),
    request,
    queued,
    /** A row's click: its drawer opens or closes when it is selected, else it is selected. */
    toggleRow: (id: string) => {
      if (id === selectedId) setDrawerOpen((v) => !v);
      else select(id);
    },
    /** Damage several from a combatant's drawer, aimed first at that combatant. */
    assign: (targetId: string, amount: number, type: string) =>
      setManual({ key: `manual-${Date.now()}`, amount, type, targetId }),
    endCombat: async () => {
      const result = await end();
      // Finishing wrote HP back to PC cards and NPCs (ADR 0012): take the whole bundle again.
      if (result) await reload();
    },
  };
}
