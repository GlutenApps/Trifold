import { useState } from 'react';
import type { Character } from '@trifold/schema';
import { campaignLabel } from '../../format';
import { useCharacterStore } from '../../stores/characterStore';
import { useJoinedStore } from '../../stores/joinedStore';
import { Icon } from '../shell/icons';
import { InlineConfirm } from '../shell/InlineConfirm';
import { pairedAt, takeOffTables } from './CampaignChoice';

/**
 * A character's campaign and marks at a glance (ADR 0091): the campaign pill on its card, and
 * the player's own Dead and Archived marks with the buttons that set them. Neither mark is shared
 * with the GM or changes anything at a table.
 */

/**
 * The campaign the character is in, leading its card's detail line: the campaign's name with an
 * accent border, muted and dashed when this Library no longer has it, and "At the table as <PC>"
 * while it is the sheet for a PC held. Nothing for No campaign. Not a button: filtering is the
 * campaign filter's.
 */
export function CampaignPill({
  campaign,
  missing,
  atTableAs,
}: {
  campaign: Character['campaign'];
  missing: boolean;
  /** The PC it is the sheet for at a connected table, if any. */
  atTableAs?: string | null | undefined;
}) {
  if (!campaign) return null;
  const name = campaignLabel(campaign.name);
  return (
    <>
      <span
        className={`campaign-pill${missing ? ' missing' : ''}`}
        title={missing ? `${name}: not in this Library any more` : name}
        data-testid="campaign-pill"
      >
        <Icon name="campaign" />
        <span className="campaign-pill-name">{name}</span>
      </span>
      {atTableAs && (
        <span className="at-table" data-testid="at-table">
          At the table as {atTableAs}
        </span>
      )}
    </>
  );
}

/** The marks after the pill: dead, and archived while archived characters are shown. */
export function MarkBadges({ character }: { character: Pick<Character, 'dead' | 'archived'> }) {
  return (
    <>
      {character.dead && <span className="badge warn">dead</span>}
      {character.archived && <span className="badge">archived</span>}
    </>
  );
}

/** Mark dead or Mark alive, by hand (ADR 0091): for an External character, or a death away. */
export function DeadToggle({ character }: { character: Pick<Character, 'id' | 'name' | 'dead'> }) {
  const change = useCharacterStore((s) => s.change);
  const dead = !!character.dead;
  return (
    <button
      type="button"
      className={`chrome-btn${dead ? ' on' : ''}`}
      aria-pressed={dead}
      aria-label={dead ? `Mark ${character.name} alive` : `Mark ${character.name} dead`}
      title={dead ? 'Mark alive' : 'Mark dead: the character stays in your Library'}
      onClick={() => change(character.id, { dead: !dead })}
    >
      <Icon name="skull" />
    </button>
  );
}

/**
 * Archive or Unarchive (ADR 0091): an archived character is hidden from the lists until Show
 * archived. Archiving one that is the sheet at a table asks inline first, then takes it off the
 * table; when that fails, it stays as it was and a banner says why.
 */
export function ArchiveToggle({
  character,
}: {
  character: Pick<Character, 'id' | 'name' | 'archived'>;
}) {
  const change = useCharacterStore((s) => s.change);
  const joined = useJoinedStore((s) => s.joined);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const archived = !!character.archived;
  const tables = pairedAt(joined, character.id);

  const archive = async () => {
    setProblem(null);
    const failed = await takeOffTables(character);
    if (failed) setProblem(failed);
    else change(character.id, { archived: true });
  };

  return (
    <>
      {asking ? (
        <InlineConfirm
          name={character.name}
          verb="Archive"
          tone="primary"
          question={`${character.name} is your sheet at ${tables
            .map((j) => campaignLabel(j.campaignName))
            .join(' and ')}. Archiving takes ${character.name} off the table.`}
          onConfirm={() => {
            setAsking(false);
            void archive();
          }}
          onKeep={() => setAsking(false)}
        />
      ) : (
        <button
          type="button"
          className={`chrome-btn${archived ? ' on' : ''}`}
          aria-pressed={archived}
          aria-label={archived ? `Unarchive ${character.name}` : `Archive ${character.name}`}
          title={archived ? 'Unarchive: back in the lists' : 'Archive: hide from the lists'}
          onClick={() => {
            if (archived) change(character.id, { archived: false });
            else if (tables.length > 0) setAsking(true);
            else void archive();
          }}
        >
          <Icon name="folder" />
        </button>
      )}
      {problem && (
        <div className="banner error wraps" role="alert">
          {problem}
        </div>
      )}
    </>
  );
}

/**
 * Dead in the turn bar (ADR 0091): beside the death saves whenever HP is 0, whatever brought it
 * there, so the player can mark the character dead without rolling. Once pressed it stays, with
 * Mark alive, whatever the HP does after; bringing the character back is the GM's ruling.
 */
export function DeadMark({
  character,
  down,
}: {
  character: Pick<Character, 'id' | 'name' | 'dead'>;
  /** HP is 0: the death saves show. */
  down: boolean;
}) {
  const change = useCharacterStore((s) => s.change);
  if (!character.dead && !down) return null;
  return (
    <div className="tb-conc tb-dead" role="group" aria-label="Dead">
      {character.dead ? (
        <>
          <span className="badge warn" role="status">
            Dead
          </span>
          <button
            type="button"
            className="btn small"
            onClick={() => change(character.id, { dead: false })}
          >
            <Icon name="heart" />
            Mark alive
          </button>
        </>
      ) : (
        <button
          type="button"
          className="btn small"
          aria-label={`Mark ${character.name} dead`}
          title="Mark dead: the character stays in your Library, and nothing changes at the table"
          onClick={() => change(character.id, { dead: true })}
        >
          <Icon name="skull" />
          Dead
        </button>
      )}
    </div>
  );
}
