import { useId, type ReactNode } from 'react';
import { Icon, type IconName } from './icons';

/**
 * The pieces of a create panel (Create campaign, New character): numbered steps, each one
 * question, shown as the one before is answered, so a long setup is taken one thing at a time.
 * A step's choices are tiles (an icon, a name and one line) or a grouped list of rows.
 */

/** One numbered question: its number, a short heading, an optional line under it, the answer. */
export function Step({
  n,
  title,
  hint,
  aside,
  children,
}: {
  n: number;
  title: string;
  hint?: ReactNode;
  /** Beside the heading: a help button. */
  aside?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="create-step" aria-labelledby={id}>
      <div className="create-step-head">
        <span className="create-step-n" aria-hidden="true">
          {n}
        </span>
        <h3 id={id} className="create-step-title">
          {title}
        </h3>
        {aside}
      </div>
      <div className="create-step-body">
        {hint && <p className="muted small create-step-hint">{hint}</p>}
        {children}
      </div>
    </section>
  );
}

export interface Tile<T extends string> {
  value: T;
  title: string;
  /** One short line: what this choice does. */
  detail: string;
  icon: IconName;
}

/**
 * A choice between a few ways, as tiles side by side (wrapping on a narrow panel). Each is a
 * radio named by its title alone, its line read as the description. Nothing is picked until
 * one is pressed. `groups` splits the tiles under small headings.
 */
export function ChoiceTiles<T extends string>({
  legend,
  name,
  value,
  onChange,
  tiles,
  groups,
  autoFocus = false,
}: {
  legend: string;
  name: string;
  value: T | null;
  onChange(value: T): void;
  tiles?: ReadonlyArray<Tile<T>>;
  groups?: ReadonlyArray<{ label: string; tiles: ReadonlyArray<Tile<T>> }>;
  /** Focus the first tile when it opens: the panel's first question. */
  autoFocus?: boolean;
}) {
  const all = groups ?? [{ label: '', tiles: tiles ?? [] }];
  return (
    <fieldset className="choice-tiles-set">
      <legend className="sr-only">{legend}</legend>
      {all.map((g) => (
        <div key={g.label || 'tiles'} className="choice-group">
          {g.label && (
            <div className="choice-group-label" aria-hidden="true">
              {g.label}
            </div>
          )}
          <div className="choice-tiles">
            {g.tiles.map((t, i) => (
              <ChoiceTile
                key={t.value}
                tile={t}
                name={name}
                checked={value === t.value}
                autoFocus={autoFocus && i === 0 && g === all[0]}
                onPick={() => onChange(t.value)}
              />
            ))}
          </div>
        </div>
      ))}
    </fieldset>
  );
}

function ChoiceTile<T extends string>({
  tile,
  name,
  checked,
  autoFocus,
  onPick,
}: {
  tile: Tile<T>;
  name: string;
  checked: boolean;
  autoFocus: boolean;
  onPick(): void;
}) {
  const id = useId();
  return (
    <label className={`choice-tile${checked ? ' on' : ''}`}>
      <input
        type="radio"
        className="choice-tile-input"
        name={name}
        checked={checked}
        autoFocus={autoFocus}
        aria-labelledby={`${id}-t`}
        aria-describedby={`${id}-d`}
        onChange={onPick}
      />
      <Icon name={tile.icon} size={20} />
      {checked && (
        <span className="choice-tile-check" aria-hidden="true">
          <Icon name="check" size={14} />
        </span>
      )}
      <span className="choice-tile-text">
        <strong id={`${id}-t`}>{tile.title}</strong>
        <span id={`${id}-d`} className="muted small">
          {tile.detail}
        </span>
      </span>
    </label>
  );
}

export interface ChoiceRow {
  value: string;
  title: string;
  detail?: string;
}

/**
 * A choice from a longer list (campaigns), as rows under small group headings, each row a radio
 * with its name in bold and a muted line under it.
 */
export function ChoiceRows({
  legend,
  name,
  value,
  onChange,
  groups,
}: {
  legend: string;
  name: string;
  value: string;
  onChange(value: string): void;
  groups: ReadonlyArray<{ label: string; hint?: string; rows: readonly ChoiceRow[] }>;
}) {
  return (
    <fieldset className="choice-rows-set">
      <legend className="sr-only">{legend}</legend>
      {groups
        .filter((g) => g.rows.length > 0)
        .map((g) => (
          <div key={g.label} className="choice-group">
            {g.label && (
              <div className="choice-group-label">
                {g.label}
                {g.hint && <span className="choice-group-hint"> · {g.hint}</span>}
              </div>
            )}
            <div className="choice-rows">
              {g.rows.map((r) => (
                <ChoiceRowItem
                  key={r.value || 'none'}
                  row={r}
                  name={name}
                  checked={value === r.value}
                  onPick={() => onChange(r.value)}
                />
              ))}
            </div>
          </div>
        ))}
    </fieldset>
  );
}

function ChoiceRowItem({
  row,
  name,
  checked,
  onPick,
}: {
  row: ChoiceRow;
  name: string;
  checked: boolean;
  onPick(): void;
}) {
  const id = useId();
  return (
    <label className={`choice-row${checked ? ' on' : ''}`}>
      <input
        type="radio"
        name={name}
        checked={checked}
        aria-labelledby={`${id}-t`}
        {...(row.detail ? { 'aria-describedby': `${id}-d` } : {})}
        onChange={onPick}
      />
      <span className="choice-row-text">
        <strong id={`${id}-t`}>{row.title}</strong>
        {row.detail && (
          <span id={`${id}-d`} className="muted small">
            {row.detail}
          </span>
        )}
      </span>
    </label>
  );
}
