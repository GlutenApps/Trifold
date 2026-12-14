import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Derived } from '@trifold/rules';
import { SHEET_LIST_MAX, type Sheet } from '@trifold/schema';
import { Icon } from '../shell/icons';
import { NumField, signed } from './fields';

/**
 * The editing state's own controls (ADR 0084): a stepper for small counts, the sheet's proficiency
 * diamond as a toggle, a worked-out number that can be set by hand, a removable chip and the bar
 * an Add opens. They follow the control scale (UI guidelines §1): a stepper is one control tall,
 * a diamond is a row-tier icon button.
 */

/**
 * A count changed by − and +, or typed: an `icon-toolbar` holding −, the number and +. The arrow
 * keys step it; − and + disable at the limits.
 */
export function Stepper({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange(next: number): void;
}) {
  const set = (n: number) => onChange(Math.min(max, Math.max(min, n)));
  return (
    <span className="icon-toolbar ed-step" role="group" aria-label={label}>
      <button
        type="button"
        className="chrome-btn"
        aria-label={`Less ${label}`}
        title="Less"
        disabled={value <= min}
        onClick={() => set(value - 1)}
      >
        <Icon name="minus" />
      </button>
      <NumField
        label={label}
        value={value}
        min={min}
        max={max}
        onChange={(v) => v !== undefined && set(v)}
      />
      <button
        type="button"
        className="chrome-btn"
        aria-label={`More ${label}`}
        title="More"
        disabled={value >= max}
        onClick={() => set(value + 1)}
      >
        <Icon name="plus" />
      </button>
    </span>
  );
}

export type Trained = 'proficient' | 'expertise' | undefined;

/**
 * Proficiency, pressable: the sheet's diamond in a row-tier icon button. Hollow for none, filled
 * for proficient, filled with a ring for expertise. A save toggles; a skill cycles all three.
 */
export function Diamond({
  label,
  value,
  cycle,
  onChange,
}: {
  /** What it is for: "Strength save", "Stealth". */
  label: string;
  value: Trained;
  /** Skills go none → proficient → expertise; saves only on and off. */
  cycle?: boolean;
  onChange(next: Trained): void;
}) {
  const next: Trained = cycle
    ? value === undefined
      ? 'proficient'
      : value === 'proficient'
        ? 'expertise'
        : undefined
    : value
      ? undefined
      : 'proficient';
  const now = value === 'expertise' ? 'Expertise' : value ? 'Proficient' : 'Not proficient';
  const then =
    next === 'expertise' ? 'make it expertise' : next ? 'make it proficient' : 'take it off';
  return (
    <button
      type="button"
      className="chrome-btn xs ed-dia-btn"
      aria-pressed={!!value}
      aria-label={`${label} proficiency: ${now}`}
      title={`${now}: press to ${then}`}
      onClick={() => onChange(next)}
    >
      <span
        className={`ed-dia${value === 'expertise' ? ' e' : value ? ' p' : ''}`}
        aria-hidden="true"
      />
    </button>
  );
}

/**
 * A number the sheet works out (ADR 0084): a flat value, gold when it was set by hand. While its
 * section's Set by hand is on, a row-tier field: the worked-out value shows faintly when it is
 * empty, and clearing it goes back to that value.
 */
export function WorkedOut({
  label,
  derived,
  byHand,
  sign = true,
  onSet,
}: {
  label: string;
  derived: Derived;
  /** The section's Set by hand is on. */
  byHand: boolean;
  /** Shown as a bonus (+3) rather than a plain number. */
  sign?: boolean;
  /** A number to hold, or undefined to go back to what the sheet works out. */
  onSet(value: number | undefined): void;
}) {
  const show = (v: number) => (sign ? signed(v) : String(v));
  return (
    <span className="ed-val">
      {byHand ? (
        <NumField
          label={`${label}, set by hand`}
          className={derived.overridden ? 'set' : undefined}
          value={derived.overridden ? derived.value : undefined}
          min={-20}
          max={99}
          optional
          placeholder={show(derived.base)}
          onChange={onSet}
        />
      ) : (
        <span
          className={`num${derived.overridden ? ' set' : ''}`}
          title={
            derived.overridden
              ? `Set by hand. The sheet works out ${show(derived.base)}.`
              : undefined
          }
        >
          {show(derived.value)}
          {derived.overridden && <span className="sr-only"> (set by hand)</span>}
        </span>
      )}
    </span>
  );
}

/**
 * A section's Set by hand (ADR 0084): one toggle in its heading that turns every worked-out
 * number in the section into a field, for the rare override.
 */
export function SetByHand({ what, on, onToggle }: { what: string; on: boolean; onToggle(): void }) {
  return (
    <button
      type="button"
      className="btn small"
      aria-pressed={on}
      aria-label={`Set ${what} by hand`}
      title={on ? 'Done setting by hand' : `Type over the ${what} the sheet works out`}
      onClick={onToggle}
    >
      Set by hand
    </button>
  );
}

/** A removable entry: a resistance, a sense, a language. */
export function Chip({
  kind,
  value,
  onRemove,
}: {
  kind?: string;
  value: string;
  onRemove(): void;
}) {
  return (
    <span className="ed-chip">
      {kind && <span className="k">{kind}</span>}
      <span>{value}</span>
      <button
        type="button"
        className="chrome-btn xs"
        aria-label={`Remove ${kind ? `${kind} ` : ''}${value}`}
        title="Remove"
        onClick={onRemove}
      >
        <Icon name="close" />
      </button>
    </span>
  );
}

/** A section's Add button (the bone primary, at the compact size), in its header. */
const LIST_NAMES = {
  attacks: 'attacks',
  features: 'features',
  spells: 'spells',
  equipment: 'items',
};

/** Why a sheet's list takes no more rows, or undefined while it has room. */
export function listFull<K extends keyof typeof SHEET_LIST_MAX>(
  sheet: Pick<Sheet, K>,
  key: K,
): string | undefined {
  const max = SHEET_LIST_MAX[key];
  return sheet[key].length >= max ? `A sheet holds at most ${max} ${LIST_NAMES[key]}.` : undefined;
}

export function AddButton({
  label,
  open,
  onClick,
  full,
}: {
  label: string;
  open: boolean;
  onClick(): void;
  /** Why nothing more can be added (the list is at its most), shown on the disabled button. */
  full?: string | undefined;
}) {
  return (
    <button
      type="button"
      // While its bar is open the button steps back, so only the bar's Add is bone.
      className={`btn small${open && !full ? '' : ' primary'}`}
      aria-expanded={open && !full}
      disabled={!!full}
      title={full}
      onClick={onClick}
    >
      <Icon name="plus" />
      {label}
    </button>
  );
}

/**
 * The bar an Add opens under its section's heading: a field, a kind picker where one is needed,
 * Add, and Close. Enter adds and keeps it open for the next; Escape puts it away.
 */
export function AddBar({
  label,
  placeholder,
  kinds,
  kind,
  onKind,
  numeric,
  onAdd,
  onClose,
}: {
  label: string;
  placeholder: string;
  kinds?: readonly { id: string; label: string }[];
  kind?: string;
  onKind?(id: string): void;
  /** The value is a distance in feet. */
  numeric?: boolean;
  onAdd(value: string): void;
  onClose(): void;
}) {
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const add = () => {
    const v = text.trim();
    if (!v) return;
    onAdd(v);
    setText('');
    input.current?.focus();
  };
  return (
    <div
      className="ed-addbar"
      role="group"
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      {kinds && (
        <select aria-label="Kind" value={kind} onChange={(e) => onKind?.(e.target.value)}>
          {kinds.map((k) => (
            <option key={k.id} value={k.id}>
              {k.label}
            </option>
          ))}
        </select>
      )}
      <input
        ref={input}
        type={numeric ? 'number' : 'text'}
        aria-label={placeholder}
        placeholder={placeholder}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add();
          }
        }}
      />
      {numeric && <span className="muted small">ft</span>}
      <button type="button" className="btn primary small" disabled={!text.trim()} onClick={add}>
        Add
      </button>
      <button
        type="button"
        className="chrome-btn xs"
        aria-label={`Close ${label.toLowerCase()}`}
        title="Close"
        onClick={onClose}
      >
        <Icon name="close" />
      </button>
    </div>
  );
}

/** A recessed panel opened in place (never a dialog), with a heading and Done. */
export function EditPanel({
  title,
  onDone,
  children,
}: {
  title: string;
  onDone?(): void;
  children: ReactNode;
}) {
  return (
    <div
      className="ed-panel"
      role="group"
      aria-label={title}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && onDone) {
          e.stopPropagation();
          onDone();
        }
      }}
    >
      {children}
      {onDone && (
        <div className="ed-panel-foot">
          <span className="grow" />
          <button type="button" className="btn small" onClick={onDone}>
            Done
          </button>
        </div>
      )}
    </div>
  );
}
