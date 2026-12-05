import { useCampaignStore } from '../../stores/campaignStore';

/**
 * A campaign write that failed, said in the panel that asked for it (CLAUDE.md: never a silent
 * no-op). The store holds one error, so every open panel that writes through it shows the same
 * banner, and Dismiss in one clears them all.
 */
export function CampaignErrorBanner() {
  const error = useCampaignStore((s) => s.error);
  const clearError = useCampaignStore((s) => s.clearError);
  if (!error) return null;
  return (
    <div className="banner error" role="alert" data-testid="campaign-error">
      <span>{error}</span>
      <button type="button" className="btn small" onClick={clearError}>
        Dismiss
      </button>
    </div>
  );
}
