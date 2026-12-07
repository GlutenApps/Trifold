import type { ReactNode } from 'react';
import type { Character } from '@trifold/schema';
import { useShellStore } from '../../stores/shellStore';
import { Icon } from '../shell/icons';

/**
 * The small pieces the sheet view's sections share (SheetView, viewSections, viewSpells): a
 * number that rolls, a number set by hand or outside of class rules, a proficiency mark, a vital,
 * a section with its heading, and the sheet's link.
 */

export type Roll = ((label: string, expression: string) => void) | null;

/** A number that rolls: a boxed button when there is somewhere to roll it, plain text otherwise. */
export function RollNum({
  label,
  expression,
  onRoll,
  dice,
  set,
  children,
}: {
  label: string;
  expression: string | null;
  onRoll: Roll;
  /** Damage dice rather than a bonus: set a little lighter. */
  dice?: boolean;
  /** Set by hand over what the sheet works out: shown in gold (ADR 0084). */
  set?: boolean | undefined;
  children: ReactNode;
}) {
  const cls = `${dice ? ' dice' : ''}${set ? ' set' : ''}`;
  const hand = set && <span className="sr-only"> (set by hand)</span>;
  if (!onRoll || !expression)
    return (
      <span className={`sh-ro${cls}`} title={set ? 'Set by hand' : undefined}>
        {children}
        {hand}
      </span>
    );
  return (
    <button
      type="button"
      className={`sh-roll${cls}`}
      aria-label={`Roll ${label}`}
      title={`Roll ${label}: ${expression}${set ? ' (set by hand)' : ''}`}
      onClick={() => onRoll(label, expression)}
    >
      {children}
    </button>
  );
}

/** A number the player typed over what the sheet works out: gold, said for screen readers. */
export function SetNum({ set, children }: { set?: boolean | undefined; children: ReactNode }) {
  if (!set) return <>{children}</>;
  return (
    <span className="set" title="Set by hand">
      {children}
      <span className="sr-only"> (set by hand)</span>
    </span>
  );
}

/**
 * Something the class rules do not give (ADR 0085, ADR 0086): red, the way set by hand is gold,
 * and said for screen readers. Red wins where a number is both.
 */
export function OffNum({ off, children }: { off?: string | undefined; children: ReactNode }) {
  if (!off) return <>{children}</>;
  return (
    <span className="off" title={off}>
      {children}
      <span className="sr-only"> (outside of class rules)</span>
    </span>
  );
}

/** Proficiency in a save or skill: a small diamond, never a round dot, so it is not a pip. */
export function ProfMark({ trained }: { trained?: 'proficient' | 'expertise' | undefined }) {
  if (!trained) return <span className="sh-prof" aria-hidden="true" />;
  return (
    <span
      className={`sh-prof ${trained}`}
      title={trained === 'expertise' ? 'Expertise' : 'Proficient'}
    >
      <span className="sr-only">{trained}</span>
    </span>
  );
}

/** One of the four numbers every turn needs: recessed and borderless, because it only reads. */
export function Vital({
  label,
  value,
  extra,
  title,
}: {
  label: string;
  value: ReactNode;
  extra?: ReactNode;
  title?: string;
}) {
  return (
    <div className="sh-vital" title={title}>
      <span className="sh-v-label">
        {label}
        {extra}
      </span>
      <span className="sh-v-val">{value}</span>
    </div>
  );
}

/** A section with its heading; in a tab that holds only it, the heading is for screen readers. */
export function Section({
  title,
  solo,
  meta,
  className,
  testId,
  children,
}: {
  title: string;
  solo?: boolean;
  meta?: ReactNode;
  className?: string;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <section
      className={`sh-sec${className ? ` ${className}` : ''}`}
      aria-label={title}
      data-testid={testId}
    >
      {solo && !meta ? (
        <h3 className="sr-only">{title}</h3>
      ) : (
        <div className={`sh-sec-head${solo ? ' solo' : ''}`}>
          <h3 className={solo ? 'sr-only' : undefined}>{title}</h3>
          {meta && <div className="sh-meta">{meta}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** Opens a character's sheet link as a web tab (ADR 0011). */
export function SheetLink({ character }: { character: Character }) {
  const addWebTab = useShellStore((s) => s.addWebTab);
  if (!character.sheetUrl) return null;
  const url = character.sheetUrl;
  return (
    <button
      type="button"
      className="btn"
      onClick={() => addWebTab({ url, title: `${character.name}’s sheet` })}
    >
      <Icon name="external" />
      Open character sheet
    </button>
  );
}
