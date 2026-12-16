import { useEffect, useMemo, useState } from 'react';
import type { CompendiumSuggestion } from '@trifold/api';
import {
  GM_RECORD_BYTES,
  recordBytes,
  recordShareNeed,
  TALK_RECORD_BYTES,
  type RecordShareNeed,
} from '@trifold/rules';
import { errorMessage, type CompendiumRecord, type LibrarySettings } from '@trifold/schema';
import type { AttachPicker, Picked } from '../../../playerUi/Messages';
import { useAppStore } from '../../stores/appStore';
import { useCampaignStore } from '../../stores/campaignStore';
import { navigate } from '../../navigate';
import { sharedOf } from '../players/SharedTab';

/**
 * What a console's composer can add to a message beside a picture and a roll (ADR 0103): a
 * compendium record (both consoles), and the GM's own: one of their notes as a handout, and an
 * item to give, from the compendium or by name. A player gives an item from their sheet (Give
 * to…), not from here. The phone adds none: it has no compendium and no notes.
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

/** The GM's pickers: a record, with what its sharing needs, a note as a handout, and an item. */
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
      {
        kind: 'item',
        label: 'Give an item',
        render: ({ pick, close }) => (
          <RecordPicker
            pick={pick}
            close={close}
            shareNeed={need}
            kinds={ITEM_ONLY}
            label="Give an item"
            searchLabel="Search for an item"
            toPicked={(record, share) => ({
              item: {
                name: record.displayName || record.name,
                quantity: 1,
                record: { record, share },
              },
            })}
            byName={(name) => ({ item: { name, quantity: 1 } })}
          />
        ),
      },
    ];
  }, [shared, collections]);
}

/** A player's picker: any record their Compendium opens (ADR 0103). */
export const PLAYER_PICKERS: AttachPicker[] = [
  {
    kind: 'record',
    label: 'Add a record',
    render: ({ pick, close }) => (
      <RecordPicker pick={pick} close={close} maxBytes={TALK_RECORD_BYTES} />
    ),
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
  // `update` puts a failed save in the campaign's banner and resolves: check that it landed.
  const now = sharedOf(useCampaignStore.getState().current?.campaign.settings ?? {});
  const landed =
    need.kind === 'book' ? now.bookKeys.includes(need.key) : now.homebrewIds.includes(record.id);
  if (!landed) {
    throw new Error(useCampaignStore.getState().error ?? 'The campaign could not be saved.');
  }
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

const ITEM_ONLY: readonly string[] = ['item'];

function RecordPicker({
  pick,
  close,
  shareNeed,
  kinds,
  label = 'Add a record',
  searchLabel = 'Search the compendium',
  toPicked = (record, share) => ({ record: { record, share } }),
  byName,
  maxBytes = GM_RECORD_BYTES,
}: {
  pick(picked: Picked): void;
  close(): void;
  /** The GM's: what must be shared before the record goes. */
  shareNeed?(record: CompendiumRecord, sourceName: string): RecordShareNeed | null;
  /** Only records of these kinds (an item to give). */
  kinds?: readonly string[];
  label?: string;
  searchLabel?: string;
  /** What picking a record waits to go as: the record itself, or an item to give. */
  toPicked?(record: CompendiumRecord, share: RecordShareNeed | null): Picked;
  /** What was typed, given as it is written: an item by name. */
  byName?(name: string): Picked;
  /**
   * The largest record the table takes in a message (audit msg-player#10): a larger one is shown
   * as too large, not picked, so it is never sent to be refused.
   */
  maxBytes?: number;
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
        .suggest(query, { limit: kinds ? 60 : 20 })
        .then((found) =>
          Promise.all(
            (kinds ? found.filter((row) => kinds.includes(row.kind)).slice(0, 20) : found).map(
              async (row) => {
                const record = await window.trifold.compendium.get(row.id).catch(() => null);
                return record ? { row, record } : null;
              },
            ),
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
  }, [query, kinds]);

  const needs = rows.map((r) => shareNeed?.(r.record, r.row.sourceName) ?? null);
  const shown = rows
    .map((r, i) => ({ ...r, need: needs[i] ?? null }))
    .filter((r) => everything || !r.need);
  const hidden = rows.length - shown.length;
  return (
    <div className="talk-picker" role="group" aria-label={label}>
      <input
        type="search"
        aria-label={searchLabel}
        placeholder={searchLabel}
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
        {shown.map(({ row, record, need }) => {
          const tooLarge = recordBytes(record) > maxBytes;
          return (
            <li key={row.id}>
              <button
                type="button"
                className="talk-pick-row"
                disabled={tooLarge}
                onClick={() => pick(toPicked(record, need))}
              >
                <span>{row.displayName}</span>
                <span className="muted small">
                  {KIND_NAMES[row.kind] ?? row.kind} · {row.sourceName}
                  {need ? ' · not shared' : ''}
                  {tooLarge ? ' · too large to send' : ''}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {byName && query && (
        <button type="button" className="btn small" onClick={() => pick(byName(query))}>
          Give “{query}” by name
        </button>
      )}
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
    <div className="talk-picker" role="group" aria-label="Add a handout">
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
