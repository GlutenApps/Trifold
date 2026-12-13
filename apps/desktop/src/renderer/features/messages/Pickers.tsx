import { useEffect, useMemo, useState } from 'react';
import type { CompendiumSuggestion } from '@trifold/api';
import { recordShareNeed, type RecordShareNeed } from '@trifold/rules';
import { errorMessage, type CompendiumRecord, type LibrarySettings } from '@trifold/schema';
import type { AttachPicker, Picked } from '../../../playerUi/Messages';
import { useAppStore } from '../../stores/appStore';
import { useCampaignStore } from '../../stores/campaignStore';
import { navigate } from '../../navigate';
import { sharedOf } from '../players/SharedTab';

/**
 * What a console's composer can add to a message beside a picture and a roll (ADR 0103): a
 * compendium record (both consoles) and one of the GM's notes as a handout (the GM's only). The
 * phone adds neither: it has no compendium and no notes.
 */

const NO_COLLECTIONS: LibrarySettings['collections'] = [];

/** The record kinds as a result row names them. */
const KIND_NAMES: Record<string, string> = {
  monster: 'Creature',
  spell: 'Spell',
  item: 'Item',
  feat: 'Feat',
  species: 'Species',
  background: 'Background',
  class: 'Class',
  condition: 'Condition',
  rule: 'Rule',
};

/** The GM's pickers: a record, with what its sharing needs, and a note as a handout. */
export function useGmPickers(): AttachPicker[] {
  const shared = useCampaignStore((s) => s.current?.campaign.settings.shared);
  const collections = useAppStore((s) => s.library?.settings?.collections ?? NO_COLLECTIONS);
  return useMemo(() => {
    const need = (record: CompendiumRecord, sourceName: string) =>
      recordShareNeed(record, sharedOf({ ...(shared ? { shared } : {}) }), collections, sourceName);
    return [
      {
        kind: 'record',
        label: 'Add a record',
        render: ({ pick, close }) => <RecordPicker pick={pick} close={close} shareNeed={need} />,
      },
      {
        kind: 'handout',
        label: 'Add a handout',
        render: ({ pick, close }) => <HandoutPicker pick={pick} close={close} />,
      },
    ];
  }, [shared, collections]);
}

/** A player's picker: any record their Compendium opens (ADR 0103). */
export const PLAYER_PICKERS: AttachPicker[] = [
  {
    kind: 'record',
    label: 'Add a record',
    render: ({ pick, close }) => <RecordPicker pick={pick} close={close} />,
  },
];

/** Shares what a record waiting to go needs, through the campaign's settings (the GM's). */
export async function shareForMessage(need: RecordShareNeed, record: CompendiumRecord) {
  const { current, update } = useCampaignStore.getState();
  if (!current) throw new Error('Open a campaign first.');
  const settings = current.campaign.settings;
  const shared = sharedOf(settings);
  const next =
    need.kind === 'book'
      ? { ...shared, bookKeys: [...new Set([...shared.bookKeys, need.key])] }
      : { ...shared, homebrewIds: [...new Set([...shared.homebrewIds, record.id])] };
  await update({ settings: { ...settings, shared: next } });
}

/** Opens the record in this console's Compendium: the GM's own copy by its id. */
export async function findGmRecord(record: CompendiumRecord): Promise<(() => void) | null> {
  const found = await window.trifold.compendium.get(record.id);
  return found ? () => navigate({ type: 'record', id: found.id }) : null;
}

/**
 * Opens a record sent in a message in a player's Compendium, when it holds the same record: by
 * its kind and name, the same edition first. A record the GM shares is there while the campaign
 * is open (ADR 0060).
 */
export async function findPlayerRecord(record: CompendiumRecord): Promise<(() => void) | null> {
  const all = await window.trifold.compendium.findByKey(record.kind, record.key);
  const found = all.find((r) => r.edition === record.edition) ?? all[0];
  return found ? () => navigate({ type: 'record', id: found.id }) : null;
}

function RecordPicker({
  pick,
  close,
  shareNeed,
}: {
  pick(picked: Picked): void;
  close(): void;
  /** The GM's: what must be shared before the record goes. */
  shareNeed?(record: CompendiumRecord, sourceName: string): RecordShareNeed | null;
}) {
  const [text, setText] = useState('');
  const [rows, setRows] = useState<{ row: CompendiumSuggestion; record: CompendiumRecord }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [everything, setEverything] = useState(false);
  const query = text.trim();

  useEffect(() => {
    if (query.length < 2) {
      setRows([]);
      setError(null);
      return;
    }
    let stale = false;
    const t = window.setTimeout(() => {
      void window.trifold.compendium
        .suggest(query, { limit: 20 })
        .then((found) =>
          Promise.all(
            found.map(async (row) => {
              const record = await window.trifold.compendium.get(row.id).catch(() => null);
              return record ? { row, record } : null;
            }),
          ),
        )
        .then((found) => {
          if (stale) return;
          setRows(found.filter((r) => r !== null));
          setError(null);
        })
        .catch((err: unknown) => {
          if (stale) return;
          setRows([]);
          setError(`Could not search the compendium: ${errorMessage(err)}`);
        });
    }, 150);
    return () => {
      stale = true;
      window.clearTimeout(t);
    };
  }, [query]);

  const needs = rows.map((r) => shareNeed?.(r.record, r.row.sourceName) ?? null);
  const shown = rows
    .map((r, i) => ({ ...r, need: needs[i] ?? null }))
    .filter((r) => everything || !r.need);
  const hidden = rows.length - shown.length;
  return (
    <div className="talk-pick" role="group" aria-label="Add a record">
      <input
        type="search"
        aria-label="Search the compendium"
        placeholder="Search the compendium"
        value={text}
        autoFocus
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') close();
        }}
      />
      {shareNeed && (
        <label className="talk-pick-wide small">
          <input
            type="checkbox"
            checked={everything}
            onChange={(e) => setEverything(e.target.checked)}
          />
          Include books your players don’t have
        </label>
      )}
      {error && <p className="small talk-rollbar-note problem">{error}</p>}
      <ul className="talk-pick-list" aria-label="Records">
        {shown.map(({ row, record, need }) => (
          <li key={row.id}>
            <button
              type="button"
              className="talk-pick-row"
              onClick={() => pick({ record: { record, share: need } })}
            >
              <span>{row.displayName}</span>
              <span className="muted small">
                {KIND_NAMES[row.kind] ?? row.kind} · {row.sourceName}
                {need ? ' · not shared' : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {query.length >= 2 && shown.length === 0 && !error && (
        <p className="muted small">
          {hidden > 0
            ? `Nothing your players have. ${hidden} more in your other books.`
            : 'Nothing found.'}
        </p>
      )}
      {query.length >= 2 && shown.length > 0 && hidden > 0 && (
        <p className="muted small">{hidden} more in books your players don’t have.</p>
      )}
    </div>
  );
}

function HandoutPicker({ pick, close }: { pick(picked: Picked): void; close(): void }) {
  const notes = useCampaignStore((s) => s.current?.notes);
  const [text, setText] = useState('');
  const query = text.trim().toLowerCase();
  const shown = (notes ?? [])
    .filter((n) => n.kind === 'note' && (!query || n.title.toLowerCase().includes(query)))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 50);
  return (
    <div className="talk-pick" role="group" aria-label="Add a handout">
      <input
        type="search"
        aria-label="Find a note"
        placeholder="Find a note"
        value={text}
        autoFocus
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') close();
        }}
      />
      <p className="muted small">The note goes as it is now. Changing it later sends nothing.</p>
      <ul className="talk-pick-list" aria-label="Notes">
        {shown.map((n) => (
          <li key={n.id}>
            <button
              type="button"
              className="talk-pick-row"
              onClick={() => pick({ handout: { noteId: n.id, title: n.title || 'Untitled note' } })}
            >
              <span>{n.title || 'Untitled note'}</span>
            </button>
          </li>
        ))}
      </ul>
      {shown.length === 0 && <p className="muted small">No notes found.</p>}
    </div>
  );
}
