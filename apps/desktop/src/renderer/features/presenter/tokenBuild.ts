import type { Token } from '@trifold/schema';
import { ulid } from 'ulid';
import { capitalize } from '../compendium/formatting';

/** What players read for a masked token that has no mask of its own. */
export const DEFAULT_MASK = 'Creature';

/** A creature token's mask: its type with a capital ("Beast"), or "Creature" without one. */
export const maskedLabelFor = (type: string | null | undefined): string =>
  type ? capitalize(type) : DEFAULT_MASK;

/** What a new token is made from; anything left out takes the value a plain token has. */
export interface NewToken {
  kind: Token['kind'];
  ref: Token['ref'];
  label: string;
  /** Set (even to undefined) only for tokens that carry a mask. */
  maskedLabel?: string | undefined;
  at: { x: number; y: number };
  /** One square unless given. */
  footprint?: Token['footprint'];
  role: Token['role'];
  /** Shown to players unless true. */
  hidden?: boolean;
  /** Named to players unless true. */
  nameMasked?: boolean;
  dead?: boolean;
  /** A game-icons glyph, when one matched. */
  glyph?: string | null | undefined;
}

/**
 * A new token with a fresh id, its fields in the order every token is written in. Each caller
 * keeps its own label, role and mask rules; this only fills in the plain values.
 */
export function newToken(t: NewToken): Token {
  return {
    id: ulid(),
    kind: t.kind,
    ref: t.ref,
    label: t.label,
    ...('maskedLabel' in t ? { maskedLabel: t.maskedLabel } : {}),
    x: t.at.x,
    y: t.at.y,
    footprint: t.footprint ?? 1,
    role: t.role,
    hidden: t.hidden ?? false,
    nameMasked: t.nameMasked ?? false,
    dead: t.dead ?? false,
    ...(t.glyph ? { glyph: t.glyph } : {}),
  };
}
