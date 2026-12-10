import type { ReactNode } from 'react';
import { Icon, type IconName } from '../shell/icons';

/**
 * One card on a Library page (Campaigns, Playing, Characters), so the pages read alike: a square
 * picture on the left, then the name with when it was last used, a detail line, and a row with
 * the main action at the start and quiet icon tools at the end. Panels a tool opens (export,
 * delete) go under it as `children`.
 */
export function LibraryCard({
  name,
  when,
  detail,
  picture,
  live = false,
  actions,
  tools,
  children,
  testId,
}: {
  name: string;
  /** "opened 3 days ago", at the end of the name's line. */
  when?: ReactNode;
  detail?: ReactNode;
  picture: ReactNode;
  /** The open campaign or the character in use: the accent border. */
  live?: boolean;
  actions: ReactNode;
  tools?: ReactNode;
  children?: ReactNode;
  testId?: string;
}) {
  return (
    <div className={`card campaign-card library-card${live ? ' live' : ''}`} data-testid={testId}>
      <div className="library-card-main">
        {picture}
        <div className="library-card-body">
          <div className="row library-card-head">
            <strong className="campaign-card-name">{name}</strong>
            <span className="spacer" />
            {when && <span className="muted small library-card-when">{when}</span>}
          </div>
          {detail && <div className="muted small library-card-detail">{detail}</div>}
          <div className="row library-card-actions">
            {actions}
            <span className="spacer" />
            {tools}
          </div>
        </div>
      </div>
      {children}
    </div>
  );
}

/**
 * A card's square picture: borderless, rounded, the item's glyph until one is set. With
 * `onChoose` it is a button that adds or changes the picture, and a set picture gets a quiet
 * Remove in its corner; without it, it only shows.
 */
export function CardPicture({
  name,
  src,
  glyph,
  onChoose,
  onRemove,
  size = 'card',
}: {
  name: string;
  src: string | null;
  glyph: IconName;
  onChoose?(): void;
  onRemove?(): void;
  /** 88 px on a card; 56 px beside a name in a header. */
  size?: 'card' | 'head';
}) {
  const face = src ? (
    <img src={src} alt="" draggable={false} />
  ) : (
    <Icon name={glyph} size={size === 'head' ? 22 : 30} />
  );
  const className = `card-picture${size === 'head' ? ' head' : ''}`;
  if (!onChoose) return <div className={className}>{face}</div>;
  return (
    <div className={className}>
      <button
        type="button"
        className="card-picture-pick"
        aria-label={src ? `Change the picture of ${name}` : `Add a picture of ${name}`}
        title={src ? 'Change picture' : 'Add a picture'}
        onClick={onChoose}
      >
        {face}
      </button>
      {src && onRemove && (
        <button
          type="button"
          className="chrome-btn xs card-picture-remove"
          aria-label={`Remove the picture of ${name}`}
          title="Remove picture"
          onClick={onRemove}
        >
          <Icon name="close" />
        </button>
      )}
    </div>
  );
}

/**
 * Archive or Unarchive on a campaign card (DESIGN.md §6.3), as on a character's (ADR 0091):
 * an archived campaign leaves the Campaigns page and the switcher until Show archived. Nothing
 * in it changes, so it asks nothing first.
 */
export function ArchiveButton({
  name,
  archived,
  onToggle,
}: {
  name: string;
  archived: boolean;
  onToggle(): void;
}) {
  return (
    <button
      type="button"
      className={`chrome-btn${archived ? ' on' : ''}`}
      aria-pressed={archived}
      aria-label={archived ? `Unarchive ${name}` : `Archive ${name}`}
      title={archived ? 'Unarchive: back in the lists' : 'Archive: hide from the lists'}
      onClick={onToggle}
    >
      <Icon name="folder" />
    </button>
  );
}

/** "archived", before when a campaign was opened, while archived ones are shown. */
export function ArchivedBadge() {
  return <span className="badge">archived</span>;
}
