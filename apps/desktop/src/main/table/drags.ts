import {
  controller,
  DragLocks,
  dropProblem,
  movementLocked,
  PREVIEWS_PER_SECOND,
  snapToCell,
  type TableToken,
} from '@trifold/rules';
import type { ServerMessage, TableSnapshot, TableTokenEvent } from '@trifold/api';
import type { Logger } from '../log';
import type { Client } from './client';
import type { PlayersStore } from './players';

/**
 * Players moving their tokens (docs/PLAYER-CONNECTOR.md, "Moving tokens"): who holds which drag,
 * the checks a grab and a drop pass, and what the console is told. A drag is a lock on a token
 * (`DragLocks`); every way a lock ends without a move tells the console `previewEnd`, so no move
 * ghost or ruler stays on the DM's map.
 */

/** What the drags need of the hub. */
export interface TokenDragsHost {
  snapshot(): TableSnapshot | null;
  players(): PlayersStore | null;
  send(client: Client, msg: ServerMessage): void;
  /** The open pages of a device. */
  clientsOf(deviceId: string): Client[];
  /** The name a page's device carries, or "A player". */
  labelOf(client: Client): string;
  onToken(event: TableTokenEvent): void;
  /** Phones see who is dragging what: send them the state again soon. */
  scheduleBroadcast(): void;
  logger: Logger;
}

export class TokenDrags {
  private locks = new DragLocks();
  /** When each token's last preview went to the console, for PREVIEWS_PER_SECOND. */
  private lastPreview = new Map<string, number>();

  constructor(private readonly host: TokenDragsHost) {}

  /** The table stopped: no drag is left, and nobody is there to be told. */
  clear(): void {
    this.locks.clear();
    this.lastPreview.clear();
  }

  /** Who is dragging which token now, for the phones' view. */
  active(): Map<string, { deviceId: string; label: string }> {
    const out = new Map<string, { deviceId: string; label: string }>();
    const devices = this.host.players()?.devices;
    for (const [tokenId, deviceId] of this.locks.active(Date.now())) {
      const label = devices?.find((d) => d.deviceId === deviceId)?.label;
      out.set(tokenId, { deviceId, label: label || 'Another player' });
    }
    return out;
  }

  /** Ends a drag without moving the token, telling its phone why and the console to forget it. */
  private end(tokenId: string, deviceId: string, reason: string): void {
    const { host } = this;
    for (const c of host.clientsOf(deviceId)) host.send(c, { type: 'dragEnded', tokenId, reason });
    this.lastPreview.delete(tokenId);
    host.onToken({ kind: 'previewEnd', tokenId });
    host.scheduleBroadcast();
  }

  /** The token a device may drag, or why not. */
  private movable(client: Client, tokenId: string): { token: TableToken } | { problem: string } {
    const snapshot = this.host.snapshot();
    const scene = snapshot?.scene;
    const token = scene?.tokens.find((t) => t.id === tokenId);
    const ref = token?.creature;
    const creature = ref
      ? snapshot?.creatures.find((c) => c.kind === ref.kind && c.id === ref.id)
      : undefined;
    if (!scene || !token || !creature) return { problem: 'That token isn’t on the map.' };
    const owner = controller(creature);
    const players = this.host.players();
    const held = players?.claimOf(owner.kind, owner.id);
    if (!held || held.deviceId !== client.deviceId) return { problem: 'That token isn’t yours.' };
    if (token.hidden) return { problem: 'That token is hidden.' };
    if (movementLocked(players!.movement, owner.kind, owner.id)) {
      return { problem: 'Movement locked by the DM.' };
    }
    return { token };
  }

  grab(client: Client, tokenId: string): void {
    const { host } = this;
    const ok = this.movable(client, tokenId);
    if ('problem' in ok) {
      return host.send(client, { type: 'dragEnded', tokenId, reason: ok.problem });
    }
    if (!this.locks.grant(tokenId, client.deviceId!, Date.now())) {
      return host.send(client, {
        type: 'dragEnded',
        tokenId,
        reason: 'Someone else is moving it.',
      });
    }
    host.send(client, { type: 'grabbed', tokenId });
    host.scheduleBroadcast();
  }

  preview(
    client: Client,
    tokenId: string,
    x: number,
    y: number,
    from?: { x: number; y: number },
  ): void {
    const now = Date.now();
    if (!client.deviceId || !this.locks.refresh(tokenId, client.deviceId, now)) return;
    const last = this.lastPreview.get(tokenId) ?? 0;
    if (now - last < 1000 / PREVIEWS_PER_SECOND) return;
    this.lastPreview.set(tokenId, now);
    this.host.onToken({
      kind: 'preview',
      tokenId,
      x,
      y,
      deviceLabel: this.host.labelOf(client),
      ...(from ? { from } : {}),
    });
  }

  drop(
    client: Client,
    tokenId: string,
    to: { x: number; y: number },
    from: { x: number; y: number },
  ): void {
    const { host } = this;
    const deviceId = client.deviceId;
    if (!deviceId) return;
    // A lock that lapsed while the phone slept or reconnected is taken back here, so a planned
    // move still lands; only another device's drag refuses it.
    if (!this.locks.grant(tokenId, deviceId, Date.now())) {
      return host.send(client, {
        type: 'dragEnded',
        tokenId,
        reason: 'Someone else is moving it.',
      });
    }
    this.locks.release(tokenId);
    const ok = this.movable(client, tokenId);
    const scene = host.snapshot()?.scene;
    const target = snapToCell(to);
    const problem =
      'problem' in ok ? ok.problem : scene ? dropProblem(scene, ok.token, target, from) : 'No map.';
    if (problem) {
      host.logger.info(`table server: refused a drop of ${tokenId} (${problem})`);
      return this.end(tokenId, deviceId, problem);
    }
    this.lastPreview.delete(tokenId);
    host.onToken({
      kind: 'move',
      tokenId,
      x: target.x,
      y: target.y,
      deviceLabel: host.labelOf(client),
    });
    host.scheduleBroadcast();
  }

  /**
   * The phone's heartbeat while a move waits for Done. A lock that lapsed (the phone slept, or
   * its page reconnected) is granted again when the token is still free and still theirs.
   */
  hold(client: Client, tokenId: string): void {
    const deviceId = client.deviceId;
    if (!deviceId) return;
    const now = Date.now();
    if (this.locks.refresh(tokenId, deviceId, now)) return;
    if (this.locks.holder(tokenId, now)) return;
    if ('problem' in this.movable(client, tokenId)) return;
    if (this.locks.grant(tokenId, deviceId, now)) this.host.scheduleBroadcast();
  }

  letGo(client: Client, tokenId: string): void {
    if (!client.deviceId || this.locks.holder(tokenId, Date.now()) !== client.deviceId) return;
    this.locks.release(tokenId);
    this.lastPreview.delete(tokenId);
    this.host.onToken({ kind: 'previewEnd', tokenId });
    this.host.scheduleBroadcast();
  }

  /** Lapsed locks are dropped, on a timer. */
  sweep(): void {
    // The phone is not told: its plan stays, and its next hold or Done takes the lock back.
    for (const { tokenId } of this.locks.sweep(Date.now())) {
      this.lastPreview.delete(tokenId);
      this.host.onToken({ kind: 'previewEnd', tokenId });
      this.host.scheduleBroadcast();
    }
  }

  /** The DM grabbed a token: a player's drag on it ends at once (DM priority). */
  dmGrab(tokenId: string): void {
    const holder = this.locks.release(tokenId);
    if (!holder) return;
    const token = this.host.snapshot()?.scene?.tokens.find((t) => t.id === tokenId);
    this.end(tokenId, holder, `The DM moved ${token?.label ?? 'it'}.`);
  }

  /** The DM locked movement: drags already going on for what is locked stop with it. */
  endLocked(): void {
    const snapshot = this.host.snapshot();
    const players = this.host.players();
    if (!players) return;
    for (const [tokenId, deviceId] of this.locks.active(Date.now())) {
      const ref = snapshot?.scene?.tokens.find((t) => t.id === tokenId)?.creature;
      const found = ref
        ? snapshot?.creatures.find((x) => x.kind === ref.kind && x.id === ref.id)
        : undefined;
      const c = found ? controller(found) : null;
      if (c && movementLocked(players.movement, c.kind, c.id)) {
        this.locks.release(tokenId);
        this.end(tokenId, deviceId, 'Movement locked by the DM.');
      }
    }
  }

  /**
   * Ends every drag a device holds and tells the console, so no move ghost or ruler stays on the
   * map after the lock is gone: whenever a device loses a creature or its last page.
   */
  endOf(deviceId: string): void {
    for (const tokenId of this.locks.releaseDevice(deviceId)) {
      this.lastPreview.delete(tokenId);
      this.host.onToken({ kind: 'previewEnd', tokenId });
    }
  }

  /** Ends every drag there is: the DM released every claim. */
  endAll(): void {
    for (const deviceId of new Set(this.locks.active(Date.now()).values())) this.endOf(deviceId);
    this.locks.clear();
  }
}
