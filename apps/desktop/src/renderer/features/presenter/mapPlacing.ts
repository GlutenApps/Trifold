import type { CompendiumRow } from '@trifold/api';
import {
  creatureTypeText,
  footprintForSize,
  nextNumberedName,
  partyFormation,
  type Point,
} from '@trifold/rules';
import type { NPC, PCCard, Token } from '@trifold/schema';
import { maskedLabelFor, newToken } from './tokenBuild';

/**
 * Placing tokens on the console map (DESIGN.md §6.5): what is waiting to be placed, and the
 * tokens a click makes of it. Plain functions; MapEditor keeps the mode and the click.
 */

/** What the next click on the map places. */
export type Pending =
  | { kind: 'creature'; row: CompendiumRow }
  | { kind: 'marker' }
  | { kind: 'pc'; pc: PCCard }
  /** A campaign NPC, with the size, type and type tag of its stat block when it has one. */
  | { kind: 'npc'; npc: NPC; size?: string; type?: string; subtype?: string };

/** The icon store's glyph lookup. */
export type GlyphFor = (
  creature: { name: string; type?: string | null },
  kind: 'creature' | 'marker',
) => string | null;

export const pcToken = (pc: PCCard, at: Point): Token =>
  newToken({
    kind: 'pc',
    ref: { kind: 'pc', pcId: pc.id, name: pc.name },
    label: pc.name,
    at,
    role: 'ally',
  });

/**
 * A campaign NPC's token (DESIGN.md §6.5): tied to the NPC by identity like an encounter's NPC
 * token (ADR 0012), sized and masked from its stat block, starting neutral.
 */
export const npcToken = (
  p: Extract<Pending, { kind: 'npc' }>,
  at: Point,
  glyphFor: GlyphFor,
): Token => {
  const type = creatureTypeText(p.type, p.subtype);
  const glyph = glyphFor({ name: p.npc.name, ...(type ? { type } : {}) }, 'creature');
  return newToken({
    kind: 'creature',
    ref: { kind: 'npc', npcId: p.npc.id, name: p.npc.name },
    label: p.npc.name,
    maskedLabel: maskedLabelFor(p.type),
    at,
    footprint: footprintForSize(p.size),
    role: 'neutral',
    nameMasked: true,
    dead: !p.npc.isAlive,
    glyph,
  });
};

/** The party around `at` (a grid cell), replacing any party tokens already on the map. */
export function withPartyPlaced(tokens: readonly Token[], pcs: readonly PCCard[], at: Point) {
  const others = tokens.filter((t) => t.kind !== 'pc');
  const spots = partyFormation(pcs.length, at);
  return [...others, ...pcs.map((pc, i) => pcToken(pc, spots[i]!))];
}

/**
 * The map's tokens once `pending` is placed on `cell`, and the token placed (to select). A PC or
 * an NPC has one token per map, so placing them again moves them.
 */
export function withPendingPlaced(
  tokens: readonly Token[],
  pending: Pending,
  cell: Point,
  glyphFor: GlyphFor,
): { tokens: Token[]; placed: Token } {
  if (pending.kind === 'pc') {
    // One token per PC: placing a PC again moves them.
    const token = pcToken(pending.pc, cell);
    const others = tokens.filter(
      (t) => !(t.kind === 'pc' && t.ref.kind === 'pc' && t.ref.pcId === pending.pc.id),
    );
    return { tokens: [...others, token], placed: token };
  }
  if (pending.kind === 'npc') {
    // One token per NPC on a map, like a PC: placing them again moves them.
    const was = tokens.find((t) => t.ref.kind === 'npc' && t.ref.npcId === pending.npc.id);
    const token = was ? { ...was, x: cell.x, y: cell.y } : npcToken(pending, cell, glyphFor);
    return { tokens: [...tokens.filter((t) => t.id !== was?.id), token], placed: token };
  }
  const markerGlyph = glyphFor({ name: 'marker' }, 'marker');
  const creatureGlyph =
    pending.kind === 'creature'
      ? glyphFor(
          {
            name: pending.row.displayName,
            type: creatureTypeText(pending.row.type, pending.row.subtype),
          },
          'creature',
        )
      : null;
  const token: Token =
    pending.kind === 'marker'
      ? newToken({
          kind: 'marker',
          ref: { kind: 'custom', name: 'Marker' },
          label: 'Marker',
          at: cell,
          role: 'neutral',
          glyph: markerGlyph,
        })
      : newToken({
          kind: 'creature',
          ref: {
            kind: 'record',
            ref: {
              recordId: pending.row.id,
              sourceId: pending.row.sourceId,
              key: pending.row.key,
              edition: pending.row.edition as 'unknown',
            },
            name: pending.row.displayName,
          },
          // A second goblin on the map is Goblin 2, so its token and chip can be told apart.
          label: nextNumberedName(
            pending.row.displayName,
            tokens.map((t) => t.label),
          ),
          maskedLabel: maskedLabelFor(pending.row.type),
          at: cell,
          footprint: footprintForSize(pending.row.size),
          role: 'enemy',
          nameMasked: true,
          glyph: creatureGlyph,
        });
  return { tokens: [...tokens, token], placed: token };
}
