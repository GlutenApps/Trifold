import { useState } from 'react';
import { ABILITIES } from '@trifold/schema';
import type { Combatant } from '@trifold/schema';
import {
  CONDITION_NAMES,
  isStable,
  nextExhaustionLevel,
  normalizeKey,
  ordinal,
  TRACKER_ONLY_CONDITIONS,
} from '@trifold/rules';
import { navigate } from '../../navigate';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { Icon } from '../shell/icons';
import { DeathPips } from '../character/AwayStatus';
import { hk } from '../../platform';
import { conditionDuration, DAMAGE_TYPES, type DurationKind } from './combatParts';

/**
 * The lanes of a combatant's drawer (CombatantDrawer), one component each: HP, conditions,
 * concentration, spell slots and other resources. Each returns its label and its body as
 * siblings, for the drawer's two-column `lanes` grid.
 */

const CONDITIONS = CONDITION_NAMES;
/** Markers the tracker keeps that have no rules text in the compendium (DESIGN.md §7.3). */
const TRACKER_ONLY = TRACKER_ONLY_CONDITIONS;

/**
 * Opens a condition's rules in the Compendium tab through the deep link (ADR 0017), preferring
 * the campaign's edition. Resolves to a message when no enabled source has it.
 */
async function openConditionRules(name: string): Promise<string | null> {
  const matches = await window.trifold.compendium.findByKey('condition', normalizeKey(name));
  const preferred = useCampaignStore.getState().current?.campaign.preferredEdition;
  const pick = matches.find((m) => m.edition === preferred) ?? matches[0];
  if (!pick) return `No rules text for ${name} in the enabled sources.`;
  navigate({ type: 'record', id: pick.id });
  return null;
}

/**
 * Damage, healing and temp HP by a typed amount, Damage several, and at 0 HP the death saves:
 * rolled here, or set by hand from the pips for a save rolled at the table or a correction.
 */
export function HpLane({
  c,
  onAssign,
}: {
  c: Combatant;
  onAssign(amount: number, type: string): void;
}) {
  const store = useCombatStore();
  const [amount, setAmount] = useState('');
  const [type, setType] = useState('');
  const n = Number.parseInt(amount, 10);
  const valid = Number.isFinite(n) && n > 0;
  return (
    <>
      <span className="lane-label">HP</span>
      <div className="lane-line">
        <input
          type="number"
          aria-label="Amount"
          className="narrow hp-amount"
          placeholder="amount"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && valid) {
              store.damage(c.id, n, type || undefined);
              setAmount('');
            }
          }}
        />
        <select aria-label="Damage type" value={type} onChange={(e) => setType(e.target.value)}>
          {DAMAGE_TYPES.map((t) => (
            <option key={t} value={t}>
              {t || 'any type'}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn primary"
          disabled={!valid}
          title={`Deal the damage (${hk('Enter')} in the amount)`}
          onClick={() => {
            store.damage(c.id, n, type || undefined);
            setAmount('');
          }}
        >
          Damage
        </button>
        <span className="icon-toolbar" role="group" aria-label="Other HP changes">
          <button
            type="button"
            className="chrome-btn"
            disabled={!valid}
            aria-label="Heal"
            title="Heal this amount"
            onClick={() => {
              store.heal(c.id, n);
              setAmount('');
            }}
          >
            <Icon name="heart" />
          </button>
          <button
            type="button"
            className="chrome-btn"
            disabled={!valid}
            aria-label="Temp HP"
            title="Give this much temporary HP"
            onClick={() => {
              store.tempHp(c.id, n);
              setAmount('');
            }}
          >
            <Icon name="shield" />
          </button>
          <button
            type="button"
            className="chrome-btn"
            disabled={!valid}
            aria-label="Damage several"
            title="Deal this damage to several combatants, full or half each"
            onClick={() => {
              onAssign(n, type);
              setAmount('');
            }}
          >
            <Icon name="fanout" />
          </button>
        </span>
      </div>
      {c.deathSaves && !c.dead && (
        <>
          <span className="lane-label">Death saves</span>
          <div className="lane-line">
            <DeathPips
              label="Success"
              count={c.deathSaves.successes}
              onSet={(successes) =>
                store.setDeathSaves(c.id, { successes, failures: c.deathSaves!.failures })
              }
            />
            <DeathPips
              label="Failure"
              count={c.deathSaves.failures}
              onSet={(failures) =>
                store.setDeathSaves(c.id, { successes: c.deathSaves!.successes, failures })
              }
            />
            {!isStable(c.deathSaves) && (
              <button type="button" className="btn" onClick={() => store.deathSave(c.id)}>
                Death save
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
}

/** The combatant's conditions, removed with a click, and a condition to add with its duration. */
export function ConditionsLane({ c }: { c: Combatant }) {
  const store = useCombatStore();
  const [condition, setCondition] = useState('Frightened');
  const [rulesMissing, setRulesMissing] = useState<string | null>(null);
  const [durationKind, setDurationKind] = useState<DurationKind>('none');
  const [rounds, setRounds] = useState('1');
  const [saveAbility, setSaveAbility] = useState('con');
  const [saveDc, setSaveDc] = useState('13');

  const duration = () =>
    conditionDuration({
      kind: durationKind,
      rounds,
      saveAbility,
      saveDc,
      turnOwnerId: store.state?.combatants[store.state.turnIndex]?.id ?? c.id,
    });

  return (
    <>
      <span className="lane-label">Conditions</span>
      <div className="lane-body">
        {c.conditions.length > 0 && (
          <div className="lane-line">
            {c.conditions.map((k) => (
              <button
                key={k.id}
                type="button"
                className="badge warn clickable condition-chip"
                aria-label={`Remove ${k.name}`}
                title="Remove"
                onClick={() => store.removeCondition(c.id, k.id)}
              >
                {k.name}
                {k.level ? ` ${k.level}` : ''}
                <Icon name="close" />
              </button>
            ))}
          </div>
        )}
        <div className="lane-line">
          <select
            aria-label="Condition"
            value={condition}
            onChange={(e) => setCondition(e.target.value)}
          >
            {CONDITIONS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
          <select
            aria-label="Duration"
            value={durationKind}
            onChange={(e) => setDurationKind(e.target.value as typeof durationKind)}
          >
            <option value="none">no duration</option>
            <option value="rounds">rounds</option>
            <option value="untilStartOfTurn">until start of active turn</option>
            <option value="untilEndOfTurn">until end of active turn</option>
            <option value="untilSave">until save</option>
          </select>
          {durationKind === 'rounds' && (
            <input
              type="number"
              step={1}
              min={1}
              className="narrow"
              aria-label="Rounds"
              value={rounds}
              onChange={(e) => setRounds(e.target.value)}
            />
          )}
          {durationKind === 'untilSave' && (
            <>
              <select
                aria-label="Save ability"
                value={saveAbility}
                onChange={(e) => setSaveAbility(e.target.value)}
              >
                {ABILITIES.map((a) => (
                  <option key={a} value={a}>
                    {a.toUpperCase()}
                  </option>
                ))}
              </select>
              <input
                type="number"
                step={1}
                className="narrow"
                aria-label="Save DC"
                value={saveDc}
                onChange={(e) => setSaveDc(e.target.value)}
              />
            </>
          )}
          <button
            type="button"
            className="chrome-btn"
            aria-label="Add condition"
            title="Add the condition"
            onClick={() => {
              // Exhaustion goes up a level each time it is added, and stays at 6.
              const level =
                condition === 'Exhaustion' ? nextExhaustionLevel(c.conditions) : undefined;
              store.addCondition(c.id, condition, duration(), level);
            }}
          >
            <Icon name="plus" />
          </button>
          <button
            type="button"
            className="chrome-btn"
            aria-label={`Rules for ${condition}`}
            title={
              TRACKER_ONLY.has(condition)
                ? 'A tracker marker; it has no rules text'
                : `Open ${condition} in the compendium`
            }
            disabled={TRACKER_ONLY.has(condition)}
            onClick={() => {
              void openConditionRules(condition).then(setRulesMissing);
            }}
          >
            <Icon name="tome" />
          </button>
        </div>
        {rulesMissing && (
          <p className="muted small" role="status">
            {rulesMissing}
          </p>
        )}
      </div>
    </>
  );
}

/** What the combatant concentrates on, ended with a click, or a spell to start on. */
export function ConcentrationLane({ c }: { c: Combatant }) {
  const store = useCombatStore();
  const [concentrationOn, setConcentrationOn] = useState('');
  return (
    <>
      <span className="lane-label">Concentration</span>
      <div className="lane-line">
        {c.concentrating ? (
          <button
            type="button"
            className="badge save clickable condition-chip"
            aria-label={`Stop concentrating on ${c.concentrating.on}`}
            title="Stop concentrating"
            onClick={() => store.setConcentration(c.id, null)}
          >
            {c.concentrating.on}
            <Icon name="close" />
          </button>
        ) : (
          <input
            type="text"
            className="lane-grow"
            aria-label="Concentrating on"
            placeholder={`spell, then ${hk('Enter')}`}
            value={concentrationOn}
            onChange={(e) => setConcentrationOn(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && concentrationOn.trim()) {
                store.setConcentration(c.id, concentrationOn.trim());
                setConcentrationOn('');
              }
            }}
          />
        )}
      </div>
    </>
  );
}

/** Spell slots as pips, one per slot, for a combatant that has any. */
export function SlotsLane({ c }: { c: Combatant }) {
  const store = useCombatStore();
  if (!c.counters.some((k) => k.kind === 'spellSlot')) return null;
  return (
    <>
      <span className="lane-label">Slots</span>
      <div className="lane-line counters slot-tracker" data-testid="slot-tracker">
        {c.counters
          .filter((k) => k.kind === 'spellSlot')
          .map((k) => (
            <span
              key={k.id}
              className="slot-level"
              title={`${k.name}: ${k.current} of ${k.max} left`}
            >
              <span className="slot-label">{ordinal(k.level ?? 0)}</span>
              {Array.from({ length: k.max }, (_, i) => {
                const available = i < k.current;
                return (
                  <button
                    key={i}
                    type="button"
                    className={`slot-pip${available ? ' available' : ' spent'}`}
                    aria-label={`${available ? 'Spend' : 'Restore'} level ${k.level} slot`}
                    aria-pressed={!available}
                    onClick={() => store.useCounter(c.id, k.id, available ? -1 : 1)}
                  />
                );
              })}
            </span>
          ))}
      </div>
    </>
  );
}

/** Counters other than slots, used and restored one at a time, and recharge features. */
export function ResourcesLane({ c }: { c: Combatant }) {
  const store = useCombatStore();
  if (!(c.counters.some((k) => k.kind !== 'spellSlot') || c.recharges.length > 0)) return null;
  return (
    <>
      <span className="lane-label">Resources</span>
      <div className="lane-line counters">
        {c.counters
          .filter((k) => k.kind !== 'spellSlot')
          .map((k) => (
            <span key={k.id} className="counter">
              {k.name} {k.current}/{k.max}
              <button
                type="button"
                className="chrome-btn xs"
                aria-label={`Use one ${k.name}`}
                title={`Use one ${k.name}`}
                onClick={() => store.useCounter(c.id, k.id, -1)}
              >
                <Icon name="minus" />
              </button>
              <button
                type="button"
                className="chrome-btn xs"
                aria-label={`Restore one ${k.name}`}
                title={`Restore one ${k.name}`}
                onClick={() => store.useCounter(c.id, k.id, 1)}
              >
                <Icon name="plus" />
              </button>
            </span>
          ))}
        {c.recharges.map((r) => (
          <span key={r.id} className={`counter${r.available ? '' : ' spent'}`}>
            {r.featureName}: {r.available ? 'ready' : `recharges on ${r.min}+`}
            {r.available && (
              <button
                type="button"
                className="chrome-btn xs"
                aria-label={`Use ${r.featureName}`}
                title={`Use ${r.featureName} (it recharges on ${r.min}+)`}
                onClick={() => store.spendRecharge(c.id, r.id)}
              >
                <Icon name="play" />
              </button>
            )}
          </span>
        ))}
      </div>
    </>
  );
}
