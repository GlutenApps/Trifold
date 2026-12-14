import { useEffect, useState } from 'react';
import type { Combatant } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { COMBAT_NOTES_SLOT, hasPendingSave, scheduleSave } from '../../stores/pendingSaves';
import { useCompendiumStore } from '../../stores/compendiumStore';
import { useShellStore } from '../../stores/shellStore';
import { BUILDER_AUTOSAVE_MS } from '../campaign/autosave';
import { StatBlock } from '../compendium/StatBlock';
import { logTestRoll } from '../compendium/compendiumRolls';
import { Icon } from '../shell/icons';

/**
 * The tracker's side pane: the encounter's notes, then the selected combatant's stat block with
 * its roll buttons, which roll for that combatant.
 */
export function CombatInspector({
  selected,
  notesOpen,
  onToggleNotes,
}: {
  selected: Combatant | null;
  notesOpen: boolean;
  onToggleNotes(): void;
}) {
  const records = useCombatStore((s) => s.records);
  const store = useCombatStore();
  const openByKey = useCompendiumStore((s) => s.openByKey);
  const openMajor = useShellStore((s) => s.openMajor);
  const record = selected?.recordId ? records[selected.recordId] : undefined;
  return (
    <div className="combat-inspector">
      <EncounterNotes open={notesOpen} onToggle={onToggleNotes} />
      {!selected && <p className="muted">Select a combatant to see its stat block.</p>}
      {selected && record?.kind === 'monster' && (
        <StatBlock
          record={record}
          onOpenSpell={(key) => {
            void openByKey('spell', key).then(
              (ok) => ok && openMajor('compendium', { avoid: 'encounters' }),
            );
          }}
          actions={{
            onAttack: (feature, attack, mode) =>
              store.rollAttackFor(selected.id, feature, attack, mode),
            onRoll: (feature, button) => store.rollFeature(selected.id, feature, button),
            onSave: (feature, save) => store.callSave(selected.id, feature, save),
            onMultiattack: (feature, mode) => store.rollMultiattack(selected.id, feature, mode),
            // Its own saves and checks go to the roll log as the fight's; the DM applies
            // the outcome.
            onTest: (test, mode) =>
              void logTestRoll(selected.name, test, mode, {
                source: 'tracker',
                ...(store.encounterId ? { encounterId: store.encounterId } : {}),
              }),
          }}
        />
      )}
      {selected && selected.ref.kind === 'pc' && (
        <p className="muted">PC card: no stat block. Ask the player.</p>
      )}
    </div>
  );
}

/** The running encounter's DM notes, above the stat block: read at a glance, edit in place. */
function EncounterNotes({ open, onToggle }: { open: boolean; onToggle(): void }) {
  const encounterId = useCombatStore((s) => s.encounterId);
  const saved = useCampaignStore(
    (s) => s.current?.encounters.find((e) => e.id === encounterId)?.notes ?? '',
  );
  const setNotes = useCombatStore((s) => s.setNotes);
  const [draft, setDraft] = useState(saved);
  // Take outside changes (another fight, a reload) unless an edit is still waiting to save.
  useEffect(() => {
    if (!hasPendingSave(COMBAT_NOTES_SLOT)) setDraft(saved);
  }, [saved]);

  // Back and End combat write a waiting edit first; any other way out lets it land on the
  // encounter it was typed for, never on a fight loaded since.
  const edit = (text: string) => {
    setDraft(text);
    const id = encounterId ?? undefined;
    scheduleSave(COMBAT_NOTES_SLOT, () => setNotes(text, id), BUILDER_AUTOSAVE_MS);
  };

  return (
    <div className="encounter-notes-block" data-testid="encounter-notes">
      <div className="row">
        <h2>Notes</h2>
        {!open && draft.trim() && <span className="muted small notes-peek">{draft}</span>}
        <span className="spacer" />
        <button
          type="button"
          className="chrome-btn xs"
          aria-label={open ? 'Collapse notes' : 'Expand notes'}
          aria-expanded={open}
          title={open ? 'Collapse the notes' : 'Show the notes'}
          onClick={onToggle}
        >
          <Icon name={open ? 'up' : 'down'} />
        </button>
      </div>
      {open && (
        <textarea
          aria-label="Encounter notes"
          className="encounter-notes"
          rows={4}
          placeholder="Notes for this encounter"
          value={draft}
          onChange={(e) => edit(e.target.value)}
        />
      )}
    </div>
  );
}
