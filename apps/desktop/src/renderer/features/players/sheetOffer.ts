import type {
  SheetOffer,
  TablePictureEvent,
  TableSheetEvent,
  TableSheetShareEvent,
} from '@trifold/api';
import { ulid } from 'ulid';
import {
  autoApprove,
  characterContentOf,
  checkSheet,
  combatantFor,
  hpUnderMax,
  sheetChangesOnto,
  type Finding,
  type SheetOfferStatus,
} from '@trifold/rules';
import type { Character, Combatant, ConditionInstance, PCCard } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { blankPc } from '../campaign/CharacterEditors';
import { bringBack } from '../campaign/pcLeaving';
import { classDefinitions } from '../character/classDefinitions';
import { pcSyncValues } from './snapshot';

/**
 * A player's changes on the GM's side (docs/PLAYER-MODE.md, Sheet updates; ADR 0071, ADR 0093):
 * writing to a PC card the values main took from its player's sheet, and making the card for a
 * new PC the GM added. The console is the only writer of PC files; main hands it them as events.
 */

/**
 * The PC card with an offer's numbers in it. Play state (HP, conditions) is left alone, unless the
 * offer carries a status changed away from the table (ADR 0090): then current HP (held under the
 * new max), temporary HP and conditions are the offer's.
 */
export function withSheetOffer(pc: PCCard, offer: SheetOffer): PCCard {
  const n = offer.numbers;
  const { spellSaveDc: _dc, sheetUrl: _url, ...rest } = pc;
  const card = offer.status ? withStatus(rest, offer.status, n.maxHp) : rest;
  return {
    ...card,
    name: offer.name,
    classText: n.classText,
    level: n.level,
    maxHp: n.maxHp,
    // A lower maximum takes current HP down with it; a higher one leaves the wound as it is.
    ...(card.currentHp !== undefined ? { currentHp: hpUnderMax(card.currentHp, n.maxHp) } : {}),
    ac: n.ac,
    initiativeBonus: n.initiativeBonus,
    speed: n.speed,
    passives: { ...n.passives },
    saves: { ...n.saves },
    ...(n.spellSaveDc !== undefined ? { spellSaveDc: n.spellSaveDc } : {}),
    ...(offer.sheetUrl
      ? { sheetUrl: offer.sheetUrl }
      : pc.sheetUrl
        ? { sheetUrl: pc.sheetUrl }
        : {}),
  };
}

/** A card's HP and conditions from a status offered (ADR 0090); full HP keeps none. */
function withStatus<T extends Omit<PCCard, 'spellSaveDc' | 'sheetUrl'>>(
  pc: T,
  status: SheetOfferStatus,
  maxHp: number,
): T {
  const { currentHp: _hp, tempHp: _temp, conditions: _held, ...rest } = pc;
  const current = hpUnderMax(status.currentHp, maxHp);
  const kept = new Map((pc.conditions ?? []).map((c) => [conditionText(c), c]));
  const conditions: ConditionInstance[] = status.conditions.map(
    (c) =>
      // A condition the card already has keeps its own id and what it says of it.
      kept.get(conditionText(c)) ?? {
        id: ulid(),
        name: c.name,
        ...(c.level ? { level: c.level } : {}),
        appliedRound: 0,
      },
  );
  return {
    ...rest,
    ...(current < maxHp ? { currentHp: current } : {}),
    ...(status.tempHp > 0 ? { tempHp: status.tempHp } : {}),
    ...(conditions.length ? { conditions } : {}),
  } as T;
}

/** "Poisoned", "Exhaustion 2". */
const conditionText = (c: { name: string; level?: number | undefined }) =>
  c.level ? `${c.name} ${c.level}` : c.name;

/**
 * A player's sheet values main took (ADR 0093): written to the PC card, and to its combatant
 * when it is in a fight. With no PC, a character a player brought: the card the campaign has for
 * it goes back to them, or a new one is made from the offer (ADR 0072), and main hands it over.
 */
export async function applyTableSheet(event: TableSheetEvent): Promise<void> {
  const campaign = useCampaignStore.getState();
  if (event.pcId === null) {
    // A character brought again gets back the card it had (ADR 0093), even one not offered.
    const had = event.character
      ? campaign.current?.pcs.find((p) => p.character === event.character)
      : undefined;
    if (had) {
      // One that left the campaign comes back to the party, and the GM is told (ADR 0093).
      const back = !!had.left;
      if (back) await bringBack(had);
      if (event.requestId) await window.trifold.table.grantNewPc(event.requestId, had.id, back);
      return;
    }
    const made = await campaign.savePc({
      ...withSheetOffer({ ...blankPc(), maxHp: 10, ac: 10 }, event.offer),
      ...(event.character ? { character: event.character } : {}),
    });
    if (made && event.requestId) {
      await window.trifold.table.grantNewPc(event.requestId, made.id, true);
    }
    return;
  }
  const pc = campaign.current?.pcs.find((p) => p.id === event.pcId);
  if (!pc) return;
  const combat = useCombatStore.getState();
  const fighter = combatantFor(combat.state?.combatants ?? [], 'pc', event.pcId);
  const offer = onTheCardNow(pc, fighter, event);
  const next = {
    ...withSheetOffer(pc, offer),
    // The card learns which character it is for (ADR 0093).
    ...(event.character ? { character: event.character } : {}),
  };
  void campaign.savePc(next);
  if (!fighter) return;
  const status = offer.status;
  combat.fromDevice(event.deviceLabel, () => {
    if (fighter.hp.max !== next.maxHp) combat.setMaxHp(fighter.id, next.maxHp);
    if (fighter.ac !== next.ac) combat.setAc(fighter.id, next.ac);
    if (!status) return;
    // HP played away from the table (ADR 0090): temporary HP out of the way, then the
    // difference as healing or damage, then the temporary HP offered.
    const current = hpUnderMax(status.currentHp, next.maxHp);
    const now = hpUnderMax(fighter.hp.current, next.maxHp);
    if (current !== now) {
      if (fighter.hp.temp) combat.setTempHp(fighter.id, 0);
      if (current > now) combat.heal(fighter.id, current - now);
      else combat.damage(fighter.id, now - current);
    }
    if (status.tempHp !== (current !== now ? 0 : fighter.hp.temp))
      combat.setTempHp(fighter.id, status.tempHp);
    const wanted = new Set(status.conditions.map(conditionText));
    const have = new Set(fighter.conditions.map(conditionText));
    for (const c of fighter.conditions)
      if (!wanted.has(conditionText(c))) combat.removeCondition(fighter.id, c.id);
    for (const c of status.conditions)
      if (!have.has(conditionText(c))) combat.addCondition(fighter.id, c.name, undefined, c.level);
  });
}

/**
 * The offer to write over the card as it is now: with the fields main planned and the card it
 * planned them from, only those changes, so whatever the GM changed since stands
 * (`sheetChangesOnto`). In a fight the card's play state is its combatant's.
 */
function onTheCardNow(
  pc: PCCard,
  fighter: Combatant | undefined,
  event: TableSheetEvent,
): SheetOffer {
  const { offer, fields, seen } = event;
  if (!fields || !seen) return offer;
  const sheet = { ...offer, status: offer.status ?? seen.status };
  const merged = sheetChangesOnto(pcSyncValues(pc, fighter), seen, sheet, fields);
  if (offer.status) return merged;
  const { status: _status, ...numbers } = merged;
  return numbers;
}

/**
 * A player's sheet shared for the PC card they hold (ADR 0078): kept on the card for the DM to
 * read, changing nothing else on it. Null takes it off, when the player unlinked it. With Approve
 * automatically on (ADR 0086), what the sheet has outside the class rules is approved as it
 * arrives, marked as approved automatically; what the GM already answered stays as they said.
 */
export async function applyTableSheetShare(event: TableSheetShareEvent): Promise<void> {
  const campaign = useCampaignStore.getState();
  const current = campaign.current;
  const pc = current?.pcs.find((p) => p.id === event.pcId);
  if (!current || !pc) return;
  const at = new Date().toISOString();
  const findings = event.character ? await toApprove(event.character, current.campaign) : null;
  // Read the card again: the check above waited on the compendium.
  const now = useCampaignStore.getState().current?.pcs.find((p) => p.id === event.pcId) ?? pc;
  const approvals = findings && autoApprove(findings, now.approvals, at);
  const { playerSheet: _old, ...rest } = now;
  await campaign.savePc(
    event.character
      ? {
          ...rest,
          ...(approvals ? { approvals } : {}),
          playerSheet: {
            character: event.character,
            from: event.deviceLabel.slice(0, 80),
            sharedAt: at,
          },
        }
      : rest,
  );
}

/**
 * A player's character picture (ADR 0101), which main has written to the campaign's `tokens/`:
 * the PC card's portrait from now on, and so its token art wherever the token has none of its
 * own. The portrait it replaces stays in the folder until it is removed as unused (ADR 0100).
 */
export async function applyTablePicture(event: TablePictureEvent): Promise<void> {
  const campaign = useCampaignStore.getState();
  const pc = campaign.current?.pcs.find((p) => p.id === event.pcId);
  if (!pc || pc.portrait === event.path) return;
  await campaign.savePc({ ...pc, portrait: event.path });
}

/** A shared sheet's rules check findings, when the campaign approves them automatically. */
async function toApprove(
  character: Omit<Character, 'notes'>,
  campaign: { id: string; settings?: Parameters<typeof characterContentOf>[0] },
): Promise<Finding[] | null> {
  if (!characterContentOf(campaign.settings).approveAutomatically) return null;
  if (character.kind !== 'trifold' || !character.sheet) return null;
  const defs = await classDefinitions(character.edition, campaign.id);
  return checkSheet(character.sheet, defs, character.edition, character.build);
}
