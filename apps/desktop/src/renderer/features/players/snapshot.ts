import {
  iconUrl,
  type PresenterState,
  type TableOverlays,
  type TableSnapshot,
  type TableToken,
  type TokenStyle,
} from '@trifold/api';
import {
  combatantFor,
  isClaimable,
  mapImageKey,
  upNextIndex,
  type Role,
  type SyncValues,
} from '@trifold/rules';
import type {
  CampaignSettings,
  CombatState,
  Combatant,
  NPC,
  PCCard,
  Scene,
  Token,
} from '@trifold/schema';
import { mapSceneBase, shownOverlays } from '../presenter/liveView';
import { npcOffered, pcOffered } from './claimFlag';

/**
 * What the table may see, built from the console's stores and pushed to main (ADR 0043). Main
 * filters it per device with `viewFor`; nothing here is sent to a browser as is.
 *
 * - The scene is the map live on the TV (phones follow the TV), or none while the TV shows a
 *   title or image scene, nothing, or a blackout.
 * - Creatures are every PC card the DM has not unticked and the NPCs the DM has ticked. Their numbers come from
 *   their combatant in the loaded fight, else from the PC card or the NPC's carried HP.
 * - Whether a creature is offered (PLAYER-CONNECTOR.md, "What can be claimed") is decided here,
 * where the live scene's roles
 *   and the fight are known.
 */
export interface SnapshotInput {
  campaign: {
    id: string;
    name: string;
    tokenStyle: TokenStyle;
    /** The DM's summon list. */
    summonable?: CampaignSettings['summonable'];
    /** What the DM shares with players (ADR 0060). */
    shared?: CampaignSettings['shared'];
    /** The campaign's rules and Player Character Content (ADR 0086). */
    rules?: TableSnapshot['rules'];
  };
  pcs: readonly PCCard[];
  npcs: readonly NPC[];
  presenter: Pick<PresenterState, 'blackout' | 'scene'> &
    Partial<
      Pick<
        PresenterState,
        | 'breakScreen'
        | 'live'
        | 'overlays'
        | 'showSceneTitle'
        | 'combat'
        | 'counters'
        | 'timer'
        | 'area'
      >
    >;
  liveScene: Scene | null;
  combat: CombatState | null;
  /** A token's picture (ADR 0033), as a `trifold-media://` URL. */
  artFor(token: Token): string | undefined;
  /** A campaign-relative portrait path as a `trifold-media://` URL. */
  portraitUrl(path: string): string;
  /** Players' drags in progress: token id → where the drag is. */
  moving?: Readonly<Record<string, { x: number; y: number }>>;
  /**
   * `kind:id` of the creatures a device holds now: on the table even when not offered, since
   * the DM's Give to… skips the offer.
   */
  held?: ReadonlySet<string>;
}

const creatureOf = (ref: Token['ref']): TableToken['creature'] =>
  ref.kind === 'pc'
    ? { kind: 'pc', id: ref.pcId }
    : ref.kind === 'npc'
      ? { kind: 'npc', id: ref.npcId }
      : undefined;

/** In a fight the combatant's conditions; outside one, those the card carries (ADR 0049). */
const conditionsOf = (
  f: Combatant | undefined,
  carried: readonly { id: string; name: string; level?: number }[] = [],
) =>
  (f ? f.conditions : carried).map((c) => ({
    id: c.id,
    name: c.name,
    ...(c.level ? { level: c.level } : {}),
  }));

/**
 * A PC card's values as its player's sheet is kept in step with them (ADR 0093): the numbers from
 * the card, HP and conditions as they are now, from its combatant while it is in the fight.
 */
export function pcSyncValues(pc: PCCard, f?: Combatant): SyncValues {
  return {
    name: pc.name,
    numbers: {
      classText: pc.classText,
      level: pc.level,
      maxHp: pc.maxHp,
      ac: pc.ac,
      initiativeBonus: pc.initiativeBonus,
      speed: pc.speed,
      passives: { ...pc.passives },
      saves: { ...pc.saves },
      ...(pc.spellSaveDc !== undefined ? { spellSaveDc: pc.spellSaveDc } : {}),
    },
    ...(pc.sheetUrl ? { sheetUrl: pc.sheetUrl } : {}),
    status: {
      currentHp: f ? f.hp.current : (pc.currentHp ?? pc.maxHp),
      tempHp: f ? f.hp.temp : (pc.tempHp ?? 0),
      conditions: conditionsOf(f, pc.conditions).map((c) => ({
        name: c.name,
        ...(c.level ? { level: c.level } : {}),
      })),
    },
  };
}

/** The live map scene the phones may follow, or null. */
export function tableScene(input: SnapshotInput): TableSnapshot['scene'] {
  const { presenter, liveScene, combat } = input;
  const live = presenter.scene;
  // Phones show only what the TV shows (ADR 0046): nothing until the DM goes live.
  if (presenter.live === false) return null;
  if (presenter.blackout || !live || !liveScene || live.id !== liveScene.id) return null;
  if (liveScene.kind !== 'map' && liveScene.kind !== 'blankGrid') return null;
  if (liveScene.kind === 'map' && !liveScene.image) return null;
  const { fog, labels, shared } = mapSceneBase(liveScene);
  const deadTokens = new Set(
    (combat?.combatants ?? []).filter((c) => c.dead && c.tokenId).map((c) => c.tokenId!),
  );
  return {
    id: liveScene.id,
    title: liveScene.title,
    ...shared,
    hasImage: !!liveScene.image,
    fog: fog ? { enabled: true, shapes: fog.shapes } : null,
    // The DM's area shape on this map (ADR 0050); phones draw it under the fog, like the TV.
    ...(presenter.area && presenter.area.sceneId === liveScene.id
      ? {
          area: {
            label: presenter.area.label,
            outline: presenter.area.outline,
            squares: presenter.area.squares,
          },
        }
      : {}),
    imageKey: mapImageKey(fog, liveScene.image?.displayPath),
    tokenStyle: input.campaign.tokenStyle,
    tokens: liveScene.tokens.map((t) => {
      const art = input.artFor(t);
      const label = labels.get(t.id) ?? t.label;
      // A summon's token stands for the summon itself, whose id is the token's.
      const creature: TableToken['creature'] = t.summon
        ? { kind: 'summon', id: t.id }
        : creatureOf(t.ref);
      const drag = input.moving?.[t.id];
      return {
        id: t.id,
        kind: t.kind,
        x: drag?.x ?? t.x,
        y: drag?.y ?? t.y,
        ...(drag ? { restsAt: { x: t.x, y: t.y } } : {}),
        footprint: t.footprint,
        label,
        role: t.role,
        hidden: t.hidden,
        dead: t.dead || deadTokens.has(t.id),
        ...(t.color ? { color: t.color } : {}),
        ...(art ? { artSrc: art } : {}),
        ...(t.glyph ? { glyphSrc: iconUrl(t.glyph) } : {}),
        ...(creature ? { creature } : {}),
      };
    }),
  };
}

export function tableSnapshotFrom(input: SnapshotInput): TableSnapshot {
  const scene = tableScene(input);
  const combatants = input.combat?.combatants ?? [];
  const fighterFor = (kind: 'pc' | 'npc', id: string) => combatantFor(combatants, kind, id);
  const rolesFor = (id: string): Role[] => [
    ...(input.liveScene?.tokens ?? [])
      .filter((t) => t.ref.kind === 'npc' && t.ref.npcId === id)
      .map((t) => t.role),
    ...combatants.filter((c) => c.ref.kind === 'npc' && c.ref.npcId === id).map((c) => c.role),
  ];
  // Whose turn it is and who Next turn would move to, by the tracker's own rule (dead and held
  // combatants are skipped). Main sends it only to the device holding that creature.
  const acting = input.combat ? input.combat.combatants[input.combat.turnIndex] : undefined;
  const upNext = input.combat ? input.combat.combatants[upNextIndex(input.combat)] : undefined;
  const turnOf = (f: Combatant | undefined): { turn?: 'now' | 'next' } =>
    !f ? {} : f === acting ? { turn: 'now' } : f === upNext ? { turn: 'next' } : {};
  const creatures: TableSnapshot['creatures'] = [];
  const held = input.held ?? new Set<string>();
  for (const pc of input.pcs) {
    // A card that left the campaign (ADR 0093) is off the table; main lets its device go.
    if (pc.left) continue;
    if (!pcOffered(pc) && !held.has(`pc:${pc.id}`)) continue;
    const f = fighterFor('pc', pc.id);
    creatures.push({
      kind: 'pc',
      id: pc.id,
      name: pc.name,
      ...(pc.portrait ? { portraitSrc: input.portraitUrl(pc.portrait) } : {}),
      claimable: isClaimable('pc', pcOffered(pc), []),
      hp: f
        ? { current: f.hp.current, max: f.hp.max, temp: f.hp.temp }
        : { current: pc.currentHp ?? pc.maxHp, max: pc.maxHp, temp: pc.tempHp ?? 0 },
      ac: f?.ac ?? pc.ac,
      conditions: conditionsOf(f, pc.conditions),
      inFight: !!f,
      needsInitiative: !!f && f.initiative === null,
      ...turnOf(f),
      // The tracker's death saves at 0 HP, for the turn bar of the sheet that holds it.
      ...(f?.deathSaves
        ? { deathSaves: { successes: f.deathSaves.successes, failures: f.deathSaves.failures } }
        : {}),
      ...(f?.dead ? { dead: true as const } : {}),
      editable: { hp: true, maxHp: true, ac: true, conditions: true },
      card: pcSyncValues(pc, f),
      // The player's character the card is for (ADR 0093): main sends it to its device only.
      ...(pc.character ? { character: pc.character } : {}),
      // The GM's answers to its sheet's rules check (ADR 0086): main sends them to its device only.
      ...(pc.approvals?.length
        ? {
            approvals: pc.approvals.map((a) => ({
              id: a.id,
              answer: a.answer,
              ...(a.auto ? { auto: true } : {}),
            })),
          }
        : {}),
    });
  }
  for (const npc of input.npcs) {
    // A PC's companion is on the table with its PC, offered in the picker or not.
    if (!npcOffered(npc) && !npc.companionOf && !held.has(`npc:${npc.id}`)) continue;
    const f = fighterFor('npc', npc.id);
    creatures.push({
      kind: 'npc',
      id: npc.id,
      name: npc.name,
      ...(npc.portrait ? { portraitSrc: input.portraitUrl(npc.portrait) } : {}),
      claimable: isClaimable('npc', npcOffered(npc), rolesFor(npc.id)),
      ...(npc.companionOf ? { companionOf: npc.companionOf } : {}),
      // Its stat block goes to the player who holds it as shared content (ADR 0060).
      ...(npc.recordRef
        ? { statBlock: { recordId: npc.recordRef.recordId, key: npc.recordRef.key } }
        : {}),
      hp: f
        ? { current: f.hp.current, max: f.hp.max, temp: f.hp.temp }
        : npc.hp
          ? { current: npc.hp.current, max: npc.hp.max, temp: npc.hp.temp }
          : null,
      ac: f?.ac ?? null,
      conditions: conditionsOf(f, npc.conditions),
      inFight: !!f,
      needsInitiative: !!f && f.initiative === null,
      ...turnOf(f),
      // Outside a fight an NPC's max HP and AC come from its stat block.
      editable: { hp: !!f || !!npc.hp, maxHp: !!f, ac: !!f, conditions: true },
    });
  }
  // Summons on the live map, there whether or not the TV is blacked out.
  for (const t of input.liveScene?.tokens ?? []) {
    const s = t.summon;
    if (!s) continue;
    const f = combatants.find((c) => c.tokenId === t.id);
    const art = input.artFor(t);
    creatures.push({
      kind: 'summon',
      id: t.id,
      name: t.label,
      ...(art ? { portraitSrc: art } : {}),
      claimable: false,
      hp: f ? { current: f.hp.current, max: f.hp.max, temp: f.hp.temp } : s.hp,
      ac: f?.ac ?? s.ac,
      conditions: conditionsOf(f, s.conditions),
      inFight: !!f,
      needsInitiative: !!f && f.initiative === null,
      ...turnOf(f),
      editable: { hp: true, maxHp: true, ac: true, conditions: true },
      companionOf: s.ownerId,
      ...(t.ref.kind === 'record'
        ? { statBlock: { recordId: t.ref.ref.recordId, key: t.ref.ref.key } }
        : {}),
      summon: {
        owner: { kind: s.ownerKind, id: s.ownerId },
        type: s.type,
        persistent: s.persistent,
        concentrationLost: s.concentrationLost,
      },
    });
  }
  const overlays = tableOverlays(input.presenter);
  return {
    campaignId: input.campaign.id,
    campaignName: input.campaign.name,
    ...(input.campaign.rules ? { rules: input.campaign.rules } : {}),
    // Main reads the shared content; this only says when to look again.
    sharedKey: JSON.stringify([
      input.campaign.shared ?? null,
      input.npcs
        .filter((n) => n.recordRef)
        .map((n) => [n.id, n.companionOf ?? '', n.recordRef!.recordId]),
    ]),
    live: input.presenter.live !== false,
    scene,
    screen: tableScreen(input.presenter),
    ...(overlays ? { overlays } : {}),
    creatures,
    ...otherPcs(input.pcs, creatures),
    ...(input.pcs.some((pc) => pc.left)
      ? {
          left: input.pcs.flatMap((pc) =>
            pc.left
              ? [{ id: pc.id, name: pc.name, ...(pc.character ? { character: pc.character } : {}) }]
              : [],
          ),
        }
      : {}),
    summonOptions: (input.campaign.summonable ?? []).map((e) => ({
      key: e.ref.recordId,
      name: e.name,
      type: e.type,
      ac: e.ac,
      hp: e.hp,
    })),
  };
}

/**
 * What the TV shows over the scene (ADR 0046), for phones to show the same: each part only while
 * its overlay switch is on, and nothing when not live or blacked out. The combat summary is the
 * TV's own, so names are already masked and hidden creatures left out.
 */
export function tableOverlays(presenter: SnapshotInput['presenter']): TableOverlays | undefined {
  if (presenter.live === false || presenter.blackout || !presenter.overlays) return undefined;
  const { sceneTitle, strip, healthBars, round, timer, counters } = shownOverlays({
    ...presenter,
    overlays: presenter.overlays,
  });
  return {
    ...(sceneTitle ? { sceneTitle } : {}),
    ...(strip
      ? {
          initiative: {
            round: strip.round,
            activeId: strip.activeId,
            entries: strip.entries.map(({ tokenId: _tokenId, ...entry }) => entry),
          },
        }
      : {}),
    healthBars,
    ...(round !== undefined ? { round } : {}),
    timer,
    counters: [...counters],
  };
}

/**
 * What the TV shows when it is not a map (all screen types on phones): the break screen over
 * everything, else a title card or an image scene; nothing behind a blackout.
 */
export function tableScreen(presenter: SnapshotInput['presenter']): TableSnapshot['screen'] {
  if (presenter.live === false || presenter.blackout) return null;
  const brk = presenter.breakScreen;
  if (brk) {
    return {
      kind: 'break',
      title: brk.title,
      ...(brk.subtitle ? { subtitle: brk.subtitle } : {}),
      ...(brk.endsAt !== undefined ? { endsAt: brk.endsAt } : {}),
    };
  }
  const live = presenter.scene;
  if (live?.kind === 'title') {
    return {
      kind: 'title',
      id: live.id,
      title: live.title,
      ...(live.subtitle ? { subtitle: live.subtitle } : {}),
      backdrop: live.backdrop ?? 'dark',
    };
  }
  if (live?.kind === 'image') {
    return {
      kind: 'image',
      id: live.id,
      title: live.title,
      src: live.imageUrl,
      width: live.width,
      height: live.height,
    };
  }
  return null;
}

/** The PC cards not among the table's creatures, by name, for old conversations to name. */
function otherPcs(
  pcs: readonly PCCard[],
  creatures: TableSnapshot['creatures'],
): { otherPcs?: { id: string; name: string }[] } {
  const on = new Set(creatures.filter((c) => c.kind === 'pc').map((c) => c.id));
  const others = pcs.filter((pc) => !on.has(pc.id)).map((pc) => ({ id: pc.id, name: pc.name }));
  return others.length ? { otherPcs: others } : {};
}
