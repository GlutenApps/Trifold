import { afterEach, describe, expect, it } from 'vitest';
import { WebSocketServer, type WebSocket } from 'ws';
import { openSocket } from './lanClient';

let server: WebSocketServer | null = null;

afterEach(async () => {
  for (const s of server?.clients ?? []) s.terminate();
  await new Promise<void>((done) => (server ? server.close(() => done()) : done()));
  server = null;
});

/** A table on this machine that sends nothing once a page connects, and keeps its socket. */
async function quietTable(): Promise<{ port: number; sockets: WebSocket[] }> {
  const sockets: WebSocket[] = [];
  server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  server.on('connection', (s) => sockets.push(s));
  await new Promise<void>((done) => server!.once('listening', () => done()));
  return { port: (server.address() as { port: number }).port, sockets };
}

describe('the link to a table that went quiet (audit msg-player#4)', () => {
  it('is dropped after the table says nothing for a while, so the player reconnects', async () => {
    const { port } = await quietTable();
    const origin = `http://127.0.0.1:${port}`;
    const socket = openSocket(`ws://127.0.0.1:${port}/ws`, origin, 150);
    const closed = new Promise<number>((done) => socket.onClose(() => done(Date.now())));
    const opened = await new Promise<number>((done) => socket.onOpen(() => done(Date.now())));
    expect((await closed) - opened).toBeGreaterThanOrEqual(140);
  });

  it('stays open while the table pings', async () => {
    const { port, sockets } = await quietTable();
    const socket = openSocket(`ws://127.0.0.1:${port}/ws`, `http://127.0.0.1:${port}`, 150);
    let closed = false;
    socket.onClose(() => (closed = true));
    await new Promise<void>((done) => socket.onOpen(() => done()));
    for (let i = 0; i < 6; i++) {
      sockets[0]?.ping();
      await new Promise((r) => setTimeout(r, 60));
    }
    expect(closed).toBe(false);
    socket.close();
  });
});
