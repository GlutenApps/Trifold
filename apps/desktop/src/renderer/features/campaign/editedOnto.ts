/**
 * What a form saves when the card may have changed while it was open: the card as it is now,
 * with only the fields the form changed. A fight ending or a player's phone writes HP,
 * conditions and approvals to a PC or NPC card; a form that saved the whole card it opened
 * with took those back.
 *
 * `opened` is the card the form started from, `edited` what it hands back, `latest` the card
 * as the store holds it now. With no `latest` (a new card, or one deleted meanwhile) the form's
 * card is saved as it is.
 */
export function editedOnto<T extends object>(opened: T, edited: T, latest: T | undefined): T {
  if (!latest) return edited;
  const out = { ...latest } as Record<string, unknown>;
  const was = opened as Record<string, unknown>;
  const now = edited as Record<string, unknown>;
  for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
    if (same(was[key], now[key])) continue;
    if (key in now && now[key] !== undefined) out[key] = now[key];
    else delete out[key];
  }
  return out as T;
}

/** Cards are plain data, so two values are the same when they write the same JSON. */
function same(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}
