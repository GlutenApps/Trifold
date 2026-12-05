import { useEffect, useState } from 'react';
import { asksAllowed, characterContentOf, type ContentKind } from '@trifold/rules';
import type { CharacterContent, RecordKind } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { useJoinedStore } from '../../stores/joinedStore';
import { useSourcesStore } from '../../stores/sourcesStore';

/**
 * A content set's keys (ADR 0086), for the rules check's options outside a campaign's Player
 * Character Content: the species, backgrounds, feats and spells the compendium lists for the
 * campaign, by key, in every edition its setting gives. Classes and subclasses come from the class
 * definitions the check already reads. Read once per campaign, and again when sources change.
 */

export type RecordKeys = Readonly<Record<Exclude<ContentKind, 'class' | 'subclass'>, Set<string>>>;

const KINDS: ReadonlyArray<Exclude<ContentKind, 'class' | 'subclass'> & RecordKind> = [
  'species',
  'background',
  'feat',
  'spell',
];
const PAGE = 2000;
const loaded = new Map<string, Promise<RecordKeys | null>>();

useSourcesStore.subscribe((now, before) => {
  if (now.sources !== before.sources) loaded.clear();
});
// A campaign's setting or sharing changed (the GM's own, or a joined one's as its table sent it).
useCampaignStore.subscribe((now, before) => {
  if (now.current?.campaign.settings !== before.current?.campaign.settings) loaded.clear();
});
useJoinedStore.subscribe((now, before) => {
  if (now.joined !== before.joined) loaded.clear();
});

async function keysOf(kind: RecordKind, contentFor: string): Promise<Set<string>> {
  const keys = new Set<string>();
  for (let offset = 0; ; offset += PAGE) {
    const found = await window.trifold.compendium.search({
      kind,
      contentFor,
      limit: PAGE,
      offset,
    });
    for (const r of found.rows) keys.add(r.key);
    if (found.rows.length < PAGE || offset + PAGE >= found.total) return keys;
  }
}

/** The keys of a campaign's content set; null when they could not be read. */
export function contentKeys(contentFor: string): Promise<RecordKeys | null> {
  let p = loaded.get(contentFor);
  if (!p) {
    p = Promise.all(KINDS.map((k) => keysOf(k, contentFor))).then(
      ([species, background, feat, spell]) => ({
        species: species!,
        background: background!,
        feat: feat!,
        spell: spell!,
      }),
      () => {
        loaded.delete(contentFor);
        return null;
      },
    );
    loaded.set(contentFor, p);
  }
  return p;
}

/** `contentKeys` for a campaign, or null with none, while reading, or when they failed. */
export function useContentKeys(contentFor: string | null): RecordKeys | null {
  const sources = useSourcesStore((s) => s.sources);
  // Read again when what cleared the cache above changes, not only when the sheet remounts.
  const settings = useCampaignStore((s) => s.current?.campaign.settings);
  const joined = useJoinedStore((s) => s.joined);
  const [state, setState] = useState<{ key: string; keys: RecordKeys | null } | null>(null);
  useEffect(() => {
    if (contentFor === null) return;
    let live = true;
    void contentKeys(contentFor).then((keys) => live && setState({ key: contentFor, keys }));
    return () => {
      live = false;
    };
  }, [contentFor, sources, settings, joined]);
  return contentFor !== null && state?.key === contentFor ? state.keys : null;
}

/**
 * A campaign's Player Character Content as this Trifold has it: the open campaign's own setting
 * for the GM, a joined campaign's as its table sent it for a player.
 */
export function useCharacterContent(campaignId: string | null): CharacterContent {
  const own = useCampaignStore((s) =>
    s.current?.campaign.id === campaignId ? s.current?.campaign.settings : undefined,
  );
  const joined = useJoinedStore((s) =>
    campaignId === null ? undefined : s.joined.find((j) => j.campaignId === campaignId),
  );
  return characterContentOf(
    own ?? (joined?.characterContent ? { characterContent: joined.characterContent } : undefined),
  );
}

/**
 * Whether the builder offers what a player may ask their GM for (ADR 0086): only for a joined
 * campaign whose setting lets its players ask. A GM building for their own campaign has no one to
 * ask.
 */
export function useAsksAllowed(campaignId: string | null): boolean {
  const content = useJoinedStore((s) =>
    campaignId === null
      ? undefined
      : s.joined.find((j) => j.campaignId === campaignId)?.characterContent,
  );
  return !!content && asksAllowed(content);
}
