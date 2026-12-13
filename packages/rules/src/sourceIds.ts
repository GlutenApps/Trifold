import type { CompendiumRecord, RecordKind, RecordRef } from '@trifold/schema';

/**
 * How source ids and record ids are spelled, in one place: the Library's homebrew, a campaign's
 * own creatures (ADR 0035), what a GM shared with a joined campaign (ADR 0060) and the bundled
 * SRD.
 */

/** The id of the Library's homebrew source. */
export const HOMEBREW_SOURCE_ID = 'homebrew';

/**
 * The homebrew source's name: what it is called in the Library, and the source name homebrew
 * shared with a joined campaign carries, by which the player's side tells it apart.
 */
export const HOMEBREW_SOURCE_NAME = 'Homebrew';

/** The start of the id of a campaign's own creature source. */
export const CAMPAIGN_SOURCE_PREFIX = 'campaign:';

/** A campaign's own source id (ADR 0035): one per campaign folder. */
export const campaignSourceId = (slug: string): string => `${CAMPAIGN_SOURCE_PREFIX}${slug}`;

/** True for the id of a campaign's own creature source. */
export const isCampaignSource = (sourceId: string): boolean =>
  sourceId.startsWith(CAMPAIGN_SOURCE_PREFIX);

/** The start of a joined campaign's shared source id on the player's side. */
export const SHARED_SOURCE_PREFIX = 'shared:';

/** The id of the source a joined campaign's shared content lives in. */
export const sharedSourceId = (campaignId: string): string =>
  `${SHARED_SOURCE_PREFIX}${campaignId}`;

/** True for the id of a joined campaign's shared source. */
export const isSharedSource = (sourceId: string): boolean =>
  sourceId.startsWith(SHARED_SOURCE_PREFIX);

/** The start of every bundled source's id, and of every record id in one. */
const BUNDLED_PREFIX = 'srd-';

/** Bundled sources: they ship with every Trifold, so their records always resolve. */
export function isBundledSource(sourceId: string): boolean {
  return sourceId.startsWith(BUNDLED_PREFIX);
}

/** True for the id of a record in a bundled source, which every Trifold has. */
export function isBundledRecordId(recordId: string): boolean {
  return recordId.startsWith(BUNDLED_PREFIX);
}

/**
 * The record a character's linked row reads, from every record of its key in the compendium's
 * order (`findByKey`). The GM's chosen version, homebrew and books come first and stay first,
 * whatever the edition; only when the first is a bundled SRD record does a character of the
 * other edition read the SRD record of its own, so a legacy (2014) character's rows show the
 * SRD 5.1 text and numbers rather than the 2024 ones.
 */
export function recordForEdition<T extends Pick<CompendiumRecord, 'sourceId' | 'edition'>>(
  found: readonly T[],
  edition: '2014' | '2024' | undefined,
): T | undefined {
  const first = found[0];
  if (!first || !edition || first.edition === edition || !isBundledSource(first.sourceId))
    return first;
  return found.find((r) => isBundledSource(r.sourceId) && r.edition === edition) ?? first;
}

/** What a record id of the DM's own records may hold, so it is safe as a file name. */
export const RECORD_ID = /^[A-Za-z0-9:_-]+$/;

/** The end of the name the campaign importer gives a campaign file's stat blocks. */
export const CAMPAIGN_FILE_SUFFIX = ' (campaign file)';

/** What names a record wherever one is referred to: its id, source, key and edition. */
export function refOf(
  record: Pick<CompendiumRecord, 'id' | 'sourceId' | 'key' | 'edition'>,
): RecordRef {
  return {
    recordId: record.id,
    sourceId: record.sourceId,
    key: record.key,
    edition: record.edition,
  };
}

/**
 * The record kinds a source the GM shares gives players (ADR 0060). `monster` is not one of
 * them: creatures never pass by source. One list for what main sends and what the GM's Shared
 * sources tab counts.
 */
export const PLAYER_FACING_KINDS: readonly RecordKind[] = [
  'spell',
  'item',
  'feat',
  'species',
  'background',
  'class',
  'condition',
  'rule',
];
