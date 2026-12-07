import type { ReactNode } from 'react';
import type { CreatureView, TableIntent } from '@trifold/api';
import type { ConditionInstance } from '@trifold/schema';
import { TURN_TEXT } from '../../../playerUi/creatures';
import { HeldConditions } from '../campaign/HeldConditions';
import { HpChip, HpEditor, type HpChange } from '../campaign/HpBetweenFights';

/**
 * One of the player's creatures as the table has it (docs/PLAYER-MODE.md, "My characters and
 * Sheets"): its HP and conditions on one line, on its row in My characters and above its sheet.
 * Built like the GM's party rows (ADR 0055): HP is a button that opens the Damage / Heal / Temp
 * HP / Set editor under the line, conditions add from a plus. Nothing is changed here: every
 * change is the request a phone would send.
 */

/** What the HP editor's change is as a request to the table (PLAYER-CONNECTOR.md, intents). */
export function hpIntent(creature: CreatureView, change: HpChange, amount: number): TableIntent {
  switch (change) {
    case 'damage':
      return { kind: 'hp', delta: -amount };
    case 'heal':
      return { kind: 'hp', delta: amount };
    case 'temp':
      return { kind: 'setTemp', value: amount };
    case 'set': {
      // Current HP travels as a change, so a GM's damage at the same moment is not undone.
      const hp = creature.hp;
      return { kind: 'hp', delta: hp ? Math.min(hp.max, amount) - hp.current : 0 };
    }
  }
}

/** The requests that turn one list of conditions into another: what the row's badges changed. */
export function conditionIntents(
  before: readonly { id: string; name: string }[],
  after: readonly { id: string; name: string; level?: number }[],
): TableIntent[] {
  const had = new Set(before.map((c) => c.id));
  const kept = new Set(after.map((c) => c.id));
  const added = after.filter((c) => !had.has(c.id));
  // Adding Exhaustion replaces the level there was: the table does that itself.
  const replaced = new Set(added.map((c) => c.name));
  return [
    ...before
      .filter((c) => !kept.has(c.id) && !replaced.has(c.name))
      .map((c): TableIntent => ({ kind: 'removeCondition', id: c.id })),
    ...added.map((c): TableIntent => ({
      kind: 'addCondition',
      name: c.name,
      ...(c.level ? { level: c.level } : {}),
    })),
  ];
}

/** "Your turn" or "You’re next", lit while it is the creature's turn. */
export function TurnBadge({ turn }: { turn: NonNullable<CreatureView['turn']> }) {
  return (
    <span className={`badge${turn === 'now' ? ' on' : ''}`} role="status">
      {TURN_TEXT[turn]}
    </span>
  );
}

/** What makes the line live: whether the HP editor is open, and where requests go. */
export interface LiveCreature {
  hpOpen: boolean;
  onToggleHp(): void;
  onCloseHp(): void;
  send(intent: TableIntent): void;
}

/**
 * The status line, and the HP editor under it while that is open. With `live`, what the table
 * lets the player change is a control; without it (not at the table) everything is said in
 * words. `children` end the line.
 */
export function CreatureStatus({
  creature,
  live,
  children,
}: {
  creature: CreatureView;
  live?: LiveCreature;
  children?: ReactNode;
}) {
  const conditions: ConditionInstance[] = creature.conditions.map((x) => ({
    ...x,
    appliedRound: 0,
  }));
  return (
    <>
      <div className="status-line">
        {live && creature.hp && creature.editable.hp ? (
          <HpChip
            name={creature.name}
            hp={creature.hp}
            open={live.hpOpen}
            onToggle={live.onToggleHp}
          />
        ) : (
          <span className="muted small">
            {creature.hp ? `HP ${creature.hp.current}/${creature.hp.max}` : 'HP not tracked'}
          </span>
        )}
        {live && creature.editable.conditions ? (
          <HeldConditions
            name={creature.name}
            conditions={conditions}
            onChange={(next) => {
              for (const intent of conditionIntents(creature.conditions, next)) live.send(intent);
            }}
          />
        ) : (
          creature.conditions.map((x) => (
            <span key={x.id} className="badge warn">
              {x.name}
              {x.level ? ` ${x.level}` : ''}
            </span>
          ))
        )}
        {children}
      </div>
      {live?.hpOpen && creature.hp && (
        <HpEditor
          name={creature.name}
          hp={creature.hp}
          onChange={(change, amount) => live.send(hpIntent(creature, change, amount))}
          onClose={live.onCloseHp}
        />
      )}
    </>
  );
}
