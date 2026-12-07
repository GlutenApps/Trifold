import { useEffect, useState } from 'react';
import { characterContentOf } from '@trifold/rules';
import { errorMessage, type Campaign, type CharacterContent } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { sharedOf } from '../players/SharedTab';
import { Icon } from '../shell/icons';
import { CharacterContentPicker } from './CharacterContentPicker';
import { plural } from '../../format';

/**
 * A campaign's Edit details (ADR 0086), under its header: its name, its rules, and Player
 * Character Content, each saved as it changes. What is shared is counted here, and changed on the
 * Shared sources tab, its one home (ADR 0067).
 */
export function CampaignDetails({
  campaign,
  onChangeSharing,
  onClose,
}: {
  campaign: Campaign;
  onChangeSharing(): void;
  onClose(): void;
}) {
  const update = useCampaignStore((s) => s.update);
  const [name, setName] = useState(campaign.name);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setName(campaign.name), [campaign.name]);

  const saveName = () => {
    const next = name.trim();
    if (!next) setName(campaign.name);
    else if (next !== campaign.name) void update({ name: next });
  };
  const setContent = (characterContent: CharacterContent) =>
    void update({ settings: { ...campaign.settings, characterContent } });

  const shared = sharedOf(campaign.settings);
  const books = shared.bookKeys.length + shared.collectionIds.length;
  const homebrew = shared.homebrewIds.length;
  const sharedLine =
    books || homebrew
      ? `${plural(books, 'book')} and ${plural(homebrew, 'homebrew record')} shared with players.`
      : 'Nothing shared with players yet.';

  return (
    <section
      className="card campaign-details"
      aria-label="Edit details"
      data-testid="campaign-details"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className="books-panel-head">
        <strong>Edit details</strong>
        <span className="spacer" />
        <button
          type="button"
          className="chrome-btn xs"
          aria-label="Close Edit details"
          title="Close"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      {error && (
        <div className="banner error wraps" role="alert">
          <span>{error}</span>
          <button type="button" className="btn small" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}
      <div className="row">
        <label className="field grow">
          Name
          <input
            type="text"
            aria-label="Campaign name"
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') saveName();
            }}
          />
        </label>
        <label className="field">
          Rules
          <select
            aria-label="Rules"
            value={campaign.preferredEdition === '2014' ? '2014' : '2024'}
            onChange={(e) => void update({ preferredEdition: e.target.value as '2024' | '2014' })}
          >
            <option value="2024">2024 rules</option>
            <option value="2014">2014 rules</option>
          </select>
        </label>
      </div>
      <label className="field inline">
        <input
          type="checkbox"
          checked={campaign.allowLegacy}
          onChange={(e) => void update({ allowLegacy: e.target.checked })}
        />
        Include legacy options
        <span className="muted small">SRD 5.1 options beside the 2024 ones</span>
      </label>
      <CharacterContentPicker
        value={characterContentOf(campaign.settings)}
        onChange={setContent}
        name="campaign-content"
        sharing={{
          bookKeys: shared.bookKeys,
          share: (book) => {
            setError(null);
            window.trifold.books
              .share([book.key], campaign.id, true)
              .then(() => useCampaignStore.getState().load())
              .catch((err: unknown) => setError(errorMessage(err)));
          },
        }}
      />
      <div className="row">
        <span className="muted small" data-testid="campaign-shared-line">
          {sharedLine}
        </span>
        <span className="spacer" />
        <button type="button" className="btn small" onClick={onChangeSharing}>
          Change sharing
        </button>
      </div>
    </section>
  );
}
