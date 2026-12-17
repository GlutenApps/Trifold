import type { WebSocket } from 'ws';

/** One open page of the player client, as the table server keeps it. */
export interface Client {
  socket: WebSocket;
  deviceId: string | null;
  alive: boolean;
  /** The last state sent, so an unchanged view is not sent again. */
  last: string;
  /** Messages in the current second, for the rate limit. */
  window: { start: number; count: number };
  /** When this browser last shared a sheet (ADR 0078), for SHEET_SHARE_MS. */
  sheetSharedAt: number;
  /** When this browser last sent homebrew (ADR 0086), for HOMEBREW_OFFER_MS. */
  homebrewSentAt?: number;
  /** The Trifold version the page said it is (`hello.app`, ADR 0076), for the log. */
  app?: string;
  /** The attachment kinds the page said it shows (`hello.accepts`); unsaid, the kinds before it. */
  accepts?: ReadonlySet<string>;
  /** The last list's `resume` the page said in its hello, used for its first list only. */
  talkResume?: string;
  /** The page asked for a `tick` with each heartbeat (audit msg-player#4). */
  ticks?: boolean;
  /** When this browser was last told a message was too large to send it, for HELD_BACK_MS. */
  heldBackAt?: number;
  /** A view was not sent while the socket was behind (audit msg-gm#7): the newest goes when it drains. */
  stateBehind?: boolean;
  /** Since when the socket has been behind, for BEHIND_CLOSE_MS. */
  behindSince?: number;
  /** Lines logged about this page in the current minute, for LOG_LINES_PER_MINUTE. */
  logged?: { start: number; count: number };
}

/** Whether a page's socket can still be written to. */
export function isOpen(client: Client): boolean {
  return client.socket.readyState === client.socket.OPEN;
}

/** What a device is called on the GM's side when it has no name of its own. */
export const DEVICE_LABEL_FALLBACK = 'A player';
