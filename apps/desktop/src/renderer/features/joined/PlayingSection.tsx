import { useState } from 'react';
import { matchesCampaignFilter, openedAgo } from '@trifold/rules';
import { campaignLabel, formatDate } from '../../format';
import { useJoinedStore } from '../../stores/joinedStore';
import { Icon } from '../shell/icons';
import { InlineConfirm } from '../shell/InlineConfirm';
import { ArchiveButton, ArchivedBadge, CardPicture, LibraryCard } from '../library/LibraryCard';

/**
 * Library › Campaigns › Playing (docs/PLAYER-MODE.md, "The campaign list"): the campaigns this
 * Library has joined, most recently opened first, each with Open, when it was last opened and
 * last at the table, and Leave. `filter` is the Campaigns page's filter by name. The list shows what the
 * Library knows and connects to nothing: whether a GM's table is up is found out only when the
 * player opens the campaign. An archived one (DESIGN.md §6.3) shows only with
 * `showArchived`, or while it is the one open.
 */
export function PlayingSection({
  filter = '',
  showArchived = false,
}: {
  filter?: string;
  showArchived?: boolean;
}) {
  const joined = useJoinedStore((s) => s.joined);
  const leave = useJoinedStore((s) => s.leave);
  const setArchived = useJoinedStore((s) => s.setArchived);
  const current = useJoinedStore((s) => s.current);
  const openCampaign = useJoinedStore((s) => s.openCampaign);
  const [leaving, setLeaving] = useState<string | null>(null);

  if (joined.length === 0) return null;
  const listed = joined.filter(
    (j) => showArchived || !j.archived || current?.campaignId === j.campaignId,
  );
  const shown = listed.filter((j) => matchesCampaignFilter(campaignLabel(j.campaignName), filter));
  return (
    <>
      <h2>Playing</h2>
      {listed.length === 0 ? (
        <p className="muted">Every campaign you play in is archived. Show archived lists them.</p>
      ) : (
        shown.length === 0 && (
          <p className="muted">No campaigns you play in match “{filter.trim()}”.</p>
        )
      )}
      <div className="campaign-grid" data-testid="playing-campaigns">
        {shown.map((j) => {
          const title = campaignLabel(j.campaignName);
          return (
            <LibraryCard
              key={j.campaignId}
              name={title}
              live={current?.campaignId === j.campaignId}
              when={
                <>
                  {j.archived && <ArchivedBadge />}{' '}
                  {j.openedAt ? `opened ${openedAgo(j.openedAt)}` : 'not opened yet'}
                </>
              }
              detail={
                <>
                  {j.displayName ? `Playing as ${j.displayName}` : 'No name set'}
                  {j.claimed ? ' · character picked' : ''}
                  {' · '}
                  {j.lastLiveAt
                    ? `last at the table ${formatDate(j.lastLiveAt)}`
                    : 'not at the table yet'}
                </>
              }
              // A joined campaign's picture is the GM's to choose; it shows the campaign glyph.
              picture={<CardPicture name={title} src={null} glyph="campaign" />}
              actions={
                <button
                  type="button"
                  className="btn primary"
                  aria-label={`${current?.campaignId === j.campaignId ? 'Back to' : 'Open'} ${title}`}
                  onClick={() => void openCampaign(j.campaignId)}
                >
                  {current?.campaignId === j.campaignId ? 'Back to console' : 'Open'}
                </button>
              }
              tools={
                leaving === j.campaignId ? (
                  <InlineConfirm
                    name={title}
                    verb="Leave"
                    question={`Leave ${title}? Your notes for it are deleted.`}
                    onConfirm={() => {
                      setLeaving(null);
                      void leave(j.campaignId);
                    }}
                    onKeep={() => setLeaving(null)}
                  />
                ) : (
                  <>
                    <ArchiveButton
                      name={title}
                      archived={!!j.archived}
                      onToggle={() => void setArchived(j.campaignId, !j.archived)}
                    />
                    <button
                      type="button"
                      className="chrome-btn danger"
                      title="Leave campaign…"
                      aria-label={`Leave ${title}…`}
                      onClick={() => setLeaving(j.campaignId)}
                    >
                      <Icon name="door" />
                    </button>
                  </>
                )
              }
            />
          );
        })}
      </div>
    </>
  );
}
