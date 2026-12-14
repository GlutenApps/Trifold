import type { ReactNode } from 'react';

/**
 * A number with − and + buttons either side, kept between `min` and `max`: the phone page's
 * tools and Add a companion's options. The buttons are named "Lower <label>" and "Raise <label>"
 * unless `lowerLabel` and `raiseLabel` say otherwise; `children` replace the plain value.
 */
export function Stepper({
  label,
  value,
  onChange,
  min,
  max,
  small = false,
  disabled = false,
  lowerLabel = `Lower ${label}`,
  raiseLabel = `Raise ${label}`,
  children,
}: {
  label: string;
  value: number;
  onChange(n: number): void;
  min: number;
  max: number;
  small?: boolean;
  disabled?: boolean;
  lowerLabel?: string;
  raiseLabel?: string;
  children?: ReactNode;
}) {
  return (
    <div className={`pc-stepper${small ? ' small' : ''}`}>
      <button
        type="button"
        className="pc-step"
        aria-label={lowerLabel}
        disabled={disabled}
        onClick={() => onChange(Math.max(min, value - 1))}
      >
        −
      </button>
      {children ?? <span className="pc-step-value">{value}</span>}
      <button
        type="button"
        className="pc-step"
        aria-label={raiseLabel}
        disabled={disabled}
        onClick={() => onChange(Math.min(max, value + 1))}
      >
        +
      </button>
    </div>
  );
}
