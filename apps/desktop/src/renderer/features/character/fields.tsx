import { useEffect, useState } from 'react';
import { signed } from '@trifold/rules';

/**
 * The whole-number field the character editors share (ADR 0068): it keeps what is typed until it
 * is a number in range.
 */

/** "+3", "-1", "+0": the rules' own, passed on to the editors that import it from here. */
export { signed };

/**
 * A whole number between `min` and `max`. While the text is not one ("", "-") nothing is
 * changed; `optional` lets an empty field mean none.
 */
export function NumField({
  label,
  value,
  min,
  max,
  optional = false,
  onChange,
  className,
  placeholder,
}: {
  label: string;
  value: number | undefined;
  min: number;
  max: number;
  optional?: boolean;
  onChange(next: number | undefined): void;
  className?: string;
  /** Shown while empty: the worked-out value under a set-by-hand field. */
  placeholder?: string;
}) {
  const [text, setText] = useState(value === undefined ? '' : String(value));
  useEffect(() => {
    setText((t) =>
      Number(t) === value && t !== '' ? t : value === undefined ? '' : String(value),
    );
  }, [value]);
  return (
    <input
      type="number"
      inputMode="numeric"
      className={`num-field${className ? ` ${className}` : ''}`}
      aria-label={label}
      min={min}
      max={max}
      placeholder={placeholder}
      value={text}
      onChange={(e) => {
        const t = e.target.value;
        setText(t);
        if (t.trim() === '') {
          if (optional) onChange(undefined);
          return;
        }
        const n = Number(t);
        if (Number.isInteger(n) && n >= min && n <= max) onChange(n);
      }}
    />
  );
}
