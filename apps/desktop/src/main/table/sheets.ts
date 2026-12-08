import { ulid } from 'ulid';
import type {
  CreatureKind,
  ServerMessage,
  SheetOffer,
  TableSheetEvent,
  TableSheetShareEvent,
  TableSnapshot,
  TableStatus,
} from '@trifold/api';
import {
  changeLines,
  fieldLabel,
  fieldText,
  fieldValue,
  NUMBER_FIELDS,
  SYNC_FIELDS,
  syncPlan,
  withFields,
  type SyncBase,
  type SyncField,
  type SyncValues,
} from '@trifold/rules';
import {
  migrate,
  NewerFileError,
  PlayerSheet,
  type CompendiumRecord,
  type SyncNotice,
} from '@trifold/schema';
import type { Logger } from '../log';
import { DEVICE_LABEL_FALLBACK, isOpen, type Client } from './client';
import type { PlayersStore } from './players';
import type { SheetNoticesStore } from './sheetNotices';

/**
 * What players send the DM from their own Trifold, held in memory until the DM answers: sheet
 * updates for a PC card (ADR 0071), a new PC from a sheet (ADR 0072), a sheet to read on the
 * card (ADR 0078) and homebrew (ADR 0086). The hub checks each message's shape and hands it
 * here; nothing is written to the campaign except through the console.
 */

/** The most homebrew offers held for the DM at once; the oldest go first. */
const HOMEBREW_OFFERS_MAX = 20;
/** A device sends homebrew at most this often; one sent sooner is dropped. */
const HOMEBREW_OFFER_MS = 1000;
/** A device shares its sheet at most this often; one sent sooner is dropped. */
const SHEET_SHARE_MS = 1000;

/** What a player is told when their GM's Trifold is too old to read the sheet they share. */
export const SHEET_TOO_NEW =
  'Your GM’s Trifold is older than yours, so it can’t show your sheet. Ask your GM to update Trifold.';
/** What a player is told when the sheet they share can't be read at all. */
export const SHEET_UNREADABLE = 'Your GM’s Trifold couldn’t read your sheet.';

/**
 * A shared sheet as it arrived, at whatever schema version the player's Trifold writes: brought
 * forward to this app's version and checked. One from a newer Trifold is refused, never cut down
 * to the fields this one knows.
 */
export function readSharedSheet(
  raw: unknown,
): { ok: true; character: PlayerSheet } | { ok: false; message: string } {
  let current: unknown;
  try {
    current = migrate('character', raw);
  } catch (err) {
    return { ok: false, message: err instanceof NewerFileError ? SHEET_TOO_NEW : SHEET_UNREADABLE };
  }
  const parsed = PlayerSheet.safeParse(current);
  return parsed.success
    ? { ok: true, character: parsed.data }
    : { ok: false, message: SHEET_UNREADABLE };
}

/** A player's homebrew sent with Send to your GM (ADR 0086), held in memory for the DM. */
interface HomebrewOffer {
  requestId: string;
  deviceId: string;
  label: string;
  record: CompendiumRecord;
}

/** A new PC asked for from a sheet (ADR 0072), held in memory only. */
interface SheetOfferRequest {
  requestId: string;
  deviceId: string | null;
  /** Always null: a PC held takes its player's changes at once (ADR 0093). */
  pcId: null;
  offer: SheetOffer;
  /** A new PC's asker, and the name its device will carry. */
  client?: Client;
  label?: string;
}

/** What the desk needs of the hub. */
export interface SheetDeskHost {
  players(): PlayersStore | null;
  /** The campaign's notices of players' changes (ADR 0093). */
  notices(): SheetNoticesStore | null;
  /** A PC's values waiting for the GM's pick changed: send every device its view again. */
  broadcast(): void;
  snapshot(): TableSnapshot | null;
  clients(): Iterable<Client>;
  send(client: Client, msg: ServerMessage): void;
  reject(client: Client, message: string): void;
  /** The name a page's device carries; empty for none. */
  deviceLabel(client: Client): string;
  nameOf(kind: CreatureKind, id: string): string;
  /** Gives a creature to a page's device, as a claim. */
  grant(client: Client, kind: CreatureKind, id: string, label: string): Promise<void>;
  /** The status changed: tell the console. */
  emit(): void;
  onSheet?(event: TableSheetEvent): void;
  onSheetShare?(event: TableSheetShareEvent): void;
  logger: Logger;
}

export class SheetDesk {
  private sheetOffers: SheetOfferRequest[] = [];
  private homebrewOffers: HomebrewOffer[] = [];
  /** New PCs the DM accepted, waiting for the console to make their cards (ADR 0072). */
  private newPcs = new Map<string, SheetOfferRequest>();
  /** The last update per PC (ADR 0093), so the same one sent again is not taken twice. */
  private lastUpdate = new Map<string, string>();
  /** The last sheet shared per PC (ADR 0078), as text, so the same one is not sent on twice. */
  private sheetShares = new Map<string, string>();

  constructor(private readonly host: SheetDeskHost) {}

  /** The table stopped: nothing waits any more. */
  clear(): void {
    this.sheetOffers = [];
    this.homebrewOffers = [];
    this.lastUpdate.clear();
    this.sheetShares.clear();
    this.newPcs.clear();
  }

  /**
   * A page closed or cancelled: a new PC it asked for has nobody to go to now (ADR 0072). A
   * player's changes to a PC held were applied as they came (ADR 0093), so nothing else waits.
   */
  forget(client: Client): void {
    this.sheetOffers = this.sheetOffers.filter((o) => o.client !== client);
  }

  /** What waits for the DM, for the table's status. */
  status(): Pick<TableStatus, 'sheetOffers' | 'sheetNotices' | 'homebrewOffers'> {
    const players = this.host.players();
    return {
      sheetNotices: (this.host.notices()?.notices ?? []).map(({ offer: _offer, ...n }) => n),
      sheetOffers: this.sheetOffers.map((o) => ({
        requestId: o.requestId,
        label:
          o.label ||
          players?.devices.find((d) => d.deviceId === o.deviceId)?.label ||
          DEVICE_LABEL_FALLBACK,
        pcId: o.pcId,
        creatureName: o.pcId ? this.host.nameOf('pc', o.pcId) : o.offer.name,
        offer: o.offer,
      })),
      homebrewOffers: this.homebrewOffers.map((o) => ({
        requestId: o.requestId,
        label: o.label,
        record: o.record,
      })),
    };
  }

  // ---------- Send to your GM (ADR 0086) ----------

  /**
   * A player's homebrew record, for the DM to read on Shared sources and accept or decline. Only
   * from a known device, never a creature, at most once a second; sending the same record again
   * replaces the copy waiting. Nothing is written until the DM accepts it, in the console.
   */
  homebrewOffer(client: Client, record: CompendiumRecord): void {
    const { host } = this;
    if (!client.deviceId) return host.reject(client, 'Join the table to send your GM homebrew.');
    if (record.kind === 'monster' || record.sourceId !== 'homebrew') {
      return host.reject(client, 'Only homebrew records that aren’t creatures can be sent.');
    }
    const now = Date.now();
    if (now - (client.homebrewSentAt ?? 0) < HOMEBREW_OFFER_MS) return;
    client.homebrewSentAt = now;
    const deviceId = client.deviceId;
    this.homebrewOffers = [
      ...this.homebrewOffers.filter((o) => !(o.deviceId === deviceId && o.record.id === record.id)),
      {
        requestId: ulid(),
        deviceId,
        label: host.deviceLabel(client) || DEVICE_LABEL_FALLBACK,
        record,
      },
    ].slice(-HOMEBREW_OFFERS_MAX);
    host.logger.info(`table server: homebrew ${record.kind} sent to the GM`);
    host.emit();
  }

  /** The DM answered a homebrew offer; the console saved an accepted one already. */
  answerHomebrew(requestId: string, accept: boolean): void {
    const offer = this.homebrewOffers.find((o) => o.requestId === requestId);
    this.homebrewOffers = this.homebrewOffers.filter((o) => o.requestId !== requestId);
    if (offer) {
      this.host.logger.info(
        `table server: homebrew ${offer.record.kind} ${accept ? 'accepted' : 'declined'}`,
      );
    }
  }

  // ---------- a sheet to read on the card (ADR 0078) ----------

  /**
   * A player's sheet for the PC card their device holds (ADR 0078): kept on the card to read,
   * changing nothing on it, so it never waits for the DM. Only from the device holding that PC,
   * at most once a second, and only when it differs from the last one shared for that PC. A sheet
   * from an older Trifold is brought forward; one from a newer Trifold is refused.
   */
  sheetShare(client: Client, pcId: string, shared: unknown): void {
    const { host } = this;
    const players = host.players()!;
    if (!host.snapshot()?.creatures.some((c) => c.kind === 'pc' && c.id === pcId)) return;
    const held = players.claimOf('pc', pcId);
    if (!client.deviceId || !held || held.deviceId !== client.deviceId) {
      return host.reject(client, 'That character isn’t yours on this device.');
    }
    let character: PlayerSheet | null = null;
    if (shared !== null) {
      const read = readSharedSheet(shared);
      if (!read.ok) return host.reject(client, read.message);
      character = read.character;
    }
    const now = Date.now();
    if (now - client.sheetSharedAt < SHEET_SHARE_MS) return;
    client.sheetSharedAt = now;
    const key = JSON.stringify(character);
    if (this.sheetShares.get(pcId) === key) return;
    this.sheetShares.set(pcId, key);
    host.onSheetShare?.({
      deviceLabel: host.deviceLabel(client) || DEVICE_LABEL_FALLBACK,
      pcId,
      character,
    });
    host.logger.info(`table server: sheet ${character ? 'shared' : 'unshared'} for pc ${pcId}`);
  }

  // ---------- a player's changes to their PC (ADR 0093) ----------

  /**
   * A player's sheet values for the PC card their device holds (ADR 0071, ADR 0093): checked like
   * an intent (the device holds that PC; the values were checked on arrival). With `base`, what
   * the sheet and the card last showed, each value only the sheet changed is written to the card
   * at once, and each one both changed differently waits for the GM's pick; the GM is told either
   * way. Without it, from a Trifold before ADR 0093, every value that differs is the GM's to pick,
   * so nothing is written over unseen; that Trifold hears its update answered at once.
   */
  sheetOffer(client: Client, pcId: string, offer: SheetOffer, base?: SyncBase): void {
    const { host } = this;
    const players = host.players()!;
    const creature = host.snapshot()?.creatures.find((c) => c.kind === 'pc' && c.id === pcId);
    if (!creature) return host.reject(client, 'That character isn’t on the table right now.');
    const held = players.claimOf('pc', pcId);
    if (!client.deviceId || !held || held.deviceId !== client.deviceId) {
      return host.reject(client, 'That character isn’t yours on this device.');
    }
    if (!base) host.send(client, { type: 'sheetAnswer', accepted: true, creatureId: pcId });
    const card = creature.card;
    if (!card) return;
    const key = JSON.stringify({ offer, base: base ?? null });
    if (this.lastUpdate.get(pcId) === key) return;
    this.lastUpdate.set(pcId, key);
    // An offer without a status (an older Trifold's, when nothing changed away) keeps the card's.
    const sheet: SyncValues = { ...offer, status: offer.status ?? card.status };
    const fields = offer.status ? SYNC_FIELDS : NUMBER_FIELDS;
    const plan = base
      ? syncPlan(base, sheet, card, fields)
      : {
          toCard: [],
          conflicts: fields.filter((f) => fieldValue(sheet, f) !== fieldValue(card, f)),
        };
    const waiting = new Set(this.pending(pcId));
    const conflicts = plan.conflicts.filter((f) => !waiting.has(f));
    if (!plan.toCard.length && !conflicts.length) return;
    const from = host.deviceLabel(client) || DEVICE_LABEL_FALLBACK;
    if (plan.toCard.length) this.write(from, pcId, card, sheet, plan.toCard);
    this.tell({
      from,
      pcId,
      name: creature.name,
      changes: changeLines(card, sheet, plan.toCard),
      conflicts: conflicts.map((field) => ({
        field,
        label: fieldLabel(field),
        sheet: fieldText(sheet, field),
        card: fieldText(card, field),
      })),
      offer: sheet,
    });
    host.logger.info(
      `table server: pc ${pcId} took ${plan.toCard.length} change(s) from its sheet, ${conflicts.length} to pick`,
    );
  }

  /** The values of a PC waiting for the GM's pick (ADR 0093), for its device's view. */
  pending(pcId: string): SyncField[] {
    return (this.host.notices()?.notices ?? []).flatMap((n) =>
      n.pcId === pcId ? n.conflicts.filter((c) => !c.picked).map((c) => c.field as SyncField) : [],
    );
  }

  /** The sheet's values for `fields` written to the card through the console. */
  private write(
    from: string,
    pcId: string,
    card: SyncValues,
    sheet: SyncValues,
    fields: readonly SyncField[],
  ): void {
    const values = withFields(card, sheet, fields);
    // Play state goes to the card only when it is one of the values written.
    const status = fields.some((f) => !NUMBER_FIELDS.includes(f));
    const { status: _status, ...numbers } = values;
    this.host.onSheet?.({ deviceLabel: from, pcId, offer: status ? values : numbers });
  }

  /**
   * A notice for the GM: added to the one still unread for the same PC from the same device, so a
   * session's changes read as one, or kept as a new one.
   */
  private tell(notice: Omit<SyncNotice, 'id' | 'at'>): void {
    const store = this.host.notices();
    if (!store) return;
    const at = new Date().toISOString();
    const list = [...store.notices];
    const open = list.findIndex(
      (n) =>
        n.pcId === notice.pcId && n.from === notice.from && n.conflicts.every((c) => !c.picked),
    );
    if (open >= 0) {
      const had = list[open]!;
      list[open] = {
        ...had,
        at,
        name: notice.name,
        changes: [...had.changes, ...notice.changes].slice(-40),
        conflicts: [...had.conflicts, ...notice.conflicts].slice(-40),
        ...(notice.offer ? { offer: notice.offer } : {}),
      };
    } else {
      list.push({ ...notice, id: ulid(), at });
    }
    this.saveNotices(list);
  }

  private saveNotices(list: readonly SyncNotice[]): void {
    const store = this.host.notices();
    if (!store) return;
    void store
      .set(list)
      .catch((err: unknown) =>
        this.host.logger.warn(`table server: could not save sheet notices: ${String(err)}`),
      );
    this.host.emit();
    this.host.broadcast();
  }

  /**
   * The GM's pick for a value both sides changed (ADR 0093): the sheet's is written to the card;
   * the card's stays, and the player's sheet takes it once the pick reaches their Trifold.
   */
  pick(noticeId: string, field: string, pick: 'sheet' | 'card'): void {
    const store = this.host.notices();
    const notice = store?.notices.find((n) => n.id === noticeId);
    const conflict = notice?.conflicts.find((c) => c.field === field && !c.picked);
    if (!store || !notice || !conflict) return;
    if (pick === 'sheet' && notice.offer) {
      const card = this.host
        .snapshot()
        ?.creatures.find((c) => c.kind === 'pc' && c.id === notice.pcId)?.card;
      if (card) this.write(notice.from, notice.pcId, card, notice.offer, [field as SyncField]);
    }
    this.saveNotices(
      store.notices.map((n) =>
        n.id !== noticeId
          ? n
          : {
              ...n,
              conflicts: n.conflicts.map((c) => (c === conflict ? { ...c, picked: pick } : c)),
            },
      ),
    );
  }

  /** Got it: the notice is read, once nothing in it waits for a pick. */
  read(noticeId: string): void {
    const store = this.host.notices();
    const notice = store?.notices.find((n) => n.id === noticeId);
    if (!store || !notice || notice.conflicts.some((c) => !c.picked)) return;
    this.saveNotices(store.notices.filter((n) => n.id !== noticeId));
  }

  /**
   * New PC from player sheet (ADR 0072): a device asks the DM to add its player's character.
   * It waits for the GM's Add PC: a new card is the GM's to make (ADR 0093 step 2 makes it
   * automatic). A device already holding a PC may ask too (ADR 0091): a player bringing a
   * second character keeps the first.
   */
  newPcOffer(client: Client, offer: SheetOffer, label: string): void {
    const { host } = this;
    this.sheetOffers = [
      // One new PC asked for per page.
      ...this.sheetOffers.filter((o) => o.client !== client),
      {
        requestId: ulid(),
        deviceId: client.deviceId,
        pcId: null,
        offer,
        client,
        label: label.trim() || host.deviceLabel(client),
      },
    ];
    host.send(client, { type: 'waiting', creatureName: offer.name });
    host.logger.info('table server: a player asked for a new PC from their sheet');
    host.emit();
  }

  /** The console made the card a player asked for: it goes to that device as a claim. */
  async grantNewPc(requestId: string, pcId: string): Promise<void> {
    const request = this.newPcs.get(requestId);
    this.newPcs.delete(requestId);
    const client = request?.client;
    if (request && client && isOpen(client)) {
      await this.host.grant(client, 'pc', pcId, request.label ?? '');
      // An older Trifold waits to hear its ask answered (ADR 0071); a newer one finds the card's
      // values already its sheet's (ADR 0093).
      this.host.send(client, { type: 'sheetAnswer', accepted: true, creatureId: pcId });
    }
  }

  /** Add or Dismiss a new PC asked for (ADR 0072). */
  answerSheet(requestId: string, accept: boolean): void {
    const request = this.sheetOffers.find((o) => o.requestId === requestId);
    this.sheetOffers = this.sheetOffers.filter((o) => o.requestId !== requestId);
    if (!request) return;
    const { host } = this;
    const client = request.client;
    if (accept) {
      // The console makes the card, then hands it back (grantNewPc).
      this.newPcs.set(request.requestId, request);
      host.onSheet?.({
        deviceLabel: request.label || DEVICE_LABEL_FALLBACK,
        pcId: null,
        offer: request.offer,
        requestId: request.requestId,
      });
    } else if (client && isOpen(client)) {
      host.send(client, {
        type: 'error',
        message: `The GM didn’t add ${request.offer.name} as a new character.`,
      });
    }
    host.logger.info(`table server: new PC ${accept ? 'accepted' : 'dismissed'}`);
  }
}
