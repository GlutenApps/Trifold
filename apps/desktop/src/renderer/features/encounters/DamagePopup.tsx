import { useEffect, useRef, useState } from 'react';
import type { Combatant } from '@trifold/schema';
import { HORDE_HIT_MEMBERS, hordeStanding } from '@trifold/rules';
import { comboOf, registerHotkey } from '../../hotkeys';
import { useCombatStore } from '../../stores/combatStore';
import { Icon } from '../shell/icons';
import { hk } from '../../platform';
import {
  affinity,
  chosenTargets,
  DAMAGE_TYPES,
  hpClass,
  partTotals,
  SHARES,
  typedParts,
  type Share,
} from './combatParts';
import type { DamageRequest } from './useDamageRequest';

const NO_COMBATANTS: Combatant[] = [];

/**
 * Assigns one damage roll to any number of combatants, full or half each. It floats over the
 * tracker without a backdrop or focus trap, so the fight stays usable while it is open
 * (CLAUDE.md: no modal dialogs during combat).
 */
export function DamagePopup({ request, queued }: { request: DamageRequest; queued: number }) {
  const combatants = useCombatStore((s) => s.state?.combatants ?? NO_COMBATANTS);
  const [shares, setShares] = useState<Record<string, Share>>(request.initial);
  const [amount, setAmount] = useState(request.amount ? String(request.amount) : '');
  const [type, setType] = useState(request.type ?? '');
  // Members of a horde inside an area effect (ADR 0052); 1 is a single attack.
  const [caught, setCaught] = useState<Record<string, number>>({});
  const ref = useRef<HTMLDivElement>(null);
  const targets = combatants.filter((c) => !c.isLair && !c.dead && c.id !== request.sourceId);
  const parts = request.parts ?? typedParts(amount, type);
  const { total, halfTotal, types } = partTotals(parts);
  const chosen = chosenTargets(targets, shares, caught);
  const canApply = chosen.length > 0 && parts.length > 0;
  const apply = () => {
    if (canApply) request.apply(chosen, parts);
  };
  const applyRef = useRef(apply);
  applyRef.current = apply;

  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);

  useEffect(
    () =>
      registerHotkey({
        id: 'combat.applyDamage',
        combo: comboOf('combat.applyDamage'),
        description: 'Apply the damage in the pop-up',
        run: () => applyRef.current(),
      }),
    [],
  );

  const setAll = (share: Share) => setShares(Object.fromEntries(targets.map((c) => [c.id, share])));

  return (
    <div
      ref={ref}
      className="damage-popup"
      role="dialog"
      aria-modal="false"
      aria-labelledby="damage-popup-title"
      data-testid="damage-popup"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          request.dismiss();
        }
      }}
    >
      <div className="row popup-head">
        <strong id="damage-popup-title">{request.title}</strong>
        {queued > 1 && <span className="badge">1 of {queued}</span>}
        <span className="spacer" />
        <button
          type="button"
          className="chrome-btn xs"
          aria-label="Dismiss damage"
          title={`Dismiss (${hk('Escape')})`}
          onClick={request.dismiss}
        >
          <Icon name="close" />
        </button>
      </div>
      {request.detail && <div className="muted small popup-detail">{request.detail}</div>}
      {request.parts ? (
        <div className="popup-total">
          {request.parts.map((x) => `${x.amount}${x.type ? ` ${x.type}` : ''}`).join(' + ')}
          {request.parts.length > 1 ? ` = ${total}` : ''}
          <span className="muted"> · half {halfTotal}</span>
        </div>
      ) : (
        <div className="row">
          <input
            type="number"
            className="narrow"
            aria-label="Damage amount"
            placeholder="damage"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <select
            aria-label="Damage type for all targets"
            value={type}
            onChange={(e) => setType(e.target.value)}
          >
            {DAMAGE_TYPES.map((t) => (
              <option key={t} value={t}>
                {t || 'any type'}
              </option>
            ))}
          </select>
          {total > 0 && <span className="muted">half {halfTotal}</span>}
        </div>
      )}
      <div className="row popup-quick">
        <span className="muted small">Set all</span>
        <button type="button" className="btn small" onClick={() => setAll('full')}>
          Full
        </button>
        <button type="button" className="btn small" onClick={() => setAll('half')}>
          Half
        </button>
        <button type="button" className="btn small" onClick={() => setAll('none')}>
          None
        </button>
      </div>
      <div className="damage-targets" role="group" aria-label="Targets">
        {targets.map((c) => {
          const share = shares[c.id] ?? 'none';
          const note = request.notes?.[c.id];
          const tag = affinity(c, types);
          return (
            <div
              key={c.id}
              className={`dmg-target role-${c.role}${share !== 'none' ? ' assigned' : ''}`}
            >
              <span className="dmg-name">
                <span className="dmg-label">{c.name}</span>
                <span className={hpClass(c)}>
                  {c.hp.current}/{c.hp.max}
                  {c.hp.temp > 0 ? ` +${c.hp.temp}` : ''}
                </span>
                {note && (
                  <span
                    className={`badge${note.success === true ? ' save' : note.success === false ? ' warn' : ''}`}
                    title={note.title}
                  >
                    {note.text}
                  </span>
                )}
                {tag && <span className="badge">{tag}</span>}
              </span>
              <span className="seg" role="group" aria-label={`Damage to ${c.name}`}>
                {SHARES.map((s) => (
                  <button
                    key={s.share}
                    type="button"
                    className="btn small"
                    aria-label={s.name(c.name)}
                    aria-pressed={share === s.share}
                    onClick={() => setShares({ ...shares, [c.id]: s.share })}
                  >
                    {s.label}
                  </button>
                ))}
              </span>
              {c.horde && share !== 'none' && (
                <HordeCaught
                  combatant={c}
                  value={caught[c.id] ?? 1}
                  onChange={(v) => setCaught({ ...caught, [c.id]: v })}
                />
              )}
            </div>
          );
        })}
      </div>
      <div className="row popup-foot">
        <span className="muted small">
          {chosen.length === 0 ? 'Pick who takes it' : `${chosen.length} selected`}
        </span>
        <span className="spacer" />
        <button type="button" className="btn" onClick={request.dismiss}>
          Dismiss
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={!canApply}
          title={`Apply (${hk(comboOf('combat.applyDamage'))})`}
          onClick={apply}
        >
          Apply
        </button>
      </div>
    </div>
  );
}

/**
 * How many of a horde's members an area effect catches (ADR 0052): each takes the damage, up to
 * one member's hit points. A single attack leaves it at 1. Shown under a horde chosen in the
 * damage pop-up, with a line saying what it is for.
 */
function HordeCaught({
  combatant: c,
  value,
  onChange,
}: {
  combatant: Combatant;
  value: number;
  onChange(v: number): void;
}) {
  if (!c.horde) return null;
  const standing = hordeStanding(c.hp.current, c.horde.memberHp, c.horde.size);
  return (
    <div className="dmg-caught" data-testid="horde-caught">
      <label className="row">
        <span>Members in the area</span>
        <input
          type="number"
          className="narrow"
          aria-label={`Members of ${c.name} in the area`}
          min={1}
          max={Math.max(1, standing)}
          value={value}
          onChange={(e) =>
            onChange(Math.max(1, Math.min(Math.max(1, standing), Number(e.target.value) || 1)))
          }
        />
        <span className="muted small">of {standing} standing</span>
      </label>
      <p className="muted small">
        For an area effect such as a Fireball: each member inside it takes the damage, up to{' '}
        {c.horde.memberHp} (one member&rsquo;s hit points). Leave it at 1 for a single hit, which
        fells at most {HORDE_HIT_MEMBERS} members.
      </p>
    </div>
  );
}
