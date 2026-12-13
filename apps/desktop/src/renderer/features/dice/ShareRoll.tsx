import type { SharedRoll } from '@trifold/rules';
import { useMessagesStore } from '../../stores/messagesStore';
import { isMyRoll, type RollLogEntry } from '../../stores/rollLogStore';
import { useShellStore } from '../../stores/shellStore';
import { useTableRollStore } from '../../stores/tableRollStore';
import { Icon } from '../shell/icons';

/**
 * Share on a roll in the roll log (ADR 0103): the roll goes into a conversation, picked in
 * Messages. The GM shares any roll in their log; a player shares their own, while at the table.
 * A player's table roll goes with the table's id for it, so the table shares its own record and
 * the card says it was rolled at the table; a roll made on the player's computer says so too.
 */
export function ShareRollButton({ entry }: { entry: RollLogEntry }) {
  const player = useShellStore((s) => s.role === 'player');
  const campaign = useMessagesStore((s) => !!s.campaignId);
  const atTable = useTableRollStore((s) => s.send !== null);
  // Another player's table roll is theirs to share.
  if (player && !isMyRoll(entry)) return null;
  const can = player ? atTable : campaign;
  return (
    <button
      type="button"
      className="chrome-btn xs"
      aria-label={`Share ${entry.label}`}
      disabled={!can}
      title={
        can
          ? 'Share this roll in a conversation'
          : player
            ? 'Share rolls while at your GM’s table, holding a character'
            : 'Open a campaign to share rolls'
      }
      onClick={() => {
        useShellStore.getState().closePop();
        useMessagesStore.getState().share(rollToShare(entry, player));
      }}
    >
      <Icon name="chat" />
    </button>
  );
}

/** A roll log entry as it is shared: a player's named by the table, the GM's by who rolled. */
export function rollToShare(entry: RollLogEntry, player: boolean): SharedRoll & { by?: string } {
  return {
    label: entry.label,
    expression: entry.expression,
    total: entry.total,
    faces: entry.faces,
    ...(entry.outcome ? { outcome: entry.outcome } : {}),
    ...(entry.source === 'table' && entry.tableId ? { tableId: entry.tableId } : {}),
    ...(player ? {} : { by: entry.actor ?? 'GM' }),
  };
}
