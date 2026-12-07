/**
 * Library › Characters and the pick lists (ADR 0091): the campaign filter built from the
 * campaigns the characters name, the search by name, the Dead and Archived marks' order, and
 * what a pick list offers. Pure.
 */

/** A character as these functions see it. */
export interface FilterableCharacter {
  id: string;
  name: string;
  campaign?: { campaignId: string; name: string } | undefined;
  dead?: boolean | undefined;
  archived?: boolean | undefined;
}

/** The campaign filter's value for characters in no campaign. */
export const NO_CAMPAIGN = '';

/**
 * The page's choices: `campaign` is a campaign id, `NO_CAMPAIGN`, or null for all; archived
 * characters are left out unless `showArchived`.
 */
export interface CharacterFilter {
  text: string;
  campaign: string | null;
  showArchived: boolean;
}

export const NO_CHARACTER_FILTER: CharacterFilter = {
  text: '',
  campaign: null,
  showArchived: false,
};

/** One choice of the campaign filter. */
export interface CampaignOption {
  /** A campaign id, or `NO_CAMPAIGN`. */
  value: string;
  /** The campaign's name as the characters keep it, the latest kept first. */
  name: string;
  count: number;
  /** The Library no longer has this campaign (the characters keep its name). */
  missing: boolean;
}

/**
 * The campaign filter's choices: each campaign a character names, by name, then No campaign when
 * any character has none. `known` holds the ids of the campaigns this Library runs or plays in.
 */
export function campaignOptions(
  characters: readonly FilterableCharacter[],
  known: ReadonlySet<string>,
): CampaignOption[] {
  const byId = new Map<string, CampaignOption>();
  let none = 0;
  for (const c of characters) {
    if (!c.campaign) {
      none += 1;
      continue;
    }
    const id = c.campaign.campaignId;
    const was = byId.get(id);
    if (was) was.count += 1;
    else {
      byId.set(id, {
        value: id,
        name: c.campaign.name,
        count: 1,
        missing: !known.has(id),
      });
    }
  }
  const options = [...byId.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.value.localeCompare(b.value),
  );
  if (none > 0) options.push({ value: NO_CAMPAIGN, name: '', count: none, missing: false });
  return options;
}

/** Whether a character shows under the page's choices. */
export function matchesCharacterFilter(c: FilterableCharacter, filter: CharacterFilter): boolean {
  if (c.archived && !filter.showArchived) return false;
  if (filter.campaign !== null && (c.campaign?.campaignId ?? NO_CAMPAIGN) !== filter.campaign) {
    return false;
  }
  const text = filter.text.trim().toLowerCase();
  return !text || c.name.toLowerCase().includes(text);
}

/** Whether the page's choices hide anything beyond the archived. */
export function characterFilterIsOn(filter: CharacterFilter): boolean {
  return filter.text.trim() !== '' || filter.campaign !== null;
}

/** The living first, then the dead, each in the order given. */
export function livingFirst<T extends FilterableCharacter>(characters: readonly T[]): T[] {
  return [...characters.filter((c) => !c.dead), ...characters.filter((c) => c.dead)];
}

/** What a pick list offers: no archived characters, and the dead last. */
export function pickableCharacters<T extends FilterableCharacter>(characters: readonly T[]): T[] {
  return livingFirst(characters.filter((c) => !c.archived));
}

/** A character's name in a pick list, with its dead mark. */
export function pickLabel(c: FilterableCharacter): string {
  return c.dead ? `${c.name} (dead)` : c.name;
}
