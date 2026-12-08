import type { SheetNoticeSummary } from '@trifold/api';
import { useTableStore } from '../../stores/tableStore';

/**
 * What players changed on their PCs (ADR 0093), in the Player devices pop-up: each change is on
 * the card already and is here to read. A value both the player's sheet and the card changed
 * while apart is the GM's to pick, with both values shown; Got it waits until each is picked.
 * Not modal: the pop-up is usable mid-fight.
 */
export function SheetNotices({ notices }: { notices: readonly SheetNoticeSummary[] }) {
  const { pickSheet, readSheetNotice } = useTableStore();
  if (!notices.length) return null;
  return (
    <ul className="device-list approvals" aria-label="Players’ changes">
      {notices.map((n) => {
        const from = n.from || 'A player';
        const waiting = n.conflicts.some((c) => !c.picked);
        const title =
          n.event === 'added'
            ? `${from} brought ${n.name}`
            : n.event === 'left'
              ? `${from} took ${n.name} out of the campaign`
              : `${from}’s changes to ${n.name}`;
        return (
          <li key={n.id} className="approval-row sheet-notice" data-testid="sheet-notice">
            <span className="grow">
              {title}
              {n.changes.length > 0 && (
                <span className="muted small sheet-changes">{n.changes.join(' · ')}</span>
              )}
              {n.conflicts.map((c) => (
                <span key={c.field} className="sheet-conflict" data-testid="sheet-conflict">
                  <span className="small">
                    {c.label}: {from}’s sheet {c.sheet} · the table {c.card}
                    {c.picked &&
                      ` · ${c.picked === 'sheet' ? `used ${c.sheet}` : `kept ${c.card}`}`}
                  </span>
                  {!c.picked && (
                    <span className="row">
                      <button
                        type="button"
                        className="btn"
                        aria-label={`Use ${from}’s ${c.label} ${c.sheet}`}
                        onClick={() => void pickSheet(n.id, c.field, 'sheet')}
                      >
                        Use {c.sheet}
                      </button>
                      <button
                        type="button"
                        className="btn"
                        aria-label={`Keep the table’s ${c.label} ${c.card}`}
                        onClick={() => void pickSheet(n.id, c.field, 'card')}
                      >
                        Keep {c.card}
                      </button>
                    </span>
                  )}
                </span>
              ))}
            </span>
            <button
              type="button"
              className="btn"
              disabled={waiting}
              title={waiting ? 'Pick each value first' : undefined}
              aria-label={`Got it: ${title}`}
              onClick={() => void readSheetNotice(n.id)}
            >
              Got it
            </button>
          </li>
        );
      })}
    </ul>
  );
}
