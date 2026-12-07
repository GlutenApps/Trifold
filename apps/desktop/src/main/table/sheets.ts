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
import { migrate, NewerFileError, PlayerSheet, type CompendiumRecord } from '@trifold/schema';
import type { Logger } from '../log';
import { DEVICE_LABEL_FALLBACK, isOpen, type Client } from './client';
import type { PlayersStore } from './players';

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

/** A sheet update waiting for the DM (ADR 0071), held in memory only. */
interface SheetOfferRequest {
  requestId: string;
  /** Null for a device that holds nothing yet asking for a new PC (ADR 0072). */
  deviceId: string | null;
  /** Null for a new PC. */
  pcId: string | null;
  offer: SheetOffer;
  /** The offer as text: the same offer again is answered as before. */
  key: string;
  /** A new PC's asker, and the name its device will carry. */
  client?: Client;
  label?: string;
}

/** What the desk needs of the hub. */
export interface SheetDeskHost {
  players(): PlayersStore | null;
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
  /** The last answer per PC, so the same offer again is answered as before without asking. */
  private sheetAnswers = new Map<string, { key: string; accepted: boolean }>();
  /** The last sheet shared per PC (ADR 0078), as text, so the same one is not sent on twice. */
  private sheetShares = new Map<string, string>();

  constructor(private readonly host: SheetDeskHost) {}

  /** The table stopped: nothing waits any more. */
  clear(): void {
    this.sheetOffers = [];
    this.homebrewOffers = [];
    this.sheetAnswers.clear();
    this.sheetShares.clear();
    this.newPcs.clear();
  }

  /**
   * A page closed: what it offered has nobody to answer to now. A page that cancelled drops only
   * a new PC it asked for (ADR 0072): a player holding a PC who asked for a second keeps the
   * first PC's update waiting (ADR 0091).
   */
  forget(client: Client, newPcOnly = false): void {
    this.sheetOffers = this.sheetOffers.filter(
      (o) => o.client !== client || (newPcOnly && o.pcId !== null),
    );
  }

  /** What waits for the DM, for the table's status. */
  status(): Pick<TableStatus, 'sheetOffers' | 'homebrewOffers'> {
    const players = this.host.players();
    return {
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

  // ---------- sheet updates (ADR 0071) ----------

  /**
   * A player's linked character offers new numbers for the PC card it holds: checked like an
   * intent (the device holds that PC; the numbers were checked on arrival), then held for the DM,
   * or written at once when the campaign accepts sheet updates automatically.
   */
  sheetOffer(client: Client, pcId: string, offer: SheetOffer): void {
    const { host } = this;
    const players = host.players()!;
    if (!host.snapshot()?.creatures.some((c) => c.kind === 'pc' && c.id === pcId)) {
      return host.reject(client, 'That character isn’t on the table right now.');
    }
    const held = players.claimOf('pc', pcId);
    if (!client.deviceId || !held || held.deviceId !== client.deviceId) {
      return host.reject(client, 'That character isn’t yours on this device.');
    }
    const key = JSON.stringify(offer);
    const before = this.sheetAnswers.get(pcId);
    if (before?.key === key) {
      return host.send(client, {
        type: 'sheetAnswer',
        accepted: before.accepted,
        creatureId: pcId,
      });
    }
    const request: SheetOfferRequest = {
      requestId: ulid(),
      deviceId: client.deviceId,
      pcId,
      offer,
      key,
    };
    if (players.sheets.autoAccept) {
      this.settle(request, true);
    } else {
      this.sheetOffers = [...this.sheetOffers.filter((o) => o.pcId !== pcId), request];
      host.logger.info(`table server: sheet update offered for pc ${pcId}`);
    }
    host.emit();
  }

  /**
   * New PC from player sheet (ADR 0072): a device asks the DM to add its player's character.
   * It always waits for the DM, whatever Accept sheet updates automatically says: a new card is
   * the DM's to make. A device already holding a PC may ask too (ADR 0091): a player bringing a
   * second character keeps the first.
   */
  newPcOffer(client: Client, offer: SheetOffer, label: string): void {
    const { host } = this;
    this.sheetOffers = [
      // One new PC asked for per page; the updates of PCs it holds stay waiting.
      ...this.sheetOffers.filter((o) => o.client !== client || o.pcId !== null),
      {
        requestId: ulid(),
        deviceId: client.deviceId,
        pcId: null,
        offer,
        key: JSON.stringify(offer),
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
      // The device will offer the same numbers for its new PC: they are already on the card.
      this.sheetAnswers.set(pcId, { key: request.key, accepted: true });
      this.host.send(client, { type: 'sheetAnswer', accepted: true, creatureId: pcId });
    }
  }

  /** Accept or Dismiss a sheet update. */
  answerSheet(requestId: string, accept: boolean): void {
    const request = this.sheetOffers.find((o) => o.requestId === requestId);
    this.sheetOffers = this.sheetOffers.filter((o) => o.requestId !== requestId);
    if (request) this.settle(request, accept);
  }

  /** Writes an accepted update through the console, and tells the device either way. */
  private settle(request: SheetOfferRequest, accepted: boolean): void {
    const { host } = this;
    if (!request.pcId) {
      // A new PC: the console makes the card, then hands it back (grantNewPc).
      const client = request.client;
      if (accepted) {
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
      host.logger.info(`table server: new PC ${accepted ? 'accepted' : 'dismissed'}`);
      return;
    }
    this.sheetAnswers.set(request.pcId, { key: request.key, accepted });
    if (accepted) {
      host.onSheet?.({
        deviceLabel:
          host.players()?.devices.find((d) => d.deviceId === request.deviceId)?.label ||
          DEVICE_LABEL_FALLBACK,
        pcId: request.pcId,
        offer: request.offer,
      });
    }
    host.logger.info(
      `table server: sheet update for pc ${request.pcId} ${accepted ? 'accepted' : 'dismissed'}`,
    );
    for (const c of host.clients()) {
      if (c.deviceId === request.deviceId) {
        host.send(c, { type: 'sheetAnswer', accepted, creatureId: request.pcId });
      }
    }
  }
}
