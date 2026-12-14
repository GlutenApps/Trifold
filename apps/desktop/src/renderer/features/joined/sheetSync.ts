import { useEffect, useMemo, useRef } from 'react';
import type { CreatureView, JoinedSummary, SheetOffer } from '@trifold/api';
import {
  advanceBase,
  changeLines,
  fieldLabel,
  fieldText,
  fieldValue,
  followTable,
  freshBase,
  NUMBER_FIELDS,
  offeredStatus,
  sameBase,
  sheetSyncValues,
  type SyncBase,
  syncFieldsFor,
  syncPlan,
  takeCardValues,
  withFields,
  type SyncField,
  type SyncValues,
} from '@trifold/rules';
import { errorMessage, type Character } from '@trifold/schema';
import { useAppStore } from '../../stores/appStore';
import { useCharacterStore } from '../../stores/characterStore';
import { joinedChanged, useJoinedStore } from '../../stores/joinedStore';
import type { Connection } from '../../../playerUi/connection';
import { useLibraryCharacters } from './CharacterLink';

/**
 * Each paired character kept in step with its PC card (ADR 0093), while connected and holding
 * the PC. `joined.json` keeps what the sheet and the card last showed in step; against it, a
 * value only the sheet changed is sent to the table, which writes it to the card and tells the
 * GM, and a value only the card changed is taken onto the sheet, and the player is told. A value
 * both changed differently waits for the GM's pick, and the sheet then takes what the GM picked.
 *
 * HP and conditions follow the table live, as ADR 0090 had them; the player is told of them only
 * when they changed while apart, at the first round after connecting. A table from before
 * ADR 0093 sends no card values: the sheet's numbers are offered to its GM, and HP and conditions
 * follow it, as they did before.
 */
export function useSheetSync(conn: Connection): void {
  const { characters } = useLibraryCharacters();
  const current = useJoinedStore((s) => s.current);
  const change = useCharacterStore((s) => s.change);
  const view = conn.link === 'open' ? conn.view : null;
  const pcs = useMemo(() => view?.mine.filter((c) => c.kind === 'pc') ?? [], [view?.mine]);
  const { send, sheetAnswer } = conn;
  /** What was sent for each PC on this connection, so the same is not sent twice. */
  const sent = useRef(new Map<string, string>());
  /**
   * What was taken onto each PC's sheet, so the same is not taken twice: a value the sheet holds
   * differently (current HP under the sheet's own max HP, before the card has the sheet's max)
   * would otherwise be written again at every round.
   */
  const taken = useRef(new Map<string, string>());
  /** PCs that had their first round on this connection. */
  const rounds = useRef(new Set<string>());
  const answered = useRef(sheetAnswer?.at);
  /** Where each PC was last in step by this connection's rounds, until `joined.json` has it. */
  const bases = useRef(new Map<string, KeptBase>());

  useEffect(() => {
    if (conn.link === 'open') return;
    sent.current.clear();
    taken.current.clear();
    rounds.current.clear();
    bases.current.clear();
  }, [conn.link]);

  useEffect(() => {
    if (!current) return;
    let legacyServed = false;
    for (const pc of pcs) {
      const pairing = current.sheets.find((p) => p.pcId === pc.id);
      const character = characters.find((c) => c.id === pairing?.characterId);
      // One leaving the campaign (ADR 0093) is no longer kept in step.
      if (!pairing || !character || pairing.leaving) continue;
      if (!pc.card) {
        legacyServed =
          olderTable(pc, character, sheetAnswer, answered.current, sent.current, {
            send,
            change,
          }) || legacyServed;
        continue;
      }
      const stored = pairing.synced ?? null;
      let kept = bases.current.get(pc.id);
      // Once the stored base is the newest, it is where the PC is in step again.
      if (kept && sameOrNone(stored, kept.chain[kept.chain.length - 1]!)) {
        bases.current.delete(pc.id);
        kept = undefined;
      }
      const ahead =
        !!kept && kept.character === character.id && kept.chain.some((b) => sameOrNone(stored, b));
      const next = syncRound({
        campaignId: current.campaignId,
        pc,
        card: pc.card,
        character,
        synced: ahead ? kept!.chain[kept!.chain.length - 1]! : stored,
        notices: current.notices ?? [],
        first: !rounds.current.has(pc.id),
        sent: sent.current,
        taken: taken.current,
        send,
        change,
      });
      rounds.current.add(pc.id);
      if (next) {
        bases.current.set(pc.id, {
          character: character.id,
          // From the stored base on: it stays until a save lands past it, however many rounds
          // that takes, so a round never falls back to it while newer bases are unsaved.
          chain: ahead
            ? [...kept!.chain.slice(kept!.chain.findIndex((b) => sameOrNone(stored, b))), next]
            : [stored, next],
        });
      }
    }
    if (legacyServed) answered.current = sheetAnswer?.at;
  }, [pcs, current, characters, change, send, sheetAnswer]);
}

/**
 * The bases a PC's rounds worked out on this connection, oldest first after the stored one they
 * started from. A round saves its base to `joined.json` without waiting, and the next round can
 * come before the save is back: while the stored base is still one of these, the newest is where
 * the PC is in step. Read from the stored one instead, a change the player just made to a value
 * the card had just taken would look like the card's, and the sheet would take the card's back.
 */
interface KeptBase {
  character: string;
  chain: (SyncBase | null)[];
}

function sameOrNone(a: SyncBase | null, b: SyncBase | null): boolean {
  return a === null || b === null ? a === b : sameBase(a, b);
}

/**
 * One round of keeping a PC's sheet and card in step (ADR 0093). Returns the base it saved, or
 * null when the stored one stays.
 */
export function syncRound(o: {
  campaignId: string;
  pc: CreatureView;
  card: SyncValues;
  character: Character;
  synced: JoinedSummary['sheets'][number]['synced'];
  notices: NonNullable<JoinedSummary['notices']>;
  first: boolean;
  sent: Map<string, string>;
  taken?: Map<string, string>;
  send: Connection['send'];
  change(id: string, patch: Partial<Character>): void;
}): SyncBase | null {
  const { campaignId, pc, card, character } = o;
  const fields = syncFieldsFor(character);
  const sheet = sheetSyncValues(character);
  const fresh = !o.synced;
  const base = o.synced ?? freshBase(sheet, card, !!character.sheet?.status?.changedAway);
  const pending = new Set(pc.pending ?? []);
  const plan = syncPlan(base, sheet, card, fields);

  // Values the player was told the GM is choosing between, by notice.
  const told = new Set<string>();
  const settled: SyncField[] = [];
  for (const n of o.notices) {
    if (n.pcId !== pc.id) continue;
    const picks = n.conflicts.map((c) => {
      if (c.picked) return c;
      const field = c.field as SyncField;
      if (pending.has(field)) {
        told.add(field);
        return c;
      }
      // The GM picked: the card shows the value picked.
      settled.push(field);
      const pick: 'sheet' | 'card' =
        fieldValue(card, field) === fieldValue(sheet, field) ? 'sheet' : 'card';
      return { ...c, picked: pick };
    });
    if (picks.some((c, i) => c !== n.conflicts[i])) {
      void savedJoined(
        window.trifold.joined.setNotice(campaignId, n.id, { ...n, conflicts: picks }),
      );
    }
  }

  // The card's values onto the sheet: what only the card changed, and what the GM picked.
  const picked = settled.filter((f) => fieldValue(card, f) !== fieldValue(sheet, f));
  const toSheet = [...plan.toSheet, ...picked];
  let after: Character = character;
  let untaken: SyncField[] = [];
  // What this round took or sent: the other way's last key no longer stands for where both are.
  let took = false;
  let sentNow = false;
  if (toSheet.length) {
    const taken = takeCardValues(character, card, toSheet);
    untaken = taken.untaken;
    const key = JSON.stringify({ toSheet, card: withFields(sheet, card, toSheet) });
    if (Object.keys(taken.patch).length && o.taken?.get(pc.id) !== key) {
      o.taken?.set(pc.id, key);
      o.sent.delete(pc.id);
      took = true;
      o.change(character.id, taken.patch);
      after = { ...character, ...taken.patch };
    }
  }

  // The player is told what the GM changed: numbers always, HP and conditions when they changed
  // while apart. A new pairing has nothing to tell.
  const shown = fresh ? [] : plan.toSheet.filter((f) => o.first || NUMBER_FIELDS.includes(f));
  const choosing = [...pending].filter((f) => !told.has(f));
  if (shown.length || choosing.length) {
    void savedJoined(
      window.trifold.joined.addNotice(campaignId, {
        pcId: pc.id,
        name: card.name,
        from: '',
        changes: changeLines(sheet, card, shown),
        conflicts: choosing.map((field) => ({
          field,
          label: fieldLabel(field),
          sheet: fieldText(sheet, field),
          card: fieldText(card, field),
        })),
      }),
    );
  }

  // The sheet's changes to the table: what only it changed, and what both changed for the GM.
  const unsent = plan.conflicts.filter((f) => !pending.has(f) && !settled.includes(f));
  if (plan.toCard.length || unsent.length) {
    const offer: SheetOffer = fields.length === NUMBER_FIELDS.length ? withoutStatus(sheet) : sheet;
    const key = JSON.stringify({ offer, base });
    if (o.sent.get(pc.id) !== key) {
      o.sent.set(pc.id, key);
      // A take earlier in this round keeps its key: the sheet may hold that value differently,
      // and taking it again every round would never end.
      if (!took) o.taken?.delete(pc.id);
      sentNow = true;
      // The character goes with it, so the card learns which one it is for.
      o.send({ type: 'sheetOffer', creatureId: pc.id, offer, base, character: character.id });
    }
  }

  // What is in step now. A value the sheet could not take is noted as seen on both sides when the
  // GM picked it, so the sheet's own is not sent back over the pick.
  const sheetAfter = sheetSyncValues(after);
  let next = advanceBase(base, sheetAfter, card, untaken, fields);
  const overruled = untaken.filter((f) => settled.includes(f));
  if (overruled.length) next = { ...next, sheet: withFields(next.sheet, sheetAfter, overruled) };
  if (sameBase(o.synced, next)) return null;
  // In step somewhere new: a value that comes back later is news, so what was taken or sent
  // before this round is forgotten. This round's own stays, so it is not written again while
  // the sheet holds it differently.
  if (!took) o.taken?.delete(pc.id);
  if (!sentNow) o.sent.delete(pc.id);
  void savedJoined(window.trifold.joined.keepSynced(campaignId, pc.id, character.id, next));
  return next;
}

/**
 * A write to joined.json for the sync: the summary it leaves, or the failure in the console's
 * banner (a full disk, a held file, a newer joined.json), never an unhandled rejection.
 */
export function savedJoined(write: Promise<JoinedSummary | null>): Promise<void> {
  return write.then(
    (s) => {
      if (s) joinedChanged(s);
    },
    (err: unknown) => {
      useAppStore.setState({
        error: `Your character’s link to the table was not saved: ${errorMessage(err)}`,
      });
    },
  );
}

const withoutStatus = ({ status: _status, ...rest }: SyncValues): SheetOffer => rest;

/**
 * A table from before ADR 0093 (ADR 0071, ADR 0090): the sheet's numbers, with HP and conditions
 * changed away, are offered once per connection for its GM to accept; HP and conditions follow
 * the table, except while a change made away waits for the GM's answer. Says whether it served
 * the PC, so the answer is taken up once.
 */
function olderTable(
  pc: CreatureView,
  character: Character,
  answer: Connection['sheetAnswer'],
  answeredAt: number | undefined,
  sent: Map<string, string>,
  o: { send: Connection['send']; change(id: string, patch: Partial<Character>): void },
): boolean {
  const status = offeredStatus(character);
  const { status: _status, ...numbers } = sheetSyncValues(character);
  const offer: SheetOffer = { ...numbers, ...(status ? { status } : {}) };
  const key = JSON.stringify(offer);
  if (sent.get(pc.id) !== key) {
    sent.set(pc.id, key);
    o.send({ type: 'sheetOffer', creatureId: pc.id, offer });
  }
  if (character.kind !== 'trifold' || !character.sheet) return false;
  const fresh =
    !!answer && answer.at !== answeredAt && (!answer.creatureId || answer.creatureId === pc.id);
  if (character.sheet.status?.changedAway && !fresh) return true;
  const next = followTable(character.sheet, { hp: pc.hp, conditions: pc.conditions });
  if (next) o.change(character.id, { sheet: next });
  return true;
}
