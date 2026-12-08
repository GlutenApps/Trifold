import { campaignLabel } from '../../format';
import { joinedChanged, useJoinedStore } from '../../stores/joinedStore';

/**
 * What the GM changed on the player's characters (ADR 0093), at the top of My characters and on
 * the character's sheet: each change is on the sheet already and is here to read. A value both
 * sides changed while apart is the GM's to pick; the player sees both values until the pick
 * reaches them, then what the GM kept. Got it waits until each is picked.
 */
export function SyncNotices({ pcId }: { pcId?: string | undefined }) {
  const current = useJoinedStore((s) => s.current);
  const notices = (current?.notices ?? []).filter((n) => !pcId || n.pcId === pcId);
  if (!current || !notices.length) return null;
  const read = (id: string) =>
    void window.trifold.joined
      .setNotice(current.campaignId, id, null)
      .then((s) => s && joinedChanged(s));
  return (
    <ul className="sync-notices" aria-label="Your GM’s changes">
      {notices.map((n) => {
        // The GM took the character out of the campaign (ADR 0093).
        if (n.event === 'removed') {
          return (
            <li key={n.id} className="banner sync-notice" data-testid="sync-notice">
              <span className="grow">
                Your GM took {n.name} out of {campaignLabel(current.campaignName)}. {n.name} is
                still in your Library.
              </span>
              <button
                type="button"
                className="btn small"
                aria-label={`Got it: ${n.name} is out of the campaign`}
                onClick={() => read(n.id)}
              >
                Got it
              </button>
            </li>
          );
        }
        const waiting = n.conflicts.some((c) => !c.picked);
        return (
          <li key={n.id} className="banner sync-notice" data-testid="sync-notice">
            <span className="grow">
              {n.changes.length ? `Your GM changed ${n.name}` : `${n.name} changed on both sides`}
              {n.changes.length > 0 && (
                <span className="muted small sheet-changes">{n.changes.join(' · ')}</span>
              )}
              {n.conflicts.map((c) => (
                <span key={c.field} className="small sheet-changes" data-testid="sync-conflict">
                  {!c.picked
                    ? `${c.label}: your GM is choosing between ${c.sheet} (your sheet) and ${c.card} (the table)`
                    : c.picked === 'sheet'
                      ? `${c.label}: your GM kept your ${c.sheet}`
                      : `${c.label}: your GM kept ${c.card}, now on your sheet`}
                </span>
              ))}
            </span>
            <button
              type="button"
              className="btn small"
              disabled={waiting}
              title={waiting ? 'Your GM hasn’t picked yet' : undefined}
              aria-label={`Got it: your GM’s changes to ${n.name}`}
              onClick={() => read(n.id)}
            >
              Got it
            </button>
          </li>
        );
      })}
    </ul>
  );
}
