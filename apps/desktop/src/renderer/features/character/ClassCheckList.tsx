import type { ReactNode } from 'react';
import type { reviewFindings, Finding } from '@trifold/rules';
import { Icon } from '../shell/icons';

/**
 * The rules check's list (ADR 0085, ADR 0086): what is outside the class rules, each with what the
 * rules give. A character in no campaign is its player's to keep as is (Keep as is, Check again);
 * a campaign's character waits for its GM, who answers each with Approve or Decline from the PC
 * card. What the GM approved is listed apart, and what was declined stays red.
 */
export function ClassCheckList({
  review,
  inCampaign,
  onKeep,
  onAnswer,
  onClose,
}: {
  review: ReturnType<typeof reviewFindings>;
  inCampaign: boolean;
  /** The player's Keep as is; absent where the sheet cannot be changed, or in a campaign. */
  onKeep: ((id: string, keep: boolean) => void) | null;
  /** The GM's side (ADR 0086): Approve and Decline. */
  onAnswer: ((finding: Finding, answer: 'approved' | 'declined') => void) | null;
  onClose(): void;
}) {
  const gm = !!onAnswer;
  const answer = (f: Finding, a: 'approved' | 'declined') =>
    onAnswer && (
      <button
        type="button"
        className="chrome-btn xs"
        aria-label={`${a === 'approved' ? 'Approve' : 'Decline'} ${f.about}`}
        title={a === 'approved' ? 'Approve' : 'Decline'}
        onClick={() => onAnswer(f, a)}
      >
        <Icon name={a === 'approved' ? 'check' : 'close'} />
      </button>
    );
  const row = (
    f: Finding,
    opts: { red?: boolean; keep?: boolean; note?: string; actions?: ReactNode } = {},
  ) => (
    <li key={f.id} className="sh-check-row">
      <span className="sh-check-text">
        <strong className={opts.red ? 'off' : undefined}>{f.about}</strong>{' '}
        <span className="muted">{f.rules}</span>
        {opts.note && <span className="muted"> ({opts.note})</span>}
      </span>
      {opts.keep !== undefined && onKeep && (
        <button
          type="button"
          className="chrome-btn xs"
          aria-label={opts.keep ? `Keep ${f.about} as is` : `Check ${f.about} again`}
          title={opts.keep ? 'Keep as is' : 'Check again'}
          onClick={() => onKeep(f.id, opts.keep!)}
        >
          <Icon name={opts.keep ? 'checklist' : 'undo'} />
        </button>
      )}
      {opts.actions}
    </li>
  );
  const { pending, declined, approved, kept, notes } = review;
  const red = pending.length + declined.length;
  return (
    <section className="sh-check" aria-label="Class rules" data-testid="class-check">
      <div className="sh-check-head">
        <h3>{red ? 'Outside of class rules' : 'Class rules'}</h3>
        <button
          type="button"
          className="chrome-btn xs"
          aria-label="Close class rules"
          title="Close"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      {pending.length > 0 && (
        <>
          {inCampaign && (
            <p className="muted">
              {gm ? 'Approve or decline each one.' : 'Your GM must approve these.'}
            </p>
          )}
          <ul className="sh-check-list">
            {pending.map((f) =>
              row(f, {
                red: true,
                ...(inCampaign ? {} : { keep: true }),
                ...(inCampaign && !gm && f.kind === 'outsideContent'
                  ? { note: 'waiting for your GM' }
                  : {}),
                actions: (
                  <>
                    {answer(f, 'approved')}
                    {answer(f, 'declined')}
                  </>
                ),
              }),
            )}
          </ul>
        </>
      )}
      {declined.length > 0 && (
        <>
          <h4 className="small muted">{gm ? 'Declined' : 'Declined by your GM'}</h4>
          <ul className="sh-check-list">
            {declined.map((f) => row(f, { red: true, actions: answer(f, 'approved') }))}
          </ul>
        </>
      )}
      {approved.length > 0 && (
        <>
          <h4 className="small muted">{gm ? 'Approved' : 'Approved by your GM'}</h4>
          <ul className="sh-check-list">
            {approved.map((f) =>
              row(f, {
                ...(f.auto ? { note: 'approved automatically' } : {}),
                actions: answer(f, 'declined'),
              }),
            )}
          </ul>
        </>
      )}
      {kept.length > 0 && (
        <>
          <h4 className="small muted">Kept as is</h4>
          <ul className="sh-check-list">{kept.map((f) => row(f, { keep: false }))}</ul>
        </>
      )}
      {notes.length > 0 && (
        <>
          <h4 className="small muted">Not checked</h4>
          <ul className="sh-check-list">{notes.map((f) => row(f))}</ul>
        </>
      )}
    </section>
  );
}
