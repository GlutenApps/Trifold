import type { CreatureView } from '@trifold/api';

/** A creature's key on a player's page: `pc:<id>`, `npc:<id>` or `summon:<token id>`. */
export const creatureKey = (c: Pick<CreatureView, 'kind' | 'id'>) => `${c.kind}:${c.id}`;

/** The player's creatures in row order: each character, then its companions and summons. */
export function orderMine(mine: readonly CreatureView[]): CreatureView[] {
  const out: CreatureView[] = [];
  for (const pc of mine.filter((c) => !c.companionOf)) {
    out.push(pc, ...mine.filter((c) => c.companionOf === pc.id));
  }
  for (const c of mine) if (!out.includes(c)) out.push(c);
  return out;
}

/** What a creature's turn badge says, on the phone page and in the player console alike. */
export const TURN_TEXT: Record<NonNullable<CreatureView['turn']>, string> = {
  now: 'Your turn',
  next: 'You’re next',
};
