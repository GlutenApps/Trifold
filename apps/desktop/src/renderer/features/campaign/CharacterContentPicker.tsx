import { useEffect, useState } from 'react';
import type { BookSummary } from '@trifold/api';
import { SHARED_HOMEBREW, SRD_BOOKS } from '@trifold/rules';
import type {
  CharacterContent,
  CharacterContentBook,
  CharacterContentMode,
  RecordKind,
} from '@trifold/schema';
import { classDefinitions } from '../character/classDefinitions';
import { Icon } from '../shell/icons';

/**
 * Player Character Content (ADR 0086): what a campaign's characters are built from. Asked when a
 * campaign is started and changed in its Edit details; each choice says what it offers, and the
 * help button says what the setting is for. Only these books lists the books to build from, with
 * what the list gives and a warning when a character could not be finished from it.
 */

const MODES: ReadonlyArray<{ mode: CharacterContentMode; label: string; detail: string }> = [
  {
    mode: 'sharedAndOwn',
    label: 'Shared content and players’ own content',
    detail:
      'The SRD, everything you share with players, and books players imported into their own Trifold. The default, and what most tables use.',
  },
  {
    mode: 'sharedOnly',
    label: 'Shared content only',
    detail: 'The SRD and everything you share. Books players imported themselves are not offered.',
  },
  {
    mode: 'sharedOwnHomebrew',
    label: 'Shared content, players’ own content and homebrew',
    detail: 'Everything in the default, plus homebrew players made themselves.',
  },
  {
    mode: 'onlyBooks',
    label: 'Only these books',
    detail:
      'Only the books you pick below. Nothing else is offered, not even the SRD unless you pick it: useful for a setting book that replaces SRD options.',
  },
];

const KINDS: ReadonlyArray<[RecordKind, string, string]> = [
  ['class', 'class', 'classes'],
  ['species', 'species', 'species'],
  ['background', 'background', 'backgrounds'],
  ['feat', 'feat', 'feats'],
  ['spell', 'spell', 'spells'],
];
/** What a character cannot be finished without. */
const NEEDED: ReadonlyArray<RecordKind> = ['class', 'species', 'background'];

type Counts = Partial<Record<RecordKind, number>>;

function joinList(items: string[]): string {
  return items.length < 2
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * The SRDs' record counts by kind, read once when Only these books is picked. Classes come from
 * the shared class definitions, as the SRD's subclasses are class records too.
 */
function useSrdCounts(on: boolean): Record<string, Counts> {
  const [counts, setCounts] = useState<Record<string, Counts>>({});
  useEffect(() => {
    if (!on) return;
    let live = true;
    void Promise.all(
      SRD_BOOKS.flatMap((srd) =>
        KINDS.map(async ([kind]) => {
          const edition = srd.key === 'srd-2014' ? '2014' : '2024';
          if (kind === 'class') {
            // Not read counts as none, as for the searches below.
            const defs = await classDefinitions(edition).catch(() => null);
            return [
              srd.key,
              kind,
              defs ? defs.classes.filter((c) => c.sourceId === srd.key).length : 0,
            ] as const;
          }
          const found = await window.trifold.compendium
            .search({ kind, sourceIds: [srd.key], edition, limit: 1 })
            .catch(() => ({ total: 0 }));
          return [srd.key, kind, found.total] as const;
        }),
      ),
    ).then((rows) => {
      if (!live) return;
      const out: Record<string, Counts> = {};
      for (const [key, kind, n] of rows) out[key] = { ...out[key], [kind]: n };
      setCounts(out);
    });
    return () => {
      live = false;
    };
  }, [on]);
  return counts;
}

/** What Player Character Content is for: under its help button, here and in a create step. */
export function CharacterContentHelp() {
  return (
    <p className="small content-help" data-testid="character-content-help">
      This decides which classes, species, backgrounds, feats and spells the character builder and
      Level up offer this campaign’s players, and what the rules check compares their sheets with.
      Shared content is what you share on the campaign’s Shared sources tab. A player’s own content
      is the books they imported into their own Trifold. You can change it any time in the
      campaign’s Edit details; each character follows it from its next build or level up.
    </p>
  );
}

/** The help button for Player Character Content, for a heading that names it. */
export function CharacterContentHelpButton({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle(): void;
}) {
  return (
    <button
      type="button"
      className="chrome-btn xs"
      aria-label="What is Player Character Content?"
      title="What players can build characters from in this campaign"
      aria-expanded={open}
      onClick={onToggle}
    >
      <Icon name="help" />
    </button>
  );
}

export function CharacterContentPicker({
  value,
  onChange,
  name = 'character-content',
  sharing,
  inStep = false,
}: {
  value: CharacterContent;
  onChange(next: CharacterContent): void;
  /** The radio group's name, unique on the page. */
  name?: string;
  /** In a campaign's Edit details: the books it shares, and Share it too for one it does not. */
  sharing?: { bookKeys: readonly string[]; share(book: CharacterContentBook): void };
  /** In a create step, whose heading names the setting and holds its help: no heading here. */
  inStep?: boolean;
}) {
  const [help, setHelp] = useState(false);
  const [books, setBooks] = useState<BookSummary[] | null>(null);
  const only = value.mode === 'onlyBooks';
  const srdCounts = useSrdCounts(only);

  useEffect(() => {
    if (!only || books) return;
    let live = true;
    window.trifold.books
      .list()
      .then((all) => live && setBooks(all.filter((b) => !b.unnamed && !b.off)))
      .catch(() => live && setBooks([]));
    return () => {
      live = false;
    };
  }, [only, books]);

  const listed = new Set(value.books.map((b) => b.key));
  const toggle = (book: CharacterContentBook, on: boolean) =>
    onChange({
      ...value,
      books: on
        ? [...value.books.filter((b) => b.key !== book.key), book]
        : value.books.filter((b) => b.key !== book.key),
    });

  // What the list gives, by kind; the GM's homebrew is not counted.
  const totals: Counts = {};
  for (const b of value.books) {
    const counts =
      b.kind === 'srd'
        ? srdCounts[b.key]
        : b.kind === 'book'
          ? books?.find((x) => x.key === b.key)?.counts
          : undefined;
    for (const [kind] of KINDS) totals[kind] = (totals[kind] ?? 0) + (counts?.[kind] ?? 0);
  }
  const withHomebrew = listed.has(SHARED_HOMEBREW.key);
  const lacking = NEEDED.filter((k) => !totals[k]).map(
    (k) => KINDS.find(([kind]) => kind === k)![1],
  );
  const given = KINDS.map(([kind, one, many]) => {
    const n = totals[kind] ?? 0;
    return `${n} ${n === 1 ? one : many}`;
  });

  const choices: CharacterContentBook[] = [
    ...SRD_BOOKS,
    ...(books ?? []).map((b) => ({ kind: 'book' as const, key: b.key, name: b.name })),
    SHARED_HOMEBREW,
  ];

  return (
    <fieldset className="content-setting" data-testid="character-content">
      {inStep ? (
        <legend className="sr-only">Player Character Content</legend>
      ) : (
        <legend>
          Player Character Content
          <CharacterContentHelpButton open={help} onToggle={() => setHelp((v) => !v)} />
        </legend>
      )}
      {help && !inStep && <CharacterContentHelp />}
      {MODES.map((m) => (
        <label key={m.mode} className="content-mode">
          <input
            type="radio"
            name={name}
            checked={value.mode === m.mode}
            onChange={() => onChange({ ...value, mode: m.mode })}
          />
          <span>
            <span>{m.label}</span>
            <span className="muted small">{m.detail}</span>
          </span>
        </label>
      ))}
      {only && (
        <div className="content-books" data-testid="content-books">
          {books === null ? (
            <p className="muted small">Reading your books…</p>
          ) : (
            <ul className="books-list" aria-label="Books to build from">
              {choices.map((b) => {
                const on = listed.has(b.key);
                const unshared = sharing && b.kind === 'book' && !sharing.bookKeys.includes(b.key);
                return (
                  <li key={b.key}>
                    <label>
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={(e) => toggle(b, e.target.checked)}
                      />
                      <span className="books-name">{b.name}</span>
                      {unshared && on && <span className="muted small">not shared</span>}
                    </label>
                    {unshared && on && (
                      <button type="button" className="btn small" onClick={() => sharing.share(b)}>
                        Share it too
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {value.books.length === 0 ? (
            <p className="warn-text small" role="note">
              Pick at least one book: players build only from what is listed.
            </p>
          ) : (
            <>
              <p className="muted small" data-testid="content-gives">
                This list gives {joinList(given)}
                {withHomebrew ? ', plus your shared homebrew' : ''}.
              </p>
              {!withHomebrew && lacking.length > 0 && (
                <p className="warn-text small" role="note">
                  Players can’t finish a character from this list: it has no {joinList(lacking)}.
                </p>
              )}
            </>
          )}
          <label className="field inline">
            <input
              type="checkbox"
              checked={value.letPlayersAsk}
              onChange={(e) => onChange({ ...value, letPlayersAsk: e.target.checked })}
            />
            Let players ask for anything else
          </label>
        </div>
      )}
      <div className="choice-group-label content-approvals">Approvals</div>
      <label className="content-mode">
        <input
          type="checkbox"
          checked={!!value.approveAutomatically}
          onChange={(e) => {
            const { approveAutomatically: _was, ...rest } = value;
            onChange(e.target.checked ? { ...rest, approveAutomatically: true } : rest);
          }}
        />
        <span>
          <span>Approve automatically</span>
          <span className="muted small">
            When a player shares a sheet, anything on it outside the class rules is approved for you
            and listed as approved automatically. Off, you approve or decline each one from the PC
            card.
          </span>
        </span>
      </label>
    </fieldset>
  );
}
