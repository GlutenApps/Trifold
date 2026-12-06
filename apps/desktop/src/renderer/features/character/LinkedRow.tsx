import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { errorMessage, type CompendiumRecord, type Roll, type SheetRef } from '@trifold/schema';
import { RecordBody } from '../compendium/RecordDetail';
import { Icon } from '../shell/icons';

/**
 * A row on the sheet (ADR 0080): a spell, a feature or an item. One with something to read (its
 * own text, or a compendium record it links to, ADR 0073) opens in place from its name, which is
 * a button with a chevron; the record is read from the compendium when it opens, and a record
 * that is gone says so. One with nothing to read is plain text, with a blank where the chevron
 * would be so the names line up. Only a row that does something lights up on hover.
 */
export function SheetRow({
  name,
  sheetRef,
  text,
  muted,
  marked,
  after,
  actions,
  below,
  opened,
  rolls,
  className,
}: {
  name: string;
  sheetRef?: SheetRef | undefined;
  /** The row's own text, shown above the record's. */
  text?: string | undefined;
  /** An unprepared spell: the name is dimmed. */
  muted?: boolean;
  /** A prepared spell: the whole row is tinted, with a bar at its edge. */
  marked?: boolean;
  /** What follows the name: a source, a badge, a quantity, a row of pips. */
  after?: ReactNode;
  /** Quiet per-row actions (ADR 0020), always on screen, full when the row is hovered. */
  actions?: ReactNode;
  /** Shown under the row while it is being changed in place: an item's editor. */
  below?: ReactNode;
  /** Shown first when the row is opened, above its text: a spell's Cast at. */
  opened?: ReactNode;
  /** Which of a linked spell's rolls to offer when it is opened (`spellRollsFor`). */
  rolls?(all: readonly Roll[]): Roll[];
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const opens = !!sheetRef || !!text?.trim() || !!opened;
  const live = opens || !!actions;
  return (
    <div className={`sh-item${className ? ` ${className}` : ''}`}>
      <div
        className={`sh-row${live ? ' acts' : ''}${muted ? ' muted-row' : ''}${marked ? ' marked-row' : ''}`}
      >
        {opens ? (
          <button
            type="button"
            className="sh-disc"
            aria-expanded={open}
            title={open ? `Close ${name}` : `Read ${name}`}
            onClick={() => setOpen((v) => !v)}
          >
            <span className="sh-chev">
              <Icon name="right" size={12} />
            </span>
            <span className="sh-name">{name}</span>
          </button>
        ) : (
          <span className="sh-plain">
            <span className="sh-chev" aria-hidden="true" />
            <span className="sh-name">{name}</span>
          </span>
        )}
        {after}
        {actions && <span className="row-actions">{actions}</span>}
      </div>
      {below}
      {open && (
        <div className="sh-expand">
          {opened}
          {text?.trim() && <p className="sh-text">{text}</p>}
          {sheetRef && <LinkedText sheetRef={sheetRef} {...(rolls ? { rolls } : {})} />}
        </div>
      )}
    </div>
  );
}

/**
 * The campaign a sheet was built for (`builtFor`), so a shared option that is gone can say where
 * it came from (PLAYER-MODE.md, A character that leaves the campaign; ADR 0086).
 */
export const SheetCampaign = createContext<string | null>(null);

/**
 * Why a linked record has no text now, by where it came from (`SheetRef.from`): a joined
 * campaign's shared content that is gone (the campaign left, or the book no longer shared), the
 * player's own copy of a book that is gone, or anything else not in the compendium now.
 */
export function missingText(
  ref: SheetRef,
  campaign: string | null,
): { lead: string; then: string } {
  const book = ref.from?.book?.trim() || null;
  if (ref.from?.origin === 'shared') {
    const where = campaign ?? book ?? 'a campaign you played in';
    return {
      lead: `from ${where}, no longer available.`,
      then: `Its text shows again if you rejoin, or if you import your own copy${book ? ` of ${book}` : ''}.`,
    };
  }
  if (ref.from?.origin === 'own' && book) {
    return {
      lead: `from your copy of ${book}, which is not in your Library now.`,
      then: 'Its text shows again when you import the book again.',
    };
  }
  return {
    lead: 'is not in your compendium now.',
    then: 'Its text shows again when it is back.',
  };
}

/** A linked record's text, read from the compendium when it is shown. */
export function LinkedText({
  sheetRef,
  rolls,
}: {
  sheetRef: SheetRef;
  rolls?(all: readonly Roll[]): Roll[];
}) {
  const campaign = useContext(SheetCampaign);
  const [record, setRecord] = useState<CompendiumRecord | null | 'reading'>('reading');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    window.trifold.compendium
      .findByKey(sheetRef.kind, sheetRef.key)
      .then((found) => live && setRecord(found[0] ?? null))
      .catch((err: unknown) => {
        if (!live) return;
        setRecord(null);
        setError(errorMessage(err));
      });
    return () => {
      live = false;
    };
  }, [sheetRef.kind, sheetRef.key]);

  if (record === 'reading') return <p className="muted small">Reading…</p>;
  if (!record) {
    if (error) {
      return (
        <div className="banner error" role="alert" data-testid="linked-missing">
          <span>The compendium could not be read: {error}</span>
        </div>
      );
    }
    const why = missingText(sheetRef, campaign);
    return (
      <p className="small" data-testid="linked-missing">
        <strong>{sheetRef.name}</strong> {why.lead} <span className="muted">{why.then}</span>
      </p>
    );
  }
  return (
    <div className="sheet-view-record" data-testid="linked-record">
      <RecordBody
        record={record}
        onOpenSpell={() => undefined}
        classes={false}
        {...(rolls ? { rolls } : {})}
      />
    </div>
  );
}
