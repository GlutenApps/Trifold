import { useState } from 'react';
import {
  applySwap,
  findClass,
  findSubclass,
  heldOptions,
  type ChoiceContext,
  type ChoiceSwap,
  type ClassDefinitions,
} from '@trifold/rules';
import type { Character, Sheet } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { Icon } from '../shell/icons';
import { choiceContext } from './builder/ClassChoices';
import { useBuilderOptions } from './builder/options';
import { useContentFor } from './classDefinitions';

/**
 * Changing a class choice later (ADR 0085): a 2024 weapon mastery after a Long Rest, or the
 * Hunter's option after a Short or Long Rest. **Change** on the feature's row opens a picker
 * under it; one change swaps one pick for another, so a class that may change one weapon a rest
 * changes one, and another changes them one at a time. A Fighter's Fighting Style is changed at
 * Level up instead (`LevelSwaps`).
 */

/** A feature row whose pick can be changed, and where its options come from. */
export interface RowSwap {
  swap: ChoiceSwap;
  /** What the choice holds now. */
  held: string[];
  /** For a "<Feature>: <Option>" row, the option it is. */
  from?: string;
  /** The class or subclass that gives the choice, to read its options from. */
  source: { swaps?(context?: ChoiceContext): ChoiceSwap[] };
}

/** The sheet's feature rows whose picks can be changed on the sheet, by row id. */
export function sheetSwaps(sheet: Sheet, defs: ClassDefinitions | null): Map<string, RowSwap> {
  const out = new Map<string, RowSwap>();
  if (!defs) return out;
  for (const row of sheet.classes) {
    const cls = findClass(row, defs);
    if (!cls) continue;
    const sub = row.subclass.trim() ? findSubclass(cls, row.subclass.trim(), defs) : undefined;
    for (const source of [cls, sub]) {
      for (const swap of source?.swaps?.() ?? []) {
        if (swap.when === 'level') continue;
        const held = heldOptions(sheet.features, swap);
        if (!held.length) continue;
        if (swap.of === 'weapon') {
          const f = sheet.features.find((x) => x.name === swap.feature);
          if (f) out.set(f.id, { swap, held, source: source! });
          continue;
        }
        const prefix = `${swap.feature}: `;
        for (const f of sheet.features) {
          if (f.name.startsWith(prefix)) {
            out.set(f.id, {
              swap,
              held,
              from: f.name.slice(prefix.length).trim(),
              source: source!,
            });
          }
        }
      }
    }
  }
  return out;
}

/** When the rules let the choice change, for the button's hover. */
function whenText(swap: ChoiceSwap): string {
  return swap.when === 'short' ? 'after a Short or Long Rest' : 'after a Long Rest';
}

/** The row's Change button. */
export function SwapButton({
  name,
  swap,
  open,
  onToggle,
}: {
  name: string;
  swap: ChoiceSwap;
  open: boolean;
  onToggle(): void;
}) {
  return (
    <button
      type="button"
      className="chrome-btn xs"
      aria-pressed={open}
      aria-label={`Change ${name}`}
      title={`Change ${swap.of === 'weapon' ? 'a weapon' : 'the option'}: the rules allow it ${whenText(swap)}`}
      onClick={onToggle}
    >
      <Icon name="refresh" />
    </button>
  );
}

/** The picker under the row: which pick to change, and what to. */
export function SwapEditor({
  character,
  sheet,
  row,
  onDone,
}: {
  character: Character;
  /** The sheet as it is now, which the change is made to. */
  sheet: Sheet;
  row: RowSwap;
  onDone(): void;
}) {
  const { options: lists, error } = useBuilderOptions(useContentFor(character));
  const change = useCharacterStore((s) => s.change);
  const { swap } = row;
  const [from, setFrom] = useState(row.from ?? (row.held.length === 1 ? row.held[0]! : ''));
  const [to, setTo] = useState('');
  const context = lists
    ? choiceContext(lists.feats, lists.items, sheet.skills, character.build ?? null)
    : null;
  const held = new Set(row.held);
  const options = context
    ? (row.source.swaps?.(context).find((s) => s.feature === swap.feature)?.options ?? []).filter(
        (o) => !held.has(o.name),
      )
    : [];
  const option = options.find((o) => o.name === to);
  const label = swap.of === 'weapon' ? 'weapon' : 'option';

  const apply = () => {
    if (!from || !option) return;
    const out = applySwap(sheet.features, character.build?.picks, {
      feature: swap.feature,
      ...(swap.of ? { of: swap.of } : {}),
      from,
      to: option,
    });
    change(character.id, {
      sheet: { ...sheet, features: out.features },
      ...(character.build ? { build: { ...character.build, picks: out.picks } } : {}),
    });
    onDone();
  };

  return (
    <div
      className="sh-item-edit"
      role="group"
      aria-label={`Change ${swap.feature}`}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onDone();
        }
      }}
    >
      {error ? (
        <span className="small" role="alert">
          Could not read the options: {error}
        </span>
      ) : !lists ? (
        <span className="muted small">Reading the options…</span>
      ) : (
        <>
          {!row.from && (
            <label className="field">
              Replace
              <select
                aria-label={`${swap.feature}: the ${label} to replace`}
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              >
                <option value="">Choose one…</option>
                {row.held.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="field">
            {row.from ? `Replace ${row.from} with` : 'With'}
            <select
              aria-label={`${swap.feature}: the new ${label}`}
              value={to}
              onChange={(e) => setTo(e.target.value)}
            >
              <option value="">Choose one…</option>
              {options.map((o) => (
                <option key={o.name} value={o.name}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn small primary"
            disabled={!from || !option}
            onClick={apply}
          >
            Change
          </button>
        </>
      )}
      <button type="button" className="btn small" onClick={onDone}>
        Cancel
      </button>
      {option?.text && <p className="small muted class-choice-text">{option.text}</p>}
    </div>
  );
}
