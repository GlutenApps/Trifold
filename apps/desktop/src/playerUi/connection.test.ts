import { MESSAGE_ATTACHMENT_KINDS } from '@trifold/schema';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMessage, ClientView, ServerMessage } from '@trifold/api';
import {
  createWebSocketClient,
  TABLE_SILENT_MS,
  removeCompanion,
  SEND_ANSWER_MS,
  sendIntent,
  sendSummon,
  useConnection,
  useReleasedUndo,
  type Connection,
  type TableClient,
  type TableClientHandlers,
  type ConfirmedMessage,
} from './connection';

const view: ClientView = {
  campaignName: 'Greyford',
  live: true,
  mine: [],
  picker: [],
  map: null,
  reclaimMode: 'open',
};

/** A transport the test drives by hand. */
function fakeClient() {
  let handlers: TableClientHandlers | null = null;
  const sent: ClientMessage[] = [];
  const stop = vi.fn();
  const client: TableClient = {
    start(h) {
      handlers = h;
      return stop;
    },
    send: (msg) => void sent.push(msg),
  };
  return {
    client,
    sent,
    stop,
    link: (link: Parameters<TableClientHandlers['onLink']>[0]) => act(() => handlers!.onLink(link)),
    message: (msg: ServerMessage) => act(() => handlers!.onMessage(msg)),
  };
}

describe('useConnection', () => {
  it('shows what any transport delivers and sends through it', () => {
    const fake = fakeClient();
    const { result, unmount } = renderHook(() => useConnection(fake.client));
    expect(result.current.link).toBe('connecting');

    fake.link('open');
    fake.message({ type: 'state', ...view });
    expect(result.current.link).toBe('open');
    expect(result.current.view).toEqual(view);

    fake.message({ type: 'waiting', creatureName: 'Brannoc' });
    expect(result.current.waiting).toBe('Brannoc');
    fake.message({ type: 'error', message: 'The GM kept Brannoc where it is.' });
    expect(result.current.waiting).toBeNull();
    expect(result.current.error).toBe('The GM kept Brannoc where it is.');

    fake.message({ type: 'dragEnded', tokenId: 't1', reason: 'Movement locked by the GM.' });
    fake.message({ type: 'dragEnded', tokenId: 't1', reason: 'Movement locked by the GM.' });
    expect(result.current.dragEnded).toEqual({ tokenId: 't1', n: 2 });

    fake.message({ type: 'closed' });
    expect(result.current.link).toBe('stopped');

    result.current.send({ type: 'switch' });
    expect(fake.sent).toEqual([{ type: 'switch' }]);

    unmount();
    expect(fake.stop).toHaveBeenCalledOnce();
  });

  it('keeps waiting while what is held stays, and stops when a creature is newly held (ADR 0091)', () => {
    const fake = fakeClient();
    const { result } = renderHook(() => useConnection(fake.client));
    const pc = (id: string) => ({ kind: 'pc', id, name: id }) as ClientView['mine'][number];
    fake.link('open');
    fake.message({ type: 'state', ...view, mine: [pc('p1')] });
    fake.message({ type: 'waiting', creatureName: 'Wren' });
    fake.message({ type: 'state', ...view, mine: [pc('p1')] });
    expect(result.current.waiting).toBe('Wren');
    fake.message({ type: 'state', ...view, mine: [pc('p1'), pc('p2')] });
    expect(result.current.waiting).toBeNull();
  });

  it('stops waiting when the link drops, as the table forgets the request then', () => {
    const fake = fakeClient();
    const { result } = renderHook(() => useConnection(fake.client));
    fake.link('open');
    fake.message({ type: 'waiting', creatureName: 'Wren' });
    fake.link('reconnecting');
    expect(result.current.waiting).toBeNull();

    fake.link('open');
    fake.message({ type: 'waiting', creatureName: 'Wren' });
    fake.message({ type: 'closed' });
    expect(result.current.waiting).toBeNull();
  });

  describe('sendMessage', () => {
    const say = { type: 'messageSend', as: 'p1', text: 'Is the bridge safe?' } as const;
    const settled = (p: Promise<void>) =>
      p.then(
        () => 'sent',
        (err: Error) => `failed: ${err.message}`,
      );
    const table = (confirmsSends: boolean, confirmsAll = false) => {
      const fake = fakeClient();
      const hook = renderHook(() => useConnection(fake.client));
      fake.link('open');
      fake.message({
        type: 'campaign',
        campaignId: 'c1',
        campaignName: 'Greyford',
        now: Date.now(),
        confirmsSends,
        confirmsAll,
      });
      return { fake, conn: () => hook.result.current };
    };
    const lastId = (fake: ReturnType<typeof fakeClient>) =>
      (fake.sent.at(-1) as { clientId?: string }).clientId;

    it('settles when the table keeps it, by its name', async () => {
      const { fake, conn } = table(true);
      const sent = settled(conn().sendMessage(say));
      const id = lastId(fake);
      expect(id).toEqual(expect.any(String));
      fake.message({ type: 'messageSent', clientId: id! });
      expect(await sent).toBe('sent');
    });

    it('fails when the table refuses it by name, and only that one', async () => {
      const { fake, conn } = table(true);
      const first = settled(conn().sendMessage(say));
      const firstId = lastId(fake);
      const second = settled(conn().sendMessage(say));
      fake.message({
        type: 'error',
        message: 'Your message was not kept. Try again.',
        clientId: firstId,
      });
      // Another refusal, of something else, does not touch the second send.
      fake.message({ type: 'error', message: 'Movement locked by the GM.' });
      fake.message({ type: 'messageSent', clientId: lastId(fake)! });
      expect(await first).toBe('failed: Your message was not kept. Try again.');
      expect(await second).toBe('sent');
    });

    it('fails when the link drops before the answer, or is down when it is sent', async () => {
      const { fake, conn } = table(true);
      const sent = settled(conn().sendMessage(say));
      fake.link('reconnecting');
      expect(await sent).toBe('failed: The link to the table dropped.');
      expect(await settled(conn().sendMessage(say))).toBe('failed: Not connected to the table.');
    });

    it('fails when no answer comes in time, and keeps a name it is given', async () => {
      vi.useFakeTimers();
      try {
        const { fake, conn } = table(true);
        const sent = settled(conn().sendMessage({ ...say, clientId: 'mine' }));
        expect(lastId(fake)).toBe('mine');
        vi.advanceTimersByTime(SEND_ANSWER_MS - 1);
        fake.message({ type: 'messageSent', clientId: 'other' });
        vi.advanceTimersByTime(1);
        expect(await sent).toBe('failed: No answer from the table. Try again.');
        // A late answer changes nothing.
        expect(() => fake.message({ type: 'messageSent', clientId: 'mine' })).not.toThrow();
      } finally {
        vi.useRealTimers();
      }
    });

    it('waits for a group started, as for a message, with a table that confirms all (msg-player#9)', async () => {
      const start: ConfirmedMessage = {
        type: 'conversationStart',
        as: 'p1',
        members: ['p2'],
        text: 'Rooftop?',
      };
      const { fake, conn } = table(true, true);
      const started = settled(conn().sendMessage(start));
      fake.message({
        type: 'error',
        message: 'That character is not in this campaign.',
        clientId: lastId(fake),
      });
      expect(await started).toBe('failed: That character is not in this campaign.');
      // A table that confirms messages only: a group start settles at once, naming nothing.
      const older = table(true, false);
      expect(await settled(older.conn().sendMessage(start))).toBe('sent');
      expect(older.fake.sent.at(-1)).toEqual(start);
    });

    it('settles at once, naming nothing, with an older table', async () => {
      const { fake, conn } = table(false);
      expect(await settled(conn().sendMessage(say))).toBe('sent');
      expect(fake.sent.at(-1)).toEqual(say);
    });
  });

  it('stops waiting on Cancel, which the table does not answer', () => {
    const fake = fakeClient();
    const { result } = renderHook(() => useConnection(fake.client));
    fake.link('open');
    fake.message({ type: 'waiting', creatureName: 'Wren' });
    act(() => result.current.send({ type: 'cancel' }));
    expect(result.current.waiting).toBeNull();
    expect(fake.sent).toEqual([{ type: 'cancel' }]);
  });
});

describe('messages (ADR 0103)', () => {
  const conversation = {
    id: 'c1',
    kind: 'direct' as const,
    members: ['brannoc'],
    startedBy: 'gm',
    createdAt: '2026-12-13T09:00:00.000Z',
    messages: [{ id: '01', at: '2026-12-13T09:00:01.000Z', from: 'gm', text: 'Hi' }],
    more: false,
    read: {},
  };

  it('says whether the table keeps messages, and keeps what it sends of them', () => {
    const fake = fakeClient();
    const { result } = renderHook(() => useConnection(fake.client));
    expect(result.current.messages).toBe(false);
    fake.message({
      type: 'campaign',
      campaignId: 'c',
      campaignName: 'Greyford',
      now: Date.now(),
      protocol: 1,
      messages: true,
    } as ServerMessage);
    expect(result.current.messages).toBe(true);
    // A kept copy shows until the table's own list comes, and never over it.
    act(() => result.current.seedTalk({ party: [], list: [{ ...conversation, id: 'kept' }] }));
    expect(result.current.talk?.list.map((c) => c.id)).toEqual(['kept']);
    fake.message({
      type: 'conversations',
      party: [{ id: 'brannoc', name: 'Brannoc' }],
      list: [conversation],
    });
    act(() => result.current.seedTalk({ party: [], list: [] }));
    expect(result.current.talk?.list.map((c) => c.id)).toEqual(['c1']);
    fake.message({
      type: 'messageNew',
      conversationId: 'c1',
      message: { id: '02', at: '2026-12-13T09:00:02.000Z', from: 'brannoc', text: 'Yes?' },
    });
    expect(result.current.talk?.list[0]!.messages.map((m) => m.id)).toEqual(['01', '02']);
  });

  it('marks a conversation read at once and tells the table', () => {
    const fake = fakeClient();
    const { result } = renderHook(() => useConnection(fake.client));
    fake.message({ type: 'conversations', party: [], list: [conversation] });
    act(() => result.current.markRead('c1', 'brannoc', '01'));
    expect(result.current.talk?.list[0]!.read).toEqual({ brannoc: '01' });
    expect(fake.sent).toEqual([
      { type: 'messageRead', as: 'brannoc', conversationId: 'c1', upTo: '01' },
    ]);
  });
});

describe('createWebSocketClient', () => {
  class FakeSocket {
    static OPEN = 1;
    static last: FakeSocket | null = null;
    readyState = 1;
    sent: string[] = [];
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    constructor(public url: string) {
      FakeSocket.last = this;
    }
    send(text: string) {
      this.sent.push(text);
    }
    close() {
      this.readyState = 3;
      this.onclose?.();
    }
    receive(msg: ServerMessage) {
      this.onmessage?.({ data: JSON.stringify(msg) });
    }
  }

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('WebSocket', FakeSocket);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('answers the campaign with its stored token, keeps a new one, and passes every message on', () => {
    const client = createWebSocketClient();
    const links: string[] = [];
    const messages: ServerMessage[] = [];
    const stop = client.start({
      onLink: (l) => links.push(l),
      onMessage: (m) => messages.push(m),
    });
    const socket = FakeSocket.last!;
    expect(socket.url).toBe(`ws://${location.host}/ws`);
    socket.onopen?.();
    expect(links).toEqual(['open']);

    socket.receive({ type: 'campaign', campaignId: 'c1', campaignName: 'Greyford', now: 1 });
    expect(JSON.parse(socket.sent[0]!)).toEqual({
      type: 'hello',
      accepts: [...MESSAGE_ATTACHMENT_KINDS],
      ticks: true,
    });

    socket.receive({ type: 'token', token: 'secret', campaignId: 'c1' });
    expect(localStorage.getItem('trifold:c1')).toBe('secret');
    socket.receive({ type: 'campaign', campaignId: 'c1', campaignName: 'Greyford', now: 2 });
    expect(JSON.parse(socket.sent[1]!)).toEqual({
      type: 'hello',
      token: 'secret',
      accepts: [...MESSAGE_ATTACHMENT_KINDS],
      ticks: true,
    });

    client.send({ type: 'undo' });
    expect(JSON.parse(socket.sent[2]!)).toEqual({ type: 'undo' });
    expect(messages.map((m) => m.type)).toEqual(['campaign', 'token', 'campaign']);

    // Closing for good does not report a lost link or try again.
    stop();
    expect(links).toEqual(['open']);
  });

  it('reports a dropped link as reconnecting, and as stopped once the GM closed the table', () => {
    const client = createWebSocketClient();
    const links: string[] = [];
    const stop = client.start({ onLink: (l) => links.push(l), onMessage: () => undefined });
    FakeSocket.last!.onclose?.();
    expect(links).toEqual(['reconnecting']);
    stop();

    const again = createWebSocketClient();
    const stopAgain = again.start({ onLink: (l) => links.push(l), onMessage: () => undefined });
    FakeSocket.last!.receive({ type: 'closed' });
    FakeSocket.last!.onclose?.();
    expect(links).toEqual(['reconnecting', 'stopped']);
    stopAgain();
  });

  it('lets go of a link to a table that stopped ticking, and tries again (audit msg-player#4)', () => {
    vi.useFakeTimers();
    try {
      const client = createWebSocketClient();
      const links: string[] = [];
      const messages: ServerMessage[] = [];
      const stop = client.start({
        onLink: (l) => links.push(l),
        onMessage: (m) => messages.push(m),
      });
      const first = FakeSocket.last!;
      first.onopen?.();
      first.receive({ type: 'tick' });
      // Ticks are the page's own business.
      expect(messages).toEqual([]);
      vi.advanceTimersByTime(TABLE_SILENT_MS - 5000);
      first.receive({ type: 'tick' });
      vi.advanceTimersByTime(TABLE_SILENT_MS - 5000);
      expect(links).toEqual(['open']);
      // The table falls silent: the link is let go, without waiting for the socket to close.
      vi.advanceTimersByTime(10_000);
      expect(links).toEqual(['open', 'reconnecting']);
      vi.advanceTimersByTime(5000);
      expect(FakeSocket.last).not.toBe(first);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the requests a player sends', () => {
  const sender = () => {
    const sent: ClientMessage[] = [];
    return { sent, conn: { send: (msg: ClientMessage) => void sent.push(msg) } };
  };

  it('sends an intent for the creature it is about', () => {
    const { sent, conn } = sender();
    sendIntent(conn, { kind: 'summon', id: 't9' }, { kind: 'hp', delta: -3 });
    expect(sent).toEqual([
      {
        type: 'intent',
        creatureKind: 'summon',
        creatureId: 't9',
        intent: { kind: 'hp', delta: -3 },
      },
    ]);
  });

  it('sends a summon for its owner, with rounds only when it has some', () => {
    const { sent, conn } = sender();
    const chosen = {
      count: 2,
      initiative: 'own' as const,
      rounds: 0,
      concentration: true,
      persistent: false,
    };
    sendSummon(conn, { kind: 'pc', id: 'p1' }, { key: 'wolf' }, chosen);
    sendSummon(conn, { kind: 'npc', id: 'n1' }, { key: 'wolf' }, { ...chosen, rounds: 10 });
    expect(sent).toEqual([
      {
        type: 'summon',
        ownerKind: 'pc',
        ownerId: 'p1',
        optionKey: 'wolf',
        count: 2,
        initiative: 'own',
        concentration: true,
        persistent: false,
      },
      {
        type: 'summon',
        ownerKind: 'npc',
        ownerId: 'n1',
        optionKey: 'wolf',
        count: 2,
        initiative: 'own',
        rounds: 10,
        concentration: true,
        persistent: false,
      },
    ]);
  });

  it('dismisses a summon and gives an NPC companion back', () => {
    const { sent, conn } = sender();
    removeCompanion(conn, { kind: 'summon', id: 't9' });
    removeCompanion(conn, { kind: 'npc', id: 'n1' });
    expect(sent).toEqual([
      { type: 'dismiss', tokenId: 't9' },
      { type: 'releaseOne', creatureKind: 'npc', creatureId: 'n1' },
    ]);
  });
});

describe('useReleasedUndo', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  type Released = Pick<Connection, 'released' | 'clearReleased' | 'send'>;
  const conn = (released: Connection['released']): Released => ({
    released,
    clearReleased: vi.fn(),
    send: vi.fn(),
  });

  it('has nothing to undo while nothing was released', () => {
    const none = conn(null);
    const { result } = renderHook(() => useReleasedUndo(none));
    expect(result.current.released).toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(none.clearReleased).not.toHaveBeenCalled();
  });

  it('clears what was released when its time is up, not before', () => {
    const gone = conn({ names: ['Brannoc'], until: 6_000 });
    const { result } = renderHook(() => useReleasedUndo(gone));
    expect(result.current.released).toEqual({ names: ['Brannoc'], until: 6_000 });
    vi.advanceTimersByTime(4_999);
    expect(gone.clearReleased).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(gone.clearReleased).toHaveBeenCalledOnce();
  });

  it('clears at once what is already past its time', () => {
    const late = conn({ names: ['Brannoc'], until: 500 });
    renderHook(() => useReleasedUndo(late));
    vi.advanceTimersByTime(0);
    expect(late.clearReleased).toHaveBeenCalledOnce();
  });

  it('does not clear after the page is gone', () => {
    const gone = conn({ names: ['Brannoc'], until: 6_000 });
    const { unmount } = renderHook(() => useReleasedUndo(gone));
    unmount();
    vi.advanceTimersByTime(60_000);
    expect(gone.clearReleased).not.toHaveBeenCalled();
  });

  it('asks the table to undo and takes the offer away', () => {
    const gone = conn({ names: ['Brannoc'], until: 6_000 });
    const { result } = renderHook(() => useReleasedUndo(gone));
    act(() => result.current.undo());
    expect(gone.send).toHaveBeenCalledWith({ type: 'undo' });
    expect(gone.clearReleased).toHaveBeenCalledOnce();
  });
});
