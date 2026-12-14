import type { Combatant } from '@trifold/schema';
import { hordeStanding, isStable } from '@trifold/rules';
import { useCombatStore } from '../../stores/combatStore';
import { Icon } from '../shell/icons';
import { hpClass } from './combatParts';

/**
 * One combatant in the tracker's initiative list: initiative, name with its badges, HP and the
 * move up and down buttons. A click or Enter opens its drawer (CombatantDrawer) under it.
 */
export function CombatantRow({
  c,
  active,
  selected,
  open,
  onMap,
  onToggle,
}: {
  c: Combatant;
  active: boolean;
  selected: boolean;
  open: boolean;
  /** Tied to a token on the map in play. */
  onMap: boolean;
  onToggle(): void;
}) {
  const setInitiative = useCombatStore((s) => s.setInitiative);
  const rollInit = useCombatStore((s) => s.rollInitiativeFor);
  const move = useCombatStore((s) => s.move);
  return (
    <div
      className={`combatant-row role-${c.role}${active ? ' active' : ''}${selected ? ' selected' : ''}${open ? ' open' : ''}${c.dead ? ' dead' : ''}`}
      data-testid="combatant-row"
      onClick={onToggle}
      aria-current={active ? 'step' : undefined}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) onToggle();
      }}
    >
      <span className="init">
        <input
          type="number"
          aria-label={`Initiative for ${c.name}`}
          className="narrow"
          value={c.initiative ?? ''}
          placeholder="—"
          onClick={(e) => e.stopPropagation()}
          onChange={(e) =>
            setInitiative(c.id, e.target.value === '' ? null : Number(e.target.value))
          }
        />
        {c.initiative === null && !c.isLair && (
          <button
            type="button"
            className="chrome-btn xs"
            aria-label={`Roll initiative for ${c.name}`}
            title="Roll initiative"
            onClick={(e) => {
              e.stopPropagation();
              rollInit(c.id);
            }}
          >
            <Icon name="dice" />
          </button>
        )}
      </span>
      <span className="name">
        {c.name}
        {c.horde && (
          <span
            className="badge"
            data-testid="horde-standing"
            title="Members still standing: one attack roll for every three of them, each with those members' damage"
          >
            {hordeStanding(c.hp.current, c.horde.memberHp, c.horde.size)}/{c.horde.size} standing
          </span>
        )}
        {c.hidden && <span className="badge">hidden</span>}
        {onMap && (
          <span className="badge" title="On the map in play">
            map
          </span>
        )}
        {!c.revealed && c.ref.kind !== 'pc' && !c.isLair && (
          <span className="badge" title="Players see this name">
            {c.maskedName}
          </span>
        )}
        {c.concentrating && <span className="badge save">conc: {c.concentrating.on}</span>}
        {c.conditions.map((k) => (
          <span key={k.id} className="badge warn">
            {k.name}
            {k.level ? ` ${k.level}` : ''}
          </span>
        ))}
      </span>
      {!c.isLair && (
        <span className={hpClass(c)}>
          {c.dead ? 'dead' : `${c.hp.current}/${c.hp.max}`}
          {c.hp.temp > 0 ? ` +${c.hp.temp}` : ''}
          {c.deathSaves
            ? isStable(c.deathSaves)
              ? ' stable'
              : ` ☑${c.deathSaves.successes} ☒${c.deathSaves.failures}`
            : ''}
        </span>
      )}
      <span className="reorder">
        <button
          type="button"
          className="chrome-btn xs"
          aria-label={`Move ${c.name} up`}
          title="Move up"
          onClick={(e) => {
            e.stopPropagation();
            move(c.id, -1);
          }}
        >
          <Icon name="up" />
        </button>
        <button
          type="button"
          className="chrome-btn xs"
          aria-label={`Move ${c.name} down`}
          title="Move down"
          onClick={(e) => {
            e.stopPropagation();
            move(c.id, 1);
          }}
        >
          <Icon name="down" />
        </button>
      </span>
    </div>
  );
}
