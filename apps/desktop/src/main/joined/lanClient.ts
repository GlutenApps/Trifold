import { WebSocket } from 'ws';
import { tableUrl, cleanAppVersion, isPrivateAddress, whoMustUpdate } from '@trifold/rules';
import type { ClientMessage, PlayerLink, ServerMessage } from '@trifold/api';
import { errorMessage, MESSAGE_ATTACHMENT_KINDS, readTalkUpdate } from '@trifold/schema';

/**
 * A player's Trifold as a device at a GM's table (docs/PLAYER-MODE.md, "Connection"): one
 * WebSocket to the table server on the local network, speaking exactly what the phone page
 * speaks (docs/PLAYER-CONNECTOR.md, "Transport"). The server needs no change for it: the socket
 * names the table's own address as its origin, as the table's page would.
 *
 * It connects only to a private address, and only while it is started, which the app does only
 * while the player has a joined campaign open (CLAUDE.md ground rule 1).
 */

/** A table's address in parts. `host` is an IP address or a `.local` name, without brackets. */
export interface TableEndpoint {
  host: string;
  port: number;
}

/**
 * Reads an address as a GM's Trifold shows it or as `joined.json` keeps it: `trifold.local`,
 * `192.168.1.23:8130`, `http://192.168.1.23:8130/`, `[fd00::23]:8130`. No port means 80. Null
 * for anything that is not a private address or a `.local` name: Trifold joins tables on the
 * local network and nothing else.
 */
export function parseTableAddress(input: string): TableEndpoint | null {
  const text = input
    .trim()
    .replace(/^(https?|wss?):\/\//i, '')
    .replace(/\/.*$/, '');
  const m =
    /^\[([0-9A-Fa-f:.]+)\](?::(\d{1,5}))?$/.exec(text) ??
    /^([0-9A-Za-z.-]{1,253})(?::(\d{1,5}))?$/.exec(text);
  if (!m) return null;
  const host = m[1]!.toLowerCase();
  const port = m[2] ? Number(m[2]) : 80;
  if (!(port >= 1 && port <= 65535)) return null;
  const local = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?\.local$/.test(host);
  if (!local && !isPrivateAddress(host)) return null;
  return { host, port };
}

/** An endpoint as `joined.json` keeps it (`TableAddress` in the schema). */
export function formatTableAddress({ host, port }: TableEndpoint): string {
  return `${host.includes(':') ? `[${host}]` : host}:${port}`;
}

/**
 * The link as the player console shows it. The first four are the phone page's; then a table
 * that is up with another campaign, an address that is not one to connect to, and a table on
 * another protocol (ADR 0076), with the side that has to update.
 */
export type LanLink = PlayerLink;

/** What a table says about itself on connecting. */
export interface PeekedTable {
  campaignId: string;
  campaignName: string;
  /** Its app version, when it says (ADR 0076). */
  appVersion?: string;
  /** The side that has to update before this Trifold can play there. */
  update?: 'gm' | 'player';
}

/** The socket as the client uses it; tests hand in their own. */
export interface LanSocket {
  onOpen(listener: () => void): void;
  onMessage(listener: (text: string) => void): void;
  /** `tooLarge` when the table sent more than one message may hold (`MAX_MESSAGE_BYTES`). */
  onClose(listener: (why?: 'tooLarge') => void): void;
  send(text: string): void;
  close(): void;
  /** The address the socket is connected to, once open. */
  remoteAddress(): string | undefined;
}

/** Messages are views of a table, not files: anything larger than this is not one. */
const MAX_MESSAGE_BYTES = 8 * 1024 * 1024;
const HANDSHAKE_MS = 5000;
/**
 * How long a table may say nothing before its link is taken for dead (audit msg-player#4): it
 * pings every 15 s, so this is two missed pings and some. A GM's laptop that slept or left the
 * Wi-Fi closes nothing, and the link would otherwise read open until the system gave up on it.
 */
export const TABLE_SILENT_MS = 35_000;

export function openSocket(url: string, origin: string, silentMs = TABLE_SILENT_MS): LanSocket {
  const ws = new WebSocket(url, {
    origin,
    handshakeTimeout: HANDSHAKE_MS,
    maxPayload: MAX_MESSAGE_BYTES,
    followRedirects: false,
  });
  let silence: NodeJS.Timeout | undefined;
  const heard = () => {
    clearTimeout(silence);
    silence = setTimeout(() => ws.terminate(), silentMs);
  };
  ws.on('open', heard);
  ws.on('ping', heard);
  ws.on('message', heard);
  ws.on('close', () => clearTimeout(silence));
  // A refused or dropped connection ends in `close`, and so does a message over the limit, which
  // `ws` refuses with this error and the close code 1009: that one is told apart, so the player
  // is not left reconnecting in silence to a table that sends the same thing again.
  let tooLarge = false;
  ws.on('error', (err: Error & { code?: string }) => {
    if (err.code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH') tooLarge = true;
  });
  return {
    onOpen: (listener) => void ws.on('open', listener),
    onMessage: (listener) =>
      void ws.on('message', (data, isBinary) => {
        if (!isBinary) listener(String(data));
      }),
    onClose: (listener) =>
      void ws.on('close', (code: number) =>
        listener(tooLarge || code === 1009 ? 'tooLarge' : undefined),
      ),
    send: (text) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(text);
    },
    close: () => ws.terminate(),
    remoteAddress: () =>
      (ws as unknown as { _socket?: { remoteAddress?: string } })._socket?.remoteAddress,
  };
}

/**
 * Asks a table which campaign it is and hangs up: for an address the player typed, where no
 * search told us. Nothing is sent, so the table never sees a device. Resolves to null when
 * nothing answers in time, the answer is not a table's, or the address is not a local one.
 */
export function peekTable(
  endpoint: TableEndpoint,
  open: (url: string, origin: string) => LanSocket = openSocket,
  timeoutMs = HANDSHAKE_MS,
): Promise<PeekedTable | null> {
  return new Promise((resolve) => {
    const origin = tableUrl(endpoint.host, endpoint.port);
    const socket = open(`${origin.replace(/^http/, 'ws')}/ws`, origin);
    let done = false;
    const finish = (answer: PeekedTable | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(answer);
      socket.close();
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    socket.onOpen(() => {
      const remote = socket.remoteAddress();
      if (remote !== undefined && !isPrivateAddress(remote)) finish(null);
    });
    socket.onClose(() => finish(null));
    socket.onMessage((text) => {
      try {
        const msg = JSON.parse(text) as Partial<Extract<ServerMessage, { type: 'campaign' }>>;
        if (
          msg?.type === 'campaign' &&
          typeof msg.campaignId === 'string' &&
          typeof msg.campaignName === 'string'
        ) {
          const update = whoMustUpdate(msg.protocol);
          const appVersion = cleanAppVersion(msg.appVersion);
          finish({
            campaignId: msg.campaignId,
            campaignName: msg.campaignName,
            ...(appVersion ? { appVersion } : {}),
            ...(update ? { update } : {}),
          });
          return;
        }
      } catch {
        // Not a table.
      }
      finish(null);
    });
  });
}

/**
 * A message with the parts this app reads for its type, or null. What a table sends is network
 * input: anything on the network can answer at a table's address, so a message that is not
 * shaped like its type is dropped here, before the service or the console reads into it. The
 * conversations (ADR 0103) are read as their schema says, and held to what a table sends at once,
 * one message at a time (`readTalkUpdate`): what was not read as it stood goes to `dropped`.
 */
function checked(msg: ServerMessage, dropped: (what: string) => void): ServerMessage | null {
  switch (msg.type) {
    case 'conversations':
    case 'conversationsResume':
    case 'conversation':
    case 'conversationRead':
    case 'messageNew':
    case 'messageHistory':
    case 'talkParty': {
      const talk = readTalkUpdate(msg);
      for (const what of talk.dropped) dropped(`${msg.type}: ${what}`);
      return talk.update as ServerMessage | null;
    }
    default:
      return wellFormed(msg) ? msg : null;
  }
}

/** Whether a message other than the conversations has the parts this app reads for its type. */
function wellFormed(msg: ServerMessage): boolean {
  const m = msg as unknown as Record<string, unknown>;
  switch (msg.type) {
    case 'campaign':
      return typeof m['campaignId'] === 'string';
    case 'token':
      return (
        typeof m['campaignId'] === 'string' &&
        typeof m['token'] === 'string' &&
        m['token'].length > 0 &&
        m['token'].length <= 512
      );
    case 'state':
      return (
        Array.isArray(m['mine']) &&
        m['mine'].every(
          (c: unknown) =>
            !!c &&
            typeof c === 'object' &&
            typeof (c as Record<string, unknown>)['id'] === 'string' &&
            typeof (c as Record<string, unknown>)['kind'] === 'string',
        ) &&
        Array.isArray(m['picker'])
      );
    case 'shared':
      return typeof m['hash'] === 'string';
    case 'messageSent':
      return typeof m['clientId'] === 'string';
    default:
      return true;
  }
}

export interface LanClientOptions {
  endpoint: TableEndpoint;
  /** The campaign this connection is for; a table up with another one is not joined. */
  campaignId: string;
  /** The device token this Library holds for the campaign, if it has claimed before. */
  token?: string;
  /** This app's version, which `hello` tells the table (ADR 0076). */
  appVersion?: string;
  onLink(link: LanLink): void;
  /** Every server message, the token included, as the phone page's hook receives them. */
  onMessage(msg: ServerMessage): void;
  /** A new device token, to keep: the claim. */
  onToken(token: string): void;
  /**
   * The table said it is this campaign: its name and, when it says, its app version (ADR 0076).
   * `rules` only from a table on this protocol that knows the setting.
   */
  onCampaign?(campaignName: string, appVersion?: string, rules?: unknown): void;
  /** A message that could not be taken in, dropped: for the log. */
  warn?(message: string): void;
  open?: (url: string, origin: string) => LanSocket;
  /** Tests replace the timers' clock. */
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

export class LanClient {
  private socket: LanSocket | null = null;
  private timer: unknown = null;
  private started = false;
  private attempt = 0;
  private token: string | undefined;
  /** What the table gave with the last list, said again on a reconnect (audit msg-gm#4). */
  private talkResume: string | undefined;
  /** The table said it is closed, or is up with another campaign: ask again slowly. */
  private waiting: 'stopped' | 'otherCampaign' | 'gmUpdate' | 'playerUpdate' | null = null;
  private ready = false;

  constructor(private readonly opts: LanClientOptions) {
    this.token = opts.token;
  }

  /** Opens the link and keeps it open, retrying with backoff, until `stop`. */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.connect();
  }

  /** Closes the link for good. */
  stop(): void {
    this.started = false;
    (this.opts.clearTimer ?? clearTimeout)(this.timer as NodeJS.Timeout);
    this.timer = null;
    this.ready = false;
    const socket = this.socket;
    this.socket = null;
    socket?.close();
  }

  /**
   * Sends a request; dropped until the table has named this campaign and been greeted. Says
   * whether it went.
   */
  send(msg: ClientMessage): boolean {
    if (!this.ready || !this.socket) return false;
    this.socket.send(JSON.stringify(msg));
    return true;
  }

  private connect(): void {
    const { endpoint } = this.opts;
    const origin = tableUrl(endpoint.host, endpoint.port);
    const socket = (this.opts.open ?? openSocket)(`${origin.replace(/^http/, 'ws')}/ws`, origin);
    this.socket = socket;
    this.ready = false;
    socket.onOpen(() => {
      if (this.socket !== socket) return;
      // A `.local` name is resolved by the system: hold it to the same rule as a typed address.
      const remote = socket.remoteAddress();
      if (remote !== undefined && !isPrivateAddress(remote)) {
        this.opts.onLink('refused');
        this.stop();
        return;
      }
      this.attempt = 0;
    });
    socket.onMessage((text) => {
      if (this.socket !== socket) return;
      // Whatever a message holds, it is dropped rather than thrown out of the socket's listener,
      // where nothing in main would catch it.
      try {
        this.take(socket, text);
      } catch (err) {
        this.opts.warn?.(`a message from the table was dropped: ${errorMessage(err)}`);
      }
    });
    socket.onClose((why) => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.ready = false;
      if (!this.started) return;
      if (why === 'tooLarge') {
        this.opts.warn?.(
          `the table sent a message over ${MAX_MESSAGE_BYTES / 1024 / 1024} MiB; dropped the link`,
        );
      }
      this.opts.onLink(why ?? this.waiting ?? 'reconnecting');
      this.attempt += 1;
      // An update takes a while, and so does the GM changing what is too large to send: look
      // again less often until then.
      const delay =
        why === 'tooLarge' || this.waiting === 'gmUpdate' || this.waiting === 'playerUpdate'
          ? 30_000
          : this.waiting
            ? 5000
            : Math.min(5000, 500 * 2 ** Math.min(this.attempt, 4));
      this.timer = (this.opts.setTimer ?? setTimeout)(() => this.connect(), delay);
    });
  }

  /** What of the table's messages was not read as it stood: each logged once, at most 50. */
  private readonly droppedSeen = new Set<string>();

  private dropped(what: string): void {
    if (this.droppedSeen.has(what) || this.droppedSeen.size >= 50) return;
    this.droppedSeen.add(what);
    this.opts.warn?.(`from the table, not read as sent: ${what}`);
  }

  /** One message from the table, read and passed on, or dropped. */
  private take(socket: LanSocket, text: string): void {
    let parsed: ServerMessage;
    try {
      parsed = JSON.parse(text) as ServerMessage;
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') return;
    const msg = checked(parsed, (what) => this.dropped(what));
    if (!msg) return;
    if (msg.type === 'campaign') {
      if (msg.campaignId !== this.opts.campaignId) {
        // The GM's table is up with another campaign: say nothing to it, and look again later.
        this.waiting = 'otherCampaign';
        socket.close();
        return;
      }
      // Another protocol (ADR 0076): say nothing to it either, and say who has to update.
      const update = whoMustUpdate(msg.protocol);
      if (update) {
        this.waiting = update === 'gm' ? 'gmUpdate' : 'playerUpdate';
        this.opts.onCampaign?.(msg.campaignName, cleanAppVersion(msg.appVersion));
        socket.close();
        return;
      }
      this.waiting = null;
      this.ready = true;
      socket.send(
        JSON.stringify({
          type: 'hello',
          ...(this.token ? { token: this.token } : {}),
          ...(this.opts.appVersion ? { app: this.opts.appVersion } : {}),
          accepts: [...MESSAGE_ATTACHMENT_KINDS],
          ...(this.talkResume ? { talkResume: this.talkResume } : {}),
        }),
      );
      this.opts.onLink('open');
      this.opts.onCampaign?.(msg.campaignName, cleanAppVersion(msg.appVersion), msg.rules);
    } else if (!this.ready) {
      return;
    } else if (msg.type === 'token') {
      if (msg.campaignId !== this.opts.campaignId) return;
      this.token = msg.token;
      this.opts.onToken(msg.token);
    } else if (msg.type === 'closed') {
      this.waiting = 'stopped';
    } else if (msg.type === 'conversations' || msg.type === 'conversationsResume') {
      this.talkResume = msg.resume;
    }
    this.opts.onMessage(msg);
  }
}
