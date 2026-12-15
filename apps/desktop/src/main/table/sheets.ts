import { ulid } from 'ulid';
import type {
  CreatureKind,
  ServerMessage,
  SheetOffer,
  TableSheetEvent,
  TableLeftEvent,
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

/** A character a player brought (ADR 0072, ADR 0093), on its way to a card; in memory only. */
interface NewPcRequest {
  requestId: string;
  offer: SheetOffer;
  /** The page that brought it; gone once it closed or cancelled. */
  client?: Client;
  /** The name its device will carry. */
  label: string;
  /** The player's character, by its id in their Library. */
  character?: string;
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
  onLeft?(event: TableLeftEvent): void;
  /** Lets go of a PC a device holds, with its companions (ADR 0093). */
  releasePc(pcId: string, deviceId: string): Promise<void>;
  logger: Logger;
}

export class SheetDesk {
  private homebrewOffers: HomebrewOffer[] = [];
  /** Characters brought, waiting for the console's card (ADR 0072, ADR 0093). */
  private newPcs = new Map<string, NewPcRequest>();
  /**
   * The last update per PC (ADR 0093), so the same one sent again is not taken twice. Forgotten
   * when the PC's card changes: the same update after the card moved and came back is news.
   */
  private lastUpdate = new Map<string, string>();
  /** Each PC card's values as the console last pushed them. */
  private cards = new Map<string, string>();
  /** The last sheet shared per PC (ADR 0078), as text, so the same one is not sent on twice. */
  private sheetShares = new Map<string, string>();

  constructor(private readonly host: SheetDeskHost) {}

  /** The console pushed the table: a PC whose card changed takes its next update afresh. */
  cardsPushed(snapshot: TableSnapshot): void {
    for (const c of snapshot.creatures) {
      if (c.kind !== 'pc' || !c.card) continue;
      const now = JSON.stringify(c.card);
      const was = this.cards.get(c.id);
      if (was === now) continue;
      if (was !== undefined) this.lastUpdate.delete(c.id);
      this.cards.set(c.id, now);
    }
  }

  /** The table stopped: nothing waits any more. */
  clear(): void {
    this.homebrewOffers = [];
    this.lastUpdate.clear();
    this.cards.clear();
    this.sheetShares.clear();
    this.newPcs.clear();
  }

  /**
   * A page closed or cancelled: a character it brought has nobody to go to now. Its card is
   * still made, and the GM told; the player's Trifold finds it by its character next time
   * (ADR 0093).
   */
  forget(client: Client): void {
    for (const request of this.newPcs.values()) {
      if (request.client === client) delete request.client;
    }
  }

  /** What waits for the DM, for the table's status. */
  status(): Pick<TableStatus, 'sheetNotices' | 'homebrewOffers'> {
    return {
      sheetNotices: (this.host.notices()?.notices ?? []).map(({ offer: _offer, ...n }) => n),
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

  /** A player's character picture became their PC's portrait (ADR 0101): the GM is told. */
  pictureChanged(client: Client, pcId: string): void {
    const { host } = this;
    this.tell({
      from: host.deviceLabel(client) || DEVICE_LABEL_FALLBACK,
      pcId,
      name: host.nameOf('pc', pcId),
      changes: ['New picture'],
      conflicts: [],
    });
    host.emit();
  }

  /** A phone renamed the PC it holds (ADR 0102): the GM is told, as of a sheet's new name. */
  renamed(client: Client, pcId: string, from: string, to: string): void {
    this.tell({
      from: this.host.deviceLabel(client) || DEVICE_LABEL_FALLBACK,
      pcId,
      name: to,
      changes: [`Name ${from} → ${to}`],
      conflicts: [],
    });
    this.host.emit();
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
  sheetOffer(
    client: Client,
    pcId: string,
    offer: SheetOffer,
    base?: SyncBase,
    character?: string,
  ): void {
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
    const key = JSON.stringify({ offer, base: base ?? null, character: character ?? null });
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
    // The card learns which character it is for (ADR 0093), quietly: a card made by hand, or
    // before cards knew, then pairs by it like one the table made.
    const learn = !!character && creature.character !== character;
    if (!plan.toCard.length && !conflicts.length && !learn) return;
    const from = host.deviceLabel(client) || DEVICE_LABEL_FALLBACK;
    if (plan.toCard.length || learn) this.write(from, pcId, card, sheet, plan.toCard, character);
    if (!plan.toCard.length && !conflicts.length) return;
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
    character?: string,
  ): void {
    const values = withFields(card, sheet, fields);
    // Play state goes to the card only when it is one of the values written.
    const status = fields.some((f) => !NUMBER_FIELDS.includes(f));
    const { status: _status, ...numbers } = values;
    this.host.onSheet?.({
      deviceLabel: from,
      pcId,
      offer: status ? values : numbers,
      ...(character ? { character } : {}),
      fields: [...fields],
      seen: card,
    });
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
    // What happened to a character as a whole (ADR 0093) is a notice of its own.
    const open = notice.event
      ? -1
      : list.findIndex(
          (n) =>
            n.pcId === notice.pcId &&
            n.from === notice.from &&
            !n.event &&
            n.conflicts.every((c) => !c.picked),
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
   * A player took their character out of the campaign (ADR 0093): the PC is let go, the console
   * marks its card as having left, and the GM is told. Only the device holding it, or one naming
   * the character the card is for, takes it out; every device hears `removed`, so a player's
   * Trifold stops waiting to say so, whatever became of the card.
   */
  async leave(client: Client, pcId: string, character: string): Promise<void> {
    const { host } = this;
    if (!client.deviceId) return host.reject(client, 'Join the table first.');
    const snapshot = host.snapshot();
    const creature = snapshot?.creatures.find((c) => c.kind === 'pc' && c.id === pcId);
    const held = host.players()?.claimOf('pc', pcId);
    const mine = !!held && held.deviceId === client.deviceId;
    if (creature && (mine || creature.character === character)) {
      if (held) await host.releasePc(pcId, held.deviceId);
      const from = host.deviceLabel(client) || DEVICE_LABEL_FALLBACK;
      host.onLeft?.({ deviceLabel: from, pcId });
      this.tell({ from, pcId, name: creature.name, changes: [], conflicts: [], event: 'left' });
      host.logger.info(`table server: pc ${pcId} left the campaign`);
    }
    const name = creature?.name ?? snapshot?.left?.find((c) => c.id === pcId)?.name ?? '';
    host.send(client, { type: 'removed', creatureId: pcId, name, character });
  }

  /**
   * A character a player brought (ADR 0072, ADR 0093): added at once, with no Add PC. The
   * console gives back the card it already has for `character`, or makes one from the offer, then
   * hands it here (grantNewPc). A device holding a PC may bring another (ADR 0091), and several
   * may be on their way at once; the same one sent again while on its way is not added twice.
   */
  newPcOffer(client: Client, offer: SheetOffer, label: string, character?: string): void {
    const { host } = this;
    const key = character ?? `name:${offer.name}`;
    const already = [...this.newPcs.values()].some(
      (r) => r.client === client && (r.character ?? `name:${r.offer.name}`) === key,
    );
    host.send(client, { type: 'waiting', creatureName: offer.name });
    if (already) return;
    const request: NewPcRequest = {
      requestId: ulid(),
      offer,
      client,
      label: label.trim() || host.deviceLabel(client),
      ...(character ? { character } : {}),
    };
    this.newPcs.set(request.requestId, request);
    host.onSheet?.({
      deviceLabel: request.label || DEVICE_LABEL_FALLBACK,
      pcId: null,
      offer,
      requestId: request.requestId,
      ...(character ? { character } : {}),
    });
    host.logger.info('table server: a player brought a character');
  }

  /**
   * The console has the card for a character brought (ADR 0093): it goes to the device that
   * brought it, unless another device holds it (one device per character). A card made for it
   * tells the GM who brought whom.
   */
  async grantNewPc(requestId: string, pcId: string, made: boolean): Promise<void> {
    const request = this.newPcs.get(requestId);
    this.newPcs.delete(requestId);
    if (!request) return;
    const { host } = this;
    const from = request.label || DEVICE_LABEL_FALLBACK;
    if (made) {
      const n = request.offer.numbers;
      this.tell({
        from,
        pcId,
        name: request.offer.name,
        changes: [[n.classText || `Level ${n.level}`, `AC ${n.ac}`, `${n.maxHp} HP`].join(' · ')],
        conflicts: [],
        event: 'added',
      });
    }
    const client = request.client;
    if (!client || !isOpen(client)) return;
    const held = host.players()?.claimOf('pc', pcId);
    if (held && client.deviceId && held.deviceId === client.deviceId) return;
    if (held) {
      return host.reject(
        client,
        `${host.nameOf('pc', pcId) || request.offer.name} is with another device. Release it there first.`,
      );
    }
    await host.grant(client, 'pc', pcId, request.label);
    // An older Trifold waits to hear its ask answered (ADR 0071); a newer one pairs the card by
    // its character (ADR 0093).
    host.send(client, { type: 'sheetAnswer', accepted: true, creatureId: pcId });
  }
}
