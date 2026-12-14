import { useState, type ReactNode } from 'react';
import {
  changeSheetHp,
  hitDice,
  longRest,
  restStatus,
  scoreModifier,
  sheetHp,
  shortRest,
  spendHitDie,
  type HitDie,
  type HitDieLookup,
  type RestResult,
} from '@trifold/rules';
import type { CharacterEdition, Sheet } from '@trifold/schema';
import { Section } from './sheetParts';
import { rollOnSheet } from './sheetRolls';

/**
 * Resources on a Trifold sheet (ADR 0074; their look, ADR 0080): limited-use features, items'
 * charges, hit dice and Heroic Inspiration as rows of pips, and the Short rest and Long rest
 * buttons. Spell slots are not rows here: the sheet draws them on each spell level, with `Pips`.
 * At a table HP and death saves stay the table's: spending a hit die sends its healing there
 * (`onHeal`). On the Library sheet away from a table (`hpAway`, ADR 0090) it heals the sheet's
 * own HP, and a long rest restores it; otherwise it only says the total.
 */

/**
 * Something the sheet did that is not a roll (a rest, a hit die, a cast), to say where the last
 * roll shows. `undo` puts the sheet back as it was.
 */
export interface SheetEvent {
  label: string;
  /** A number to show where a roll's total goes (a hit die's healing). */
  total?: number;
  detail: string;
  /**
   * The whole sheet as it was before. It is only good while nothing else has changed the sheet:
   * any other change drops it (`withoutUndo`), or Undo would take that change back as well.
   */
  undo?: Sheet;
}

/** The event with nothing to undo, for when the sheet has changed since. */
export function withoutUndo<E extends SheetEvent>(event: E): E {
  if (!event.undo) return event;
  const next = { ...event };
  delete next.undo;
  return next;
}

/**
 * A row of pips (ADR 0080): a filled dot is one left, a hollow one is spent. With `onChange`
 * each is a button, a dot in a round target that lights on hover: pressing a filled one spends
 * one, pressing a hollow one gives one back. Without it the dots are smaller and inert, so a
 * read-only sheet shows the count without looking pressable.
 */
export function Pips({
  label,
  max,
  used,
  onChange,
}: {
  /** One of them, as a screen reader names it: "Level 1 slot", "Channel Divinity use". */
  label: string;
  max: number;
  used: number;
  onChange?: ((used: number) => void) | null | undefined;
}) {
  const spent = Math.min(max, Math.max(0, used));
  const left = max - spent;
  return (
    <span
      className={`sh-pips${onChange ? '' : ' static'}`}
      role="group"
      aria-label={`${label}: ${left} of ${max} left`}
    >
      {Array.from({ length: max }, (_, i) => {
        const on = i < left;
        return onChange ? (
          <button
            key={i}
            type="button"
            className={`sh-pip${on ? ' on' : ''}`}
            aria-pressed={!on}
            aria-label={`${label} ${i + 1}, ${on ? 'available' : 'used'}`}
            title={on ? 'Mark one used' : 'Get one back'}
            onClick={() => onChange(on ? spent + 1 : spent - 1)}
          />
        ) : (
          <span key={i} className={`sh-pip${on ? ' on' : ''}`} aria-hidden="true" />
        );
      })}
    </span>
  );
}

/** One resource: its name and what it is at, then its pips. */
function ResourceRow({ name, sub, pips }: { name: string; sub: string; pips: ReactNode }) {
  return (
    <div className="res-row">
      <span className="res-id">
        <span className="res-name">{name}</span>
        <span className="res-sub">{sub}</span>
      </span>
      {pips}
    </div>
  );
}

export function ResourcesSection({
  sheet,
  latest,
  edition,
  onChange,
  onHeal,
  hpAway,
  spendOff,
  onSaid,
  dieOf,
  actor,
  actorId,
}: {
  /** The sheet as drawn. */
  sheet: Sheet;
  /**
   * The sheet as it is now, which every change is made to: two quick changes before the sheet is
   * drawn again would otherwise both start from the drawn sheet, and the second would undo the first.
   */
  latest(): Sheet;
  edition: CharacterEdition;
  onChange(next: Sheet): void;
  /** At the table: sends a hit die's healing as an HP change. */
  onHeal?(amount: number): void;
  /**
   * Away from a table (ADR 0090), the sheet's max HP: a hit die heals the sheet's own HP and a
   * long rest restores it, with temporary HP, death saves and a level of exhaustion.
   */
  hpAway?: number;
  /**
   * Why a hit die cannot be spent here, when its healing could go nowhere: a table holds the
   * character's HP and this sheet cannot send to it.
   */
  spendOff?: string | undefined;
  /** Where to say what a rest or a hit die did. */
  onSaid(event: SheetEvent): void;
  /** Each class's hit die from its definition; without it, the class's name decides. */
  dieOf?: HitDieLookup;
  /** Whose sheet it is, as the roll log names who spent a hit die. */
  actor: string;
  actorId?: string;
}) {
  const [confirmLong, setConfirmLong] = useState(false);
  const limited = sheet.features.filter((f) => f.uses);
  const pools = hitDice(sheet, dieOf);

  const rest = (kind: 'short' | 'long') => {
    const now = latest();
    const out: RestResult = kind === 'short' ? shortRest(now) : longRest(now, edition, dieOf);
    let next = out.sheet;
    const restored = [...out.restored];
    if (kind === 'long' && hpAway !== undefined) {
      const hurt = sheetHp(now, hpAway).current < hpAway || !!now.status?.tempHp;
      next = restStatus(next);
      if (hurt) restored.unshift('HP');
    }
    onChange(next);
    onSaid({
      label: kind === 'short' ? 'Short rest' : 'Long rest',
      detail: restored.length ? `${restored.join(', ')} back` : 'nothing was spent',
      undo: now,
    });
  };

  const spend = (die: HitDie) => {
    // The die is rolled here and logged here, never at the table, even with Table rolls on: the
    // sheet needs the number at once. The log row shows the healing, the Constitution modifier in.
    const now = latest();
    const con = scoreModifier(now.abilities.con);
    const rollDie = (sides: number) =>
      rollOnSheet('Hit die', `1d${sides}${con === 0 ? '' : con > 0 ? `+${con}` : con}`, {
        actor,
        ...(actorId ? { actorId } : {}),
        atLeast: 1,
      }).dice[0]!.rolls[0]!;
    const out = spendHitDie(now, die, rollDie, dieOf);
    if (!out) return;
    const healed =
      hpAway !== undefined && !onHeal
        ? changeSheetHp(out.sheet, hpAway, 'heal', out.healed, edition)
        : null;
    onChange(healed ? healed.sheet : out.sheet);
    onHeal?.(out.healed);
    onSaid({
      label: 'Hit die',
      total: out.healed,
      detail: `rolled ${out.rolled} on a d${die}, ${out.healed} HP${
        onHeal
          ? ', sent to the table'
          : healed
            ? `, now ${healed.hp.current}/${healed.hp.max}`
            : '; add it to your hit points'
      }`,
    });
  };

  return (
    <Section title="Resources" className="resources" testId="resources">
      <div className="res-rows">
        <ResourceRow
          name="Heroic Inspiration"
          sub={sheet.inspiration ? 'Ready to use' : 'None right now'}
          pips={
            <Pips
              label="Heroic Inspiration"
              max={1}
              used={sheet.inspiration ? 0 : 1}
              onChange={(used) => onChange({ ...latest(), inspiration: used === 0 })}
            />
          }
        />
        {limited.map((f) => {
          const uses = f.uses!;
          const used = Math.min(uses.max, uses.used);
          return (
            <ResourceRow
              key={f.id}
              name={f.name || 'Feature'}
              sub={`${uses.reset === 'short' ? 'Short rest' : 'Long rest'}, ${uses.max - used} of ${uses.max} left`}
              pips={
                <Pips
                  label={`${f.name || 'Feature'} use`}
                  max={uses.max}
                  used={used}
                  onChange={(n) => {
                    const now = latest();
                    onChange({
                      ...now,
                      features: now.features.map((x) =>
                        x.id === f.id && x.uses ? { ...x, uses: { ...x.uses, used: n } } : x,
                      ),
                    });
                  }}
                />
              }
            />
          );
        })}
        {sheet.equipment
          .filter((item) => item.uses)
          .map((item) => {
            const uses = item.uses!;
            const used = Math.min(uses.max, uses.used);
            const back =
              uses.reset === 'short' ? 'Short rest' : uses.reset === 'long' ? 'Long rest' : 'Dawn';
            return (
              <ResourceRow
                key={item.id}
                name={item.name || 'Item'}
                sub={`${back}, ${uses.max - used} of ${uses.max} charges left`}
                pips={
                  <Pips
                    label={`${item.name || 'Item'} charge`}
                    max={uses.max}
                    used={used}
                    onChange={(n) => {
                      const now = latest();
                      onChange({
                        ...now,
                        equipment: now.equipment.map((x) =>
                          x.id === item.id && x.uses ? { ...x, uses: { ...x.uses, used: n } } : x,
                        ),
                      });
                    }}
                  />
                }
              />
            );
          })}
        {pools.map((p) => (
          <ResourceRow
            key={`hd${p.die}`}
            name="Hit dice"
            sub={`${p.left} of ${p.total} d${p.die} left`}
            pips={
              <Pips
                label={`Hit die d${p.die}`}
                max={p.total}
                used={p.total - p.left}
                onChange={(n) => {
                  const now = latest();
                  onChange({ ...now, hitDiceUsed: { ...now.hitDiceUsed, [p.die]: n } });
                }}
              />
            }
          />
        ))}
      </div>

      {confirmLong ? (
        <div
          className="res-actions inline-confirm"
          role="group"
          aria-label="Take a long rest?"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setConfirmLong(false);
            }
          }}
        >
          <span className="muted small res-question">
            Take a long rest? Spell slots, uses and hit dice come back.
          </span>
          <button
            type="button"
            className="btn small primary"
            onClick={() => {
              setConfirmLong(false);
              rest('long');
            }}
          >
            Long rest
          </button>
          <button
            type="button"
            className="btn small"
            autoFocus
            onClick={() => setConfirmLong(false)}
          >
            Keep
          </button>
        </div>
      ) : (
        <div className="res-actions">
          {pools.map((p) => (
            <button
              key={p.die}
              type="button"
              className="btn"
              disabled={p.left === 0 || !!spendOff}
              title={
                spendOff
                  ? spendOff
                  : p.left === 0
                    ? `No d${p.die} hit dice left`
                    : `Roll a d${p.die} plus Constitution${onHeal ? ' and heal at the table' : ''}`
              }
              onClick={() => spend(p.die)}
            >
              Spend a d{p.die}
            </button>
          ))}
          <button type="button" className="btn" onClick={() => rest('short')}>
            Short rest
          </button>
          <button type="button" className="btn" onClick={() => setConfirmLong(true)}>
            Long rest
          </button>
        </div>
      )}
    </Section>
  );
}
