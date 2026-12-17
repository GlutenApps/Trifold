import { useEffect, useRef, useState } from 'react';
import type {
  ClientMessage,
  ClientView,
  CreatureKind,
  CreatureView,
  PlayerLink,
  ServerMessage,
  SummonOption,
  TableIntent,
  TableRoll,
} from '@trifold/api';
import {
  applyTalk,
  cleanAppVersion,
  isTalkUpdate,
  markTalkRead,
  type TalkState,
} from '@trifold/rules';
import { MESSAGE_ATTACHMENT_KINDS } from '@trifold/schema';
import type { SummonOptions } from './AddCompanion';
import { syncClock } from './clock';
import { PAGE_VERSION } from './version';

/**
 * A device's link to the DM's Trifold (docs/PLAYER-CONNECTOR.md, "Transport"). `TableClient` is
 * the transport: how messages travel and how the device says who it is. `useConnection` is what
 * a page makes of the messages, the same for every transport. Phones use the WebSocket client
 * below; the player console (docs/PLAYER-MODE.md) brings its own, through main.
 */

/**
 * The link's state. The last four are the player console's alone (docs/PLAYER-MODE.md): a table
 * that is up with another campaign, an address that is not one to connect to, and a table on
 * another protocol, where the GM's Trifold or this one needs an update (ADR 0076).
 */
export type Link = PlayerLink;

export interface TableClientHandlers {
  onLink(link: Link): void;
  onMessage(msg: ServerMessage): void;
}

export interface TableClient {
  /**
   * Opens the link and keeps it open, retrying for as long as it is wanted. Identifying the
   * device (the token) is the client's business; every server message still reaches
   * `onMessage`. Returns what closes the link for good.
   */
  start(handlers: TableClientHandlers): () => void;
  /** Sends a request; dropped while the link is down. */
  send(msg: ClientMessage): void;
}

const tokenKey = (campaignId: string) => `trifold:${campaignId}`;

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private browsing: the claim still works until the page closes.
  }
}

export function readLabel(): string {
  return readStorage('trifold:label') ?? '';
}

export function saveLabel(label: string): void {
  writeStorage('trifold:label', label);
}

/**
 * The browser's one WebSocket to the server that served the page. The device token is kept in
 * localStorage under the campaign's id; on connect the server names the campaign and the page
 * answers with the token it holds for it, so a returning player lands on their creatures. A
 * dropped connection retries with backoff for as long as the page is open.
 */
/** How long a table that ticks may say nothing before the page takes its link for dead. */
export const TABLE_SILENT_MS = 35_000;

export function createWebSocketClient(): TableClient {
  let socket: WebSocket | null = null;
  /** The last list's `resume`, said again on a reconnect (audit msg-gm#4). */
  let talkResume: string | undefined;
  return {
    start({ onLink, onMessage }) {
      let closed = false;
      let attempt = 0;
      let timer: number | undefined;
      let stopped = false;
      /** When the table last said anything, and whether it sends ticks at all. */
      let heardAt = Date.now();
      let ticks = false;

      const lost = (ws: WebSocket) => {
        if (socket === ws) socket = null;
        if (closed) return;
        onLink(stopped ? 'stopped' : 'reconnecting');
        attempt += 1;
        const delay = stopped ? 5000 : Math.min(5000, 500 * 2 ** Math.min(attempt, 4));
        window.clearTimeout(timer);
        timer = window.setTimeout(connect, delay);
      };

      // A table that went quiet (audit msg-player#4): a GM's laptop that slept or left the Wi-Fi
      // closes nothing, and a phone wakes with a socket that reads open. Past TABLE_SILENT_MS
      // without a word from a table that ticks, the socket is let go and a new one tried.
      const check = () => {
        const ws = socket;
        if (!ws || !ticks || ws.readyState !== WebSocket.OPEN) return;
        if (Date.now() - heardAt < TABLE_SILENT_MS) return;
        ws.onclose = null;
        ws.onmessage = null;
        ws.close();
        lost(ws);
      };
      const watch = window.setInterval(check, 5000);
      const woke = () => {
        if (document.visibilityState === 'visible') check();
      };
      document.addEventListener('visibilitychange', woke);

      const connect = () => {
        const ws = new WebSocket(`ws://${location.host}/ws`);
        socket = ws;
        ticks = false;
        ws.onopen = () => {
          attempt = 0;
          stopped = false;
          onLink('open');
        };
        ws.onmessage = (event) => {
          heardAt = Date.now();
          let msg: ServerMessage;
          try {
            msg = JSON.parse(String(event.data)) as ServerMessage;
          } catch {
            return;
          }
          if (msg.type === 'campaign') {
            const token = readStorage(tokenKey(msg.campaignId));
            ws.send(
              JSON.stringify({
                type: 'hello',
                ...(token ? { token } : {}),
                ...(PAGE_VERSION ? { app: PAGE_VERSION } : {}),
                accepts: [...MESSAGE_ATTACHMENT_KINDS],
                ...(talkResume ? { talkResume } : {}),
                ticks: true,
              }),
            );
          } else if (msg.type === 'token') {
            writeStorage(tokenKey(msg.campaignId), msg.token);
          } else if (msg.type === 'closed') {
            stopped = true;
          } else if (msg.type === 'conversations' || msg.type === 'conversationsResume') {
            talkResume = msg.resume;
          } else if (msg.type === 'tick') {
            ticks = true;
            return;
          }
          onMessage(msg);
        };
        ws.onclose = () => lost(ws);
      };
      connect();
      return () => {
        closed = true;
        window.clearTimeout(timer);
        window.clearInterval(watch);
        document.removeEventListener('visibilitychange', woke);
        socket?.close();
      };
    },
    send(msg) {
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
    },
  };
}

export interface Connection {
  link: Link;
  view: ClientView | null;
  error: string | null;
  clearError(): void;
  /** Approval mode: the character the DM has been asked for. */
  waiting: string | null;
  /** Switch character: what was released and until when Undo works. */
  released: { names: string[]; until: number } | null;
  clearReleased(): void;
  /** The last drag that ended without a move (refused, lapsed, or taken by the DM). */
  dragEnded: { tokenId: string; n: number } | null;
  /**
   * The GM's answer to the last sheet update (ADR 0071), and the PC it was for when the table
   * names it (ADR 0091); only a player's Trifold sends them.
   */
  sheetAnswer: { accepted: boolean; at: number; creatureId?: string } | null;
  /**
   * The table adds a player's characters itself and pairs cards by character (ADR 0093); false
   * for an older table, or before it has said.
   */
  addsCharacters: boolean;
  /** The table takes a character's picture for its PC (ADR 0101); false for an older table. */
  takesPictures: boolean;
  /** The table keeps messages (ADR 0103); false for an older table, or before it has said. */
  messages: boolean;
  /** The Trifold version the table said it is, when it says (ADR 0076). */
  tableVersion: string | null;
  /** The table names an edit's `clientId` in its refusal (audit player-ui-web#8). */
  confirmsEdits: boolean;
  /** The last refusal that named a `clientId`, so a page can tell its own from another's. */
  refused: { clientId: string; message: string } | null;
  /** This device's conversations (ADR 0103); null until the table or a kept copy has said. */
  talk: TalkState | null;
  /** What a player's Trifold kept of its conversations, shown until the table sends its own. */
  seedTalk(kept: TalkState): void;
  /** `as` has read a conversation up to `upTo`: shown at once and told to the table. */
  markRead(conversationId: string, as: string, upTo: string): void;
  send(msg: ClientMessage): void;
  /**
   * Sends a message (ADR 0103), or starts a group, adds to one, or takes or takes back an item.
   * With a table that confirms it (`confirmsSends` for a message, `confirmsAll` for the rest),
   * it settles when the table has done it, and fails when the table refuses it or the link drops
   * first, so the page can keep what was typed; with an older table it settles at once. It fails
   * too when no answer comes within `SEND_ANSWER_MS`. A `clientId` given is used, so a send
   * tried again keeps its name.
   */
  sendMessage(msg: ConfirmedMessage): Promise<void>;
}

/** What a page sends and waits for the table's answer to. */
export type ConfirmedMessage = Extract<
  ClientMessage,
  { type: 'messageSend' | 'conversationStart' | 'conversationAdd' | 'messageItem' }
>;

/** How long a send waits for the table's answer before its text comes back (audit msg-player#2). */
export const SEND_ANSWER_MS = 15_000;

/**
 * A send's name for the table's answer: unique on this page, no secure context needed. A page
 * sending the same message again after it failed gives it the same name, so a table that kept it
 * the first time does not keep it twice (audit msg-player#3).
 */
export function sendId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * What a page shows of one client's link. `client` must stay the same object between renders.
 * `onRolled` hears the rolls made at the table (ADR 0059), with `mine` for this device's own
 * (ADR 0099); the phone page has no roll log and passes none. `onRemoved` hears a PC out of the campaign (ADR 0093), for a player's Trifold.
 */
export function useConnection(
  client: TableClient,
  handlers: {
    onRolled?(roll: TableRoll, mine: boolean): void;
    onRemoved?(removed: { creatureId: string; name: string; character?: string }): void;
  } = {},
): Connection {
  const onRolled = useRef(handlers.onRolled);
  onRolled.current = handlers.onRolled;
  const onRemoved = useRef(handlers.onRemoved);
  onRemoved.current = handlers.onRemoved;
  const [link, setLink] = useState<Link>('connecting');
  const [view, setView] = useState<ClientView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null);
  const [released, setReleased] = useState<Connection['released']>(null);
  const [dragEnded, setDragEnded] = useState<Connection['dragEnded']>(null);
  const [sheetAnswer, setSheetAnswer] = useState<Connection['sheetAnswer']>(null);
  const [addsCharacters, setAddsCharacters] = useState(false);
  const [takesPictures, setTakesPictures] = useState(false);
  const [messages, setMessages] = useState(false);
  const [tableVersion, setTableVersion] = useState<string | null>(null);
  const [confirmsEdits, setConfirmsEdits] = useState(false);
  const [refused, setRefused] = useState<{ clientId: string; message: string } | null>(null);
  const confirmsSends = useRef(false);
  const confirmsAll = useRef(false);
  /** Sends waiting for the table's answer, by their `clientId`. */
  const sending = useRef(new Map<string, { done(): void; failed(reason: Error): void }>());
  const failSending = (reason: string) => {
    const waiting = [...sending.current.values()];
    sending.current.clear();
    for (const s of waiting) s.failed(new Error(reason));
  };
  const [talk, setTalk] = useState<TalkState | null>(null);
  // What the device held at the last state, to see a creature newly held.
  const held = useRef<ReadonlySet<string>>(new Set());

  useEffect(
    () =>
      client.start({
        onLink: (next) => {
          setLink(next);
          // The table forgets a request for approval when the socket closes; so does the page.
          if (next !== 'open') setWaiting(null);
          // A send with no answer yet may not have arrived: the page offers it again.
          if (next !== 'open') failSending('The link to the table dropped.');
        },
        onMessage: (msg) => {
          if (isTalkUpdate(msg)) {
            // A connection starts with the whole list; until then a kept copy stands.
            setTalk((t) =>
              msg.type === 'conversations'
                ? applyTalk({ party: [], list: [] }, msg)
                : t && applyTalk(t, msg),
            );
            return;
          }
          switch (msg.type) {
            case 'campaign':
              syncClock(msg.now);
              setAddsCharacters(!!msg.addsCharacters);
              setTakesPictures(!!msg.takesPictures);
              setMessages(!!msg.messages);
              setTableVersion(cleanAppVersion(msg.appVersion) ?? null);
              confirmsSends.current = !!msg.confirmsSends;
              confirmsAll.current = !!msg.confirmsAll;
              setConfirmsEdits(!!msg.confirmsEdits);
              break;
            case 'token':
              break;
            case 'state': {
              const { type: _type, ...next } = msg;
              setView(next);
              // A creature newly held ends the wait: the GM said yes. A player holding one and
              // asking for another (ADR 0091) keeps waiting while the first stays.
              const now = new Set(next.mine.map((c) => `${c.kind}:${c.id}`));
              if ([...now].some((k) => !held.current.has(k))) setWaiting(null);
              held.current = now;
              break;
            }
            case 'error':
              setError(msg.message);
              setWaiting(null);
              if (msg.clientId) {
                setRefused({ clientId: msg.clientId, message: msg.message });
                sending.current.get(msg.clientId)?.failed(new Error(msg.message));
                sending.current.delete(msg.clientId);
              }
              break;
            case 'messageSent':
              sending.current.get(msg.clientId)?.done();
              sending.current.delete(msg.clientId);
              break;
            case 'waiting':
              setWaiting(msg.creatureName);
              break;
            case 'released':
              setReleased({ names: msg.names, until: Date.now() + msg.undoMs });
              break;
            case 'grabbed':
              break;
            case 'dragEnded':
              setError(msg.reason);
              setDragEnded((d) => ({ tokenId: msg.tokenId, n: (d?.n ?? 0) + 1 }));
              break;
            case 'closed':
              setLink('stopped');
              setWaiting(null);
              failSending('The GM closed the table.');
              break;
            case 'rolled':
              onRolled.current?.(msg.roll, !!msg.mine);
              break;
            case 'removed':
              onRemoved.current?.(msg);
              break;
            case 'sheetAnswer':
              setSheetAnswer({
                accepted: msg.accepted,
                at: Date.now(),
                ...(msg.creatureId ? { creatureId: msg.creatureId } : {}),
              });
              break;
          }
        },
      }),
    [client],
  );

  return {
    link,
    view,
    error,
    clearError: () => setError(null),
    waiting,
    released,
    clearReleased: () => setReleased(null),
    dragEnded,
    sheetAnswer,
    addsCharacters,
    takesPictures,
    messages,
    tableVersion,
    confirmsEdits,
    refused,
    talk,
    seedTalk: (kept) => setTalk((t) => t ?? kept),
    markRead: (conversationId, as, upTo) => {
      setTalk((t) => t && markTalkRead(t, conversationId, as, upTo));
      client.send({ type: 'messageRead', as, conversationId, upTo });
    },
    send: (msg) => {
      // Cancel ends the wait here: the table drops the request and does not answer.
      if (msg.type === 'cancel') setWaiting(null);
      client.send(msg);
    },
    sendMessage: (msg) => {
      if (!(msg.type === 'messageSend' ? confirmsSends : confirmsAll).current) {
        client.send(msg);
        return Promise.resolve();
      }
      if (link !== 'open') return Promise.reject(new Error('Not connected to the table.'));
      const clientId = msg.clientId ?? sendId();
      return new Promise<void>((done, failed) => {
        const timer = setTimeout(() => {
          if (sending.current.get(clientId)?.done !== settled) return;
          sending.current.delete(clientId);
          failed(new Error('No answer from the table. Try again.'));
        }, SEND_ANSWER_MS);
        const settled = () => {
          clearTimeout(timer);
          done();
        };
        sending.current.set(clientId, {
          done: settled,
          failed: (reason) => {
            clearTimeout(timer);
            failed(reason);
          },
        });
        client.send({ ...msg, clientId });
      });
    },
  };
}

/** What the requests below need of a link: only its way out. */
type Sender = Pick<Connection, 'send'>;

/** Asks the table to change one of the player's creatures. */
export function sendIntent(
  conn: Sender,
  creature: Pick<CreatureView, 'kind' | 'id'>,
  intent: TableIntent,
  clientId?: string,
): void {
  conn.send({
    type: 'intent',
    creatureKind: creature.kind,
    creatureId: creature.id,
    intent,
    ...(clientId ? { clientId } : {}),
  });
}

/** Asks for a companion from the GM's summon list, for the character it will belong to. */
export function sendSummon(
  conn: Sender,
  owner: { kind: CreatureKind; id: string },
  option: Pick<SummonOption, 'key'>,
  chosen: SummonOptions,
): void {
  conn.send({
    type: 'summon',
    ownerKind: owner.kind,
    ownerId: owner.id,
    optionKey: option.key,
    count: chosen.count,
    initiative: chosen.initiative,
    ...(chosen.rounds ? { rounds: chosen.rounds } : {}),
    concentration: chosen.concentration,
    persistent: chosen.persistent,
  });
}

/** Removes a companion: a summon leaves play; an NPC companion goes back to the GM. */
export function removeCompanion(conn: Sender, companion: Pick<CreatureView, 'kind' | 'id'>): void {
  conn.send(
    companion.kind === 'summon'
      ? { type: 'dismiss', tokenId: companion.id }
      : { type: 'releaseOne', creatureKind: companion.kind, creatureId: companion.id },
  );
}

/**
 * Undo for Switch character (docs/PLAYER-CONNECTOR.md, "Releasing"): what was released, for the
 * few seconds Undo works, and the Undo itself. Each host draws its own banner from it.
 */
export function useReleasedUndo(conn: Pick<Connection, 'released' | 'clearReleased' | 'send'>): {
  released: Connection['released'];
  undo(): void;
} {
  const { released, clearReleased } = conn;
  useEffect(() => {
    if (!released) return;
    const t = window.setTimeout(clearReleased, Math.max(0, released.until - Date.now()));
    return () => window.clearTimeout(t);
  }, [released, clearReleased]);
  return {
    released,
    undo: () => {
      conn.send({ type: 'undo' });
      clearReleased();
    },
  };
}
