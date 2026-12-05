import { ulid } from 'ulid';
import type { CompendiumRow } from '@trifold/api';
import type { Combatant, CombatantTemplate, NPC, PCCard } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { Icon } from '../shell/icons';
import { AddPanel } from './AddPanel';
import { recordRefOfRow, searchRowCache } from './templates';

/**
 * The tracker's add panel (DESIGN.md §6.4): the same AddPanel the builder uses, wired to the
 * combat store's `addToFight` so a newcomer joins the running fight and its encounter.
 */
const NO_NPCS: NPC[] = [];
const NO_PCS: PCCard[] = [];
const NO_COMBATANTS: Combatant[] = [];

/**
 * Adds fighters to the running fight without leaving it: the party members and named NPCs
 * not yet in it as one-tap buttons, and a creature search with a quantity. Everything added
 * joins in initiative order and is kept on the encounter.
 */
export function AddToFight({ onClose }: { onClose(): void }) {
  const pcs = useCampaignStore((s) => s.current?.pcs ?? NO_PCS);
  const npcs = useCampaignStore((s) => s.current?.npcs ?? NO_NPCS);
  const combatants = useCombatStore((s) => s.state?.combatants ?? NO_COMBATANTS);
  const addToFight = useCombatStore((s) => s.addToFight);

  const fightingPcs = new Set(combatants.flatMap((c) => (c.ref.kind === 'pc' ? [c.ref.pcId] : [])));
  const fightingNpcs = new Set(
    combatants.flatMap((c) => (c.ref.kind === 'npc' ? [c.ref.npcId] : [])),
  );
  const waitingPcs = pcs.filter((p) => !fightingPcs.has(p.id));
  const waitingNpcs = npcs.filter((n) => (n.recordRef || n.hp) && !fightingNpcs.has(n.id));

  const addCreature = async (row: CompendiumRow, quantity: number) => {
    const record = await window.trifold.compendium.get(row.id).catch(() => null);
    const cache = searchRowCache(row, record);
    const template: CombatantTemplate = {
      id: ulid(),
      ref: { kind: 'record', ref: recordRefOfRow(row), name: row.displayName },
      quantity,
      role: 'enemy',
      hidden: false,
      cache,
    };
    await addToFight(template);
  };

  return (
    <div className="card add-to-fight" role="region" aria-label="Add to the fight">
      <div className="row">
        <h3>Add to the fight</h3>
        <span className="spacer" />
        <button
          type="button"
          className="chrome-btn xs"
          aria-label="Close add to fight"
          title="Close"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <AddPanel
        pcs={waitingPcs}
        npcs={waitingNpcs}
        withQuantity
        autoFocus
        onAddPcs={(ids) => {
          // One at a time: each add saves the encounter's templates from the last one's result.
          void (async () => {
            for (const p of waitingPcs.filter((x) => ids.includes(x.id))) {
              await addToFight({
                id: ulid(),
                ref: { kind: 'pc', pcId: p.id, name: p.name },
                quantity: 1,
                role: 'ally',
                hidden: false,
              });
            }
          })();
        }}
        onAddNpc={(n) =>
          void addToFight({
            id: ulid(),
            ref: { kind: 'npc', npcId: n.id, name: n.name },
            quantity: 1,
            role: 'enemy',
            hidden: false,
          })
        }
        onAddCreature={addCreature}
      />
    </div>
  );
}
