import { useEffect, useState } from 'react';
import type { Character } from '@trifold/schema';

/**
 * The campaign a character is being built for (ADR 0086), under the builder's heading: what it
 * offers comes from that campaign's Player Character Content. A book its Only these books list
 * names that this Library has neither shared nor as the player's own copy is named, with what to
 * do about it.
 */
export function BuildingFor({ builtFor }: { builtFor: Character['builtFor'] | null | undefined }) {
  const campaignId = builtFor?.campaignId ?? null;
  const [missing, setMissing] = useState<{ id: string; names: string[] } | null>(null);
  useEffect(() => {
    if (!campaignId) return;
    let live = true;
    window.trifold.joined
      .booksMissing(campaignId)
      .then((names) => live && setMissing({ id: campaignId, names }))
      .catch(() => live && setMissing({ id: campaignId, names: [] }));
    return () => {
      live = false;
    };
  }, [campaignId]);
  if (!builtFor) return null;
  const names = missing?.id === campaignId ? missing.names : [];
  return (
    <div className="building-for" data-testid="building-for">
      <p className="muted small">For {builtFor.name}: what its Player Character Content allows.</p>
      {names.map((name) => (
        <p key={name} className="warn-text small" role="note">
          This campaign builds from {name}. Ask your GM to share it, or import your copy.
        </p>
      ))}
    </div>
  );
}
