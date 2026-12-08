import { useCallback, useEffect, useMemo, useState } from 'react';
import { iconUrl, libraryUrl, mediaUrl, type ArtFolderFile } from '@trifold/api';
import { errorMessage } from '@trifold/schema';
import { TokenDisc } from '../../../playerUi/TokenDisc';
import { useArtStore } from '../../stores/artStore';
import { useCampaignStore } from '../../stores/campaignStore';
import { useIconStore, type GlyphCreature } from '../../stores/iconStore';
import { usePresenterStore } from '../../stores/presenterStore';
import { searchAll } from '../compendium/searchAll';
import { ArtThumb } from '../shell/ArtThumb';
import { Icon } from '../shell/icons';
import { InlineConfirm } from '../shell/InlineConfirm';
import { creatureTypeText, matchArtFiles, type ArtMatch, type GlyphMatch } from '@trifold/rules';
import { plural } from '../../format';

/**
 * Library › Images (ADR 0033): everything that can be a token, to see what still needs art and
 * add it. Compendium creatures (art shared by every source and edition, in every campaign) and
 * every campaign's PCs and NPCs (their portrait). Add from folder matches files to creatures by
 * name and shows the matches and misses before adding anything. A creature, or an NPC with a stat
 * block, that has no art shows its token as the map would draw it: the game-icons glyph on a disc,
 * marked when it is only the creature type's generic icon (DESIGN.md §6.8).
 */
type RowKind = 'creature' | 'pc' | 'npc';

interface Row {
  id: string;
  kind: RowKind;
  name: string;
  /** Creature type, or the campaign's name for a PC or NPC. */
  detail: string;
  source: string;
  campaignId?: string;
  /** The creature's key, or a character's id. */
  key: string;
  url: string | undefined;
  /** An NPC showing its stat block's art rather than its own portrait. */
  borrowed?: boolean;
  /** An NPC's stat block key, whose art it shows without a portrait. */
  statBlock?: string;
  /** Who its token's glyph is looked up for without art: creatures and NPCs with a stat block. */
  token?: GlyphCreature;
}

const PAGE = 100;
const KIND_LABEL: Record<RowKind, string> = { creature: 'Creature', pc: 'PC', npc: 'NPC' };

export function ImagesPage() {
  const byKey = useArtStore((s) => s.byKey);
  const setCreature = useArtStore((s) => s.setCreature);
  const removeCreature = useArtStore((s) => s.removeCreature);
  const storeError = useArtStore((s) => s.error);
  const clearStoreError = useArtStore((s) => s.clearError);
  const openCampaignId = useCampaignStore((s) => s.current?.campaign.id ?? null);
  const matchCreature = useIconStore((s) => s.matchCreature);
  // Re-render once the tables and the icon set have loaded.
  useIconStore((s) => s.available);
  const campaignStyle = usePresenterStore((s) => s.liveOptions.tokenStyle);
  // The plain style draws initials, never a glyph; the preview is for the glyph.
  const tokenStyle = campaignStyle === 'plain' ? 'engraved' : campaignStyle;
  const [creatures, setCreatures] = useState<
    Array<{ key: string; name: string; type: string; subtype?: string; source: string }>
  >([]);
  const [characters, setCharacters] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<RowKind | ''>('');
  const [needsArt, setNeedsArt] = useState(false);
  const [genericOnly, setGenericOnly] = useState(false);
  const [source, setSource] = useState('');
  const [campaign, setCampaign] = useState('');
  const [type, setType] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [folder, setFolder] = useState<{ matches: ArtMatch[]; misses: ArtFolderFile[] } | null>(
    null,
  );

  useEffect(() => {
    void useIconStore.getState().load();
  }, []);

  useEffect(() => {
    void searchAll({ kind: 'monster', collapse: true })
      .then((rows) =>
        setCreatures(
          rows.map((row) => ({
            key: row.key,
            name: row.displayName,
            type: row.type ?? '',
            ...(row.subtype ? { subtype: row.subtype } : {}),
            source: row.sourceName,
          })),
        ),
      )
      .catch((err: unknown) => setError(errorMessage(err)));
  }, []);

  const loadCharacters = useCallback(async () => {
    try {
      const bundles = await window.trifold.campaigns.bundles();
      const rows: Row[] = [];
      for (const b of bundles) {
        const slug = b.campaign.slug;
        for (const pc of b.pcs) {
          rows.push({
            id: `pc:${b.campaign.id}:${pc.id}`,
            kind: 'pc',
            name: pc.name,
            detail: b.campaign.name,
            source: '',
            campaignId: b.campaign.id,
            key: pc.id,
            url: pc.portrait ? mediaUrl(slug, pc.portrait) : undefined,
          });
        }
        for (const npc of b.npcs) {
          rows.push({
            id: `npc:${b.campaign.id}:${npc.id}`,
            kind: 'npc',
            name: npc.name,
            detail: b.campaign.name,
            source: '',
            campaignId: b.campaign.id,
            key: npc.id,
            url: npc.portrait ? mediaUrl(slug, npc.portrait) : undefined,
            ...(npc.portrait || !npc.recordRef
              ? {}
              : { borrowed: true, statBlock: npc.recordRef.key }),
          });
        }
      }
      setCharacters(rows);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);
  useEffect(() => {
    void loadCharacters();
  }, [loadCharacters]);

  const rows: Row[] = useMemo(() => {
    const artUrl = (key: string) => {
      const art = byKey[`monster:${key}`];
      return art ? libraryUrl(art.path, art.version) : undefined;
    };
    const typeOf = new Map(creatures.map((c) => [c.key, creatureTypeText(c.type, c.subtype)]));
    const creatureRows: Row[] = creatures.map((c) => ({
      id: `creature:${c.key}`,
      kind: 'creature',
      name: c.name,
      detail: c.type,
      source: c.source,
      key: c.key,
      url: artUrl(c.key),
      token: { name: c.name, type: typeOf.get(c.key) ?? '' },
    }));
    // An NPC without a portrait shows its stat block's art, marked as borrowed, and without that
    // its token's glyph, from its own name and its stat block's type, as the map picks it.
    const characterRows = (characters ?? []).map((r) =>
      r.borrowed && r.statBlock
        ? {
            ...r,
            url: artUrl(r.statBlock),
            token: { name: r.name, type: typeOf.get(r.statBlock) ?? '' },
          }
        : r,
    );
    return [...creatureRows, ...characterRows].sort((a, b) => a.name.localeCompare(b.name));
  }, [creatures, characters, byKey]);

  /** The glyph a row's token shows, with how it was found; null with art or without a glyph. */
  const glyphOf = (r: Row): GlyphMatch | null =>
    r.url || !r.token ? null : matchCreature(r.token);

  const q = query.trim().toLowerCase();
  const filtered = rows.filter(
    (r) =>
      (!kind || r.kind === kind) &&
      (!needsArt || !r.url || r.borrowed) &&
      (!source || r.source === source) &&
      (!campaign || r.campaignId === campaign) &&
      (!type || r.detail === type) &&
      (!q || r.name.toLowerCase().includes(q)) &&
      (!genericOnly || glyphOf(r)?.via === 'type'),
  );
  const sources = [...new Set(creatures.map((c) => c.source))].sort();
  const types = [...new Set(creatures.map((c) => c.type).filter(Boolean))].sort();
  const campaigns = [
    ...new Map((characters ?? []).map((r) => [r.campaignId!, r.detail])).entries(),
  ].sort((a, b) => a[1].localeCompare(b[1]));
  const missing = rows.filter((r) => !r.url).length;

  const setFor = async (r: Row) => {
    setError(null);
    try {
      if (r.kind === 'creature') {
        await setCreature('monster', r.key);
      } else if (await window.trifold.art.setCharacter(r.campaignId!, r.kind, r.key)) {
        await afterCharacterChange(r);
      }
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  const removeFor = async (r: Row) => {
    setConfirm(null);
    setError(null);
    try {
      if (r.kind === 'creature') await removeCreature('monster', r.key);
      else {
        await window.trifold.art.removeCharacter(r.campaignId!, r.kind, r.key);
        await afterCharacterChange(r);
      }
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  /** A character's portrait changed: re-read the list, and the open campaign when it is theirs. */
  const afterCharacterChange = async (r: Row) => {
    await loadCharacters();
    if (r.campaignId === openCampaignId) await useCampaignStore.getState().refreshCharacters();
  };

  const chooseFolder = async () => {
    setError(null);
    try {
      const files = await window.trifold.art.chooseFolder();
      if (!files) return;
      const known = new Map(
        creatures.map((c) => [c.key, { name: c.name, hasArt: !!byKey[`monster:${c.key}`] }]),
      );
      setFolder(matchArtFiles(files, known));
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <section className="images-page" aria-label="Images">
      <div className="row">
        <h1>Images</h1>
        <span className="spacer" />
        <button type="button" className="btn" onClick={() => void chooseFolder()}>
          <Icon name="folder" />
          Add from folder…
        </button>
      </div>
      <p className="muted">
        Art for every creature, PC and NPC that can be a token. A creature&rsquo;s art shows on
        every token of it in every campaign and on its compendium page; a PC&rsquo;s or NPC&rsquo;s
        on its card and its tokens. Pictures are fitted to 512 px as they come in.{' '}
        {missing > 0 && <span data-testid="images-missing">{missing} still need art.</span>}
      </p>
      {(error ?? storeError) && (
        <div className="banner error" role="alert">
          <span>{error ?? storeError}</span>
          <button
            type="button"
            className="btn small"
            onClick={() => {
              setError(null);
              clearStoreError();
            }}
          >
            Dismiss
          </button>
        </div>
      )}

      {folder && (
        <FolderPreview
          folder={folder}
          onCancel={() => setFolder(null)}
          onDone={() => setFolder(null)}
          onAdd={async (m) => {
            await setCreature('monster', m.key, m.file.path);
          }}
        />
      )}

      <div className="row filters images-filters">
        <input
          type="text"
          aria-label="Find by name"
          placeholder="Find by name"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setShown(PAGE);
          }}
        />
        <select
          aria-label="Kind"
          value={kind}
          onChange={(e) => setKind(e.target.value as RowKind | '')}
        >
          <option value="">Creatures, PCs and NPCs</option>
          <option value="creature">Creatures</option>
          <option value="pc">PCs</option>
          <option value="npc">NPCs</option>
        </select>
        <select aria-label="Type" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">Any type</option>
          {types.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <select aria-label="Source" value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">All sources</option>
          {sources.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          aria-label="Campaign"
          value={campaign}
          onChange={(e) => setCampaign(e.target.value)}
        >
          <option value="">All campaigns</option>
          {campaigns.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <label className="check">
          <input
            type="checkbox"
            checked={needsArt}
            onChange={(e) => setNeedsArt(e.target.checked)}
          />
          Needs art
        </label>
        <label className="check" title="Only tokens showing their creature type's generic icon">
          <input
            type="checkbox"
            checked={genericOnly}
            onChange={(e) => {
              setGenericOnly(e.target.checked);
              setShown(PAGE);
            }}
          />
          Generic icon
        </label>
      </div>

      <p className="muted small">
        {filtered.length.toLocaleString()} {filtered.length === 1 ? 'entry' : 'entries'}
      </p>
      <ul className="images-list">
        {filtered.slice(0, shown).map((r) => {
          const glyph = glyphOf(r);
          return (
            <li key={r.id} className="images-row" data-testid="images-row">
              <span className="images-thumb">
                {r.url ? (
                  <ArtThumb url={r.url} label={r.name} />
                ) : glyph ? (
                  <span className="images-token" data-testid="images-token" aria-hidden="true">
                    <TokenDisc
                      token={{
                        label: r.name,
                        role: r.kind === 'npc' ? 'neutral' : 'enemy',
                        kind: 'creature',
                        dead: false,
                        glyphUrl: iconUrl(glyph.icon),
                      }}
                      style={tokenStyle}
                      size={28}
                      showLabel={false}
                    />
                  </span>
                ) : (
                  <span className="art-thumb small empty" aria-hidden="true" />
                )}
              </span>
              <span className="images-name">
                <span className="images-title">
                  <strong>{r.name}</strong>
                  {glyph?.via === 'type' && (
                    <span
                      className="badge"
                      title="Nothing in its name matched, so its token shows its creature type's icon"
                    >
                      Generic icon
                    </span>
                  )}
                </span>
                <span className="muted small">
                  {[KIND_LABEL[r.kind], r.detail, r.source, r.borrowed ? 'from its stat block' : '']
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              <span className="spacer" />
              {confirm === r.id ? (
                <InlineConfirm
                  name={r.name}
                  verb="Remove"
                  question={`Remove ${r.name}'s art?`}
                  onConfirm={() => void removeFor(r)}
                  onKeep={() => setConfirm(null)}
                />
              ) : (
                <span className="row-actions">
                  <button
                    type="button"
                    className="chrome-btn xs"
                    aria-label={`${r.url && !r.borrowed ? 'Replace' : 'Add'} art for ${r.name}`}
                    title={r.url && !r.borrowed ? 'Replace the art' : 'Add art'}
                    onClick={() => void setFor(r)}
                  >
                    <Icon name={r.url && !r.borrowed ? 'refresh' : 'plus'} />
                  </button>
                  {r.url && !r.borrowed && (
                    <button
                      type="button"
                      className="chrome-btn xs danger"
                      aria-label={`Remove art for ${r.name}`}
                      title="Remove the art"
                      onClick={() => setConfirm(r.id)}
                    >
                      <Icon name="trash" />
                    </button>
                  )}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {filtered.length > shown && (
        <button type="button" className="btn" onClick={() => setShown(shown + PAGE)}>
          Show {Math.min(PAGE, filtered.length - shown)} more
        </button>
      )}
    </section>
  );
}

/** What Add from folder found, before anything is added. */
function FolderPreview({
  folder,
  onAdd,
  onCancel,
  onDone,
}: {
  folder: { matches: ArtMatch[]; misses: ArtFolderFile[] };
  onAdd(match: ArtMatch): Promise<void>;
  onCancel(): void;
  onDone(): void;
}) {
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const todo = folder.matches.filter((m) => replace || !m.hasArt);
  const run = async () => {
    setBusy({ done: 0, total: todo.length });
    for (const [i, m] of todo.entries()) {
      await onAdd(m);
      setBusy({ done: i + 1, total: todo.length });
    }
    onDone();
  };
  return (
    <div className="books-panel images-folder" role="group" aria-label="Add from folder">
      <div className="panel-head">
        <strong>
          {plural(folder.matches.length, 'match', 'matches')} · {folder.misses.length} not matched
        </strong>
      </div>
      {folder.matches.length > 0 && (
        <ul className="images-matches">
          {folder.matches.map((m) => (
            <li key={m.file.path} className={!replace && m.hasArt ? 'muted' : undefined}>
              {m.file.name} → <strong>{m.name}</strong>
              {m.hasArt && (
                <span className="badge">{replace ? 'replaces art' : 'has art, kept'}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {folder.misses.length > 0 && (
        <details>
          <summary className="muted small">Not matched: name the files after the creature</summary>
          <p className="muted small">{folder.misses.map((f) => f.name).join(', ')}</p>
        </details>
      )}
      <label className="check">
        <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
        Replace art that is already set
      </label>
      <div className="books-panel-foot">
        <button type="button" className="btn" onClick={onCancel} disabled={!!busy}>
          Cancel
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={todo.length === 0 || !!busy}
          onClick={() => void run()}
        >
          {busy ? `Adding ${busy.done} of ${busy.total}…` : `Add ${todo.length}`}
        </button>
      </div>
    </div>
  );
}
