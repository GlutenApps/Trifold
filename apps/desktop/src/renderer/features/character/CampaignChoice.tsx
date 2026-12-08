import { useEffect, useState } from 'react';
import type { CampaignSummary, JoinedSummary } from '@trifold/api';
import { errorMessage, type Character } from '@trifold/schema';
import { useJoinedStore } from '../../stores/joinedStore';
import { campaignLabel } from '../../format';
import { InlineConfirm } from '../shell/InlineConfirm';

/**
 * The campaigns a character can be in (ADR 0086, ADR 0091): those this Library plays in and those
 * it runs, read once. `skip` reads nothing (New character from a joined campaign, which asks
 * nothing). `loaded` turns true once both lists are in, failed reads counting as empty.
 */
export function useCampaignLists(skip = false): {
  running: CampaignSummary[];
  playing: JoinedSummary[];
  loaded: boolean;
} {
  const [lists, setLists] = useState<{ running: CampaignSummary[]; playing: JoinedSummary[] }>({
    running: [],
    playing: [],
  });
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (skip) return;
    let live = true;
    void Promise.all([
      window.trifold.campaigns.list().catch(() => [] as CampaignSummary[]),
      window.trifold.joined.list().catch(() => [] as JoinedSummary[]),
    ]).then(([running, playing]) => {
      if (!live) return;
      setLists({ running, playing });
      setLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [skip]);
  return { ...lists, loaded };
}

/** The joined campaigns where a character is the sheet for a PC (ADR 0091). */
export function pairedAt(
  joined: readonly JoinedSummary[],
  characterId: string,
  except?: string,
): JoinedSummary[] {
  return joined.filter(
    (j) =>
      j.campaignId !== except && j.sheets.some((s) => s.characterId === characterId && !s.leaving),
  );
}

/**
 * Takes a character off the tables it is the sheet at (ADR 0091), all but `except`'s: moving it
 * to another campaign, or archiving it. One at a table leaves that campaign at its next
 * connection (ADR 0093). Resolves to what went wrong, or null.
 */
export async function takeOffTables(
  character: Pick<Character, 'id' | 'name'>,
  except?: string,
): Promise<string | null> {
  const joined = useJoinedStore.getState();
  try {
    for (const j of pairedAt(joined.joined, character.id, except)) {
      await window.trifold.joined.leaveCharacter(j.campaignId, character.id);
    }
    return null;
  } catch (err) {
    return `Couldn’t take ${character.name} off that table: ${errorMessage(err)}`;
  } finally {
    await joined.load();
  }
}

/**
 * Campaign, in the sheet's edit state beside the rules (ADR 0091): the one campaign the
 * character is in, or No campaign. A campaign this Library no longer has stays listed by its
 * kept name. Moving a character that is the sheet at a joined campaign's table takes it off that
 * table, and asks inline first.
 */
export function CampaignChoice({
  character,
  onChange,
}: {
  character: Pick<Character, 'id' | 'name' | 'campaign'>;
  onChange(campaign: Character['campaign'] | undefined): void;
}) {
  const { running, playing, loaded } = useCampaignLists();
  const joined = useJoinedStore((s) => s.joined);
  const [moving, setMoving] = useState<{ to: Character['campaign'] | undefined } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const current = character.campaign;
  const known =
    !current ||
    playing.some((j) => j.campaignId === current.campaignId) ||
    running.some((c) => c.id === current.campaignId);

  const pick = (id: string): Character['campaign'] | undefined => {
    if (!id) return undefined;
    if (current?.campaignId === id) return current;
    const play = playing.find((j) => j.campaignId === id);
    if (play) return { campaignId: id, name: play.campaignName };
    const run = running.find((c) => c.id === id);
    return run ? { campaignId: id, name: run.name } : undefined;
  };
  // Where it is the sheet now and would leave.
  const leaving = (to: Character['campaign'] | undefined) =>
    pairedAt(joined, character.id, to?.campaignId);
  const move = async (to: Character['campaign'] | undefined) => {
    setProblem(null);
    const failed = await takeOffTables(character, to?.campaignId);
    // Still at that table: the campaign stays as it was.
    if (failed) setProblem(failed);
    else onChange(to);
  };

  return (
    <span className="ed-campaign">
      <select
        aria-label="Campaign"
        value={current?.campaignId ?? ''}
        onChange={(e) => {
          const to = pick(e.target.value);
          if (leaving(to).length) setMoving({ to });
          else onChange(to);
        }}
      >
        <option value="">No campaign</option>
        {playing.length > 0 && (
          <optgroup label="Campaigns you play in">
            {playing.map((j) => (
              <option key={j.campaignId} value={j.campaignId}>
                {campaignLabel(j.campaignName)}
              </option>
            ))}
          </optgroup>
        )}
        {running.length > 0 && (
          <optgroup label="Your campaigns">
            {running.map((c) => (
              <option key={c.id} value={c.id}>
                {campaignLabel(c.name)}
              </option>
            ))}
          </optgroup>
        )}
        {current && !known && (
          <option value={current.campaignId}>
            {loaded
              ? `${campaignLabel(current.name)} (not in this Library)`
              : campaignLabel(current.name)}
          </option>
        )}
      </select>
      {moving && (
        <InlineConfirm
          name={character.name}
          verb="Move"
          tone="primary"
          question={`${character.name} is your sheet at ${leaving(moving.to)
            .map((j) => campaignLabel(j.campaignName))
            .join(' and ')}. Moving takes it off that table.`}
          onConfirm={() => {
            const to = moving.to;
            setMoving(null);
            void move(to);
          }}
          onKeep={() => setMoving(null)}
        />
      )}
      {problem && (
        <div className="banner error wraps" role="alert">
          {problem}
        </div>
      )}
    </span>
  );
}
