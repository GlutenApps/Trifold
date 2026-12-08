import type { ReactNode } from 'react';
import { useCombatStore, type DamageTarget } from '../../stores/combatStore';
import { saveCallShares, type DamagePart, type Share, type TargetNote } from './combatParts';

/** What the damage pop-up is assigning: a rolled attack, a called save, or a typed amount. */
export interface DamageRequest {
  key: string;
  title: string;
  detail?: ReactNode;
  sourceId?: string;
  /** Rolled parts are fixed; without them the DM types the amount and type. */
  parts?: DamagePart[];
  amount?: number;
  type?: string;
  initial: Record<string, Share>;
  /** A save result (creatures) or save bonus (PCs) shown beside each target. */
  notes?: Record<string, TargetNote>;
  apply(targets: DamageTarget[], parts: DamagePart[]): void;
  dismiss(): void;
}

/** Damage several from a drawer: a typed amount and type, aimed first at that combatant. */
export interface ManualDamage {
  key: string;
  amount: number;
  type: string;
  targetId: string;
}

/** Builds the pop-up's request: a typed amount first, then a called save, then rolled damage. */
export function useDamageRequest(
  manual: ManualDamage | null,
  clearManual: () => void,
): { request: DamageRequest | null; queued: number } {
  const pending = useCombatStore((s) => s.pendingDamage);
  const call = useCombatStore((s) => s.saveCall);
  const store = useCombatStore();
  const queued = pending.length + (call ? 1 : 0) + (manual ? 1 : 0);

  if (manual) {
    return {
      queued,
      request: {
        key: manual.key,
        title: 'Damage several',
        amount: manual.amount,
        type: manual.type,
        initial: { [manual.targetId]: 'full' },
        apply: (targets, parts) => {
          store.damageTargets(targets, parts);
          clearManual();
        },
        dismiss: clearManual,
      },
    };
  }

  if (call) {
    const { initial, notes } = saveCallShares(call);
    return {
      queued,
      request: {
        key: call.id,
        title: `${call.sourceName} — ${call.featureName}`,
        detail: `DC ${call.dc} ${call.ability.toUpperCase()} save · ${call.halfOnSuccess ? 'half on success' : 'no damage on success'}`,
        sourceId: call.sourceId,
        initial,
        notes,
        apply: (targets, parts) =>
          store.applySaveDamage(parts[0]?.amount ?? 0, parts[0]?.type, targets),
        dismiss: store.clearSaveCall,
      },
    };
  }

  const p = pending[0];
  if (!p) return { request: null, queued };
  return {
    queued,
    request: {
      key: p.id,
      title: `${p.sourceName} — ${p.featureName}`,
      detail: p.hit ? (
        <span className={p.hit.crit ? 'crit' : p.hit.fumble ? 'fumble' : ''}>
          To hit {p.hit.total}
          {p.hit.crit ? ' (crit)' : p.hit.fumble ? ' (natural 1)' : ''}
        </span>
      ) : undefined,
      sourceId: p.sourceId,
      parts: p.parts,
      initial: {},
      apply: (targets) => store.applyPendingDamage(p.id, targets),
      dismiss: () => store.dismissPendingDamage(p.id),
    },
  };
}
