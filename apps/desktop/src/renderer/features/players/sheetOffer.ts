import type { SheetOffer, TableSheetEvent, TableSheetShareEvent } from '@trifold/api';
import { ulid } from 'ulid';
import {
  autoApprove,
  characterContentOf,
  checkSheet,
  combatantFor,
  hpUnderMax,
  signed,
  type Finding,
  type SheetOfferStatus,
} from '@trifold/rules';
import { ABILITIES } from '@trifold/schema';
import type { Character, ConditionInstance, PCCard } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { blankPc } from '../campaign/CharacterEditors';
import { classDefinitions } from '../character/classDefinitions';

/**
 * Sheet updates on the GM's side (docs/PLAYER-MODE.md, Sheet updates; ADR 0071): what an offer
 * would change on a PC card, for the Player devices pop-up, and writing one the DM accepted.
 * The console is the only writer of PC files; main hands it accepted offers as events.
 */

/** A bonus as the diff shows it: signed, or a dash when the card has none. */
const bonus = (n: number | undefined) => (n === undefined ? '—' : signed(n));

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

/** "Level 4 → 5", "Max HP 31 → 38": what accepting the offer would change on the card. */
export function sheetChanges(pc: PCCard, offer: SheetOffer): string[] {
  const n = offer.numbers;
  const out: string[] = [];
  const diff = (label: string, from: string | number, to: string | number) => {
    if (String(from) !== String(to)) out.push(`${label} ${from || '—'} → ${to || '—'}`);
  };
  diff('Name', pc.name, offer.name);
  diff('Class', pc.classText, n.classText);
  diff('Level', pc.level, n.level);
  diff('Max HP', pc.maxHp, n.maxHp);
  diff('AC', pc.ac, n.ac);
  diff('Initiative', bonus(pc.initiativeBonus), bonus(n.initiativeBonus));
  diff('Speed', pc.speed, n.speed);
  diff('Passive Perception', pc.passives.perception, n.passives.perception);
  diff('Passive Insight', pc.passives.insight, n.passives.insight);
  diff('Passive Investigation', pc.passives.investigation, n.passives.investigation);
  for (const a of ABILITIES) diff(`${a.toUpperCase()} save`, bonus(pc.saves[a]), bonus(n.saves[a]));
  diff('Spell save DC', pc.spellSaveDc ?? '—', n.spellSaveDc ?? '—');
  if (offer.sheetUrl && offer.sheetUrl !== pc.sheetUrl) out.push('A new character sheet link');
  // Played away from the table (ADR 0090): HP and conditions as the player's sheet has them.
  const st = offer.status;
  if (st) {
    const hpOf = (current: number, temp: number) =>
      `${current}/${n.maxHp}${temp ? ` +${temp}` : ''}`;
    diff(
      'HP',
      hpOf(hpUnderMax(pc.currentHp ?? pc.maxHp, n.maxHp), pc.tempHp ?? 0),
      hpOf(hpUnderMax(st.currentHp, n.maxHp), st.tempHp),
    );
    const had = (pc.conditions ?? []).map(conditionText).sort().join(', ');
    const has = st.conditions.map(conditionText).sort().join(', ');
    if (had !== has) out.push(`Conditions ${had || 'none'} → ${has || 'none'}`);
  }
  return out;
}

/**
 * An accepted offer: written to the PC card, and to its combatant when it is in a fight. With no
 * PC, a new card is made from the offer and handed to the player who asked (ADR 0072).
 */
export async function applyTableSheet(event: TableSheetEvent): Promise<void> {
  const campaign = useCampaignStore.getState();
  if (event.pcId === null) {
    const made = await campaign.savePc(
      withSheetOffer({ ...blankPc(), maxHp: 10, ac: 10 }, event.offer),
    );
    if (made && event.requestId) await window.trifold.table.grantNewPc(event.requestId, made.id);
    return;
  }
  const pc = campaign.current?.pcs.find((p) => p.id === event.pcId);
  if (!pc) return;
  const next = withSheetOffer(pc, event.offer);
  void campaign.savePc(next);
  const combat = useCombatStore.getState();
  const fighter = combatantFor(combat.state?.combatants ?? [], 'pc', event.pcId);
  if (!fighter) return;
  const status = event.offer.status;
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

/** A shared sheet's rules check findings, when the campaign approves them automatically. */
async function toApprove(
  character: Omit<Character, 'notes'>,
  campaign: { id: string; settings?: Parameters<typeof characterContentOf>[0] },
): Promise<Finding[] | null> {
  if (!characterContentOf(campaign.settings).approveAutomatically) return null;
  if (character.kind !== 'trifold' || !character.sheet) return null;
  const defs = await classDefinitions(character.edition, campaign.id);
  return checkSheet(character.sheet, defs, character.edition);
}
