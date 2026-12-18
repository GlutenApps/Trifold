import { describe, expect, it, vi } from 'vitest';
import type { ServerMessage } from '@trifold/api';
import { PICTURE_BUDGET_BYTES, PICTURE_BUDGET_MS, PICTURE_BYTES } from '@trifold/rules';
import { CONVERSATION_SCHEMA_VERSION, type Conversation, type Message } from '@trifold/schema';
import type { TalkChange } from '../messages/conversations';
import type { TalkService } from '../messages/service';
import type { Client } from './client';
import { TableTalk, type TableTalkHost } from './talk';

const message = (id: string, text: string): Message =>
  ({ id, at: '2026-12-14T09:00:00.000Z', from: 'gm', text }) as Message;

const direct = (messages: Message[]): Conversation =>
  ({
    schemaVersion: CONVERSATION_SCHEMA_VERSION,
    id: 'd1',
    kind: 'direct',
    members: ['pc1'],
    startedBy: 'gm',
    createdAt: '2026-12-14T08:00:00.000Z',
    messages,
    read: {},
  }) as Conversation;

describe('TableTalk sending a page its conversations (ADR 0103)', () => {
  it('sends a message kept while the list was read after the list, not before it', async () => {
    let listen: (campaignId: string, change: TalkChange) => void = () => undefined;
    let answer: (list: Conversation[]) => void = () => undefined;
    const talk = {
      listen: (l: typeof listen) => {
        listen = l;
        return () => undefined;
      },
      // The campaign's store, read when the list is: it answers when the test says.
      of: () =>
        new Promise((done) => {
          answer = (list) => done({ list: () => list, epoch: 'e1', revOf: () => 0 });
        }),
    } as unknown as TalkService;
    const sent: ServerMessage[] = [];
    const client = { deviceId: 'dev1' } as Client;
    const host = {
      talk,
      campaignId: () => 'c1',
      clients: () => [client],
      held: () => ['pc1'],
      party: () => [{ id: 'pc1', name: 'Pip' }],
      characterOf: () => undefined,
      send: (_c: Client, msg: ServerMessage) => sent.push(msg),
      reject: vi.fn(),
      labelOf: () => 'Pip’s phone',
      pictures: { keep: vi.fn(), forget: vi.fn() },
      tableRoll: () => undefined,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    } as unknown as TableTalkHost;
    const table = new TableTalk(host);

    // The page connects; its list is being read when the GM's message is kept.
    table.sync(client);
    const kept = message('02', 'Psst.');
    listen('c1', { kind: 'message', conversation: direct([kept]), message: kept });
    expect(sent).toEqual([]);
    answer([direct([message('01', 'Hello.')])]);
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent.map((m) => m.type)).toEqual(['conversations', 'messageNew']);

    // Once the list has gone, changes go at once.
    const next = message('03', 'Again.');
    listen('c1', { kind: 'message', conversation: direct([next]), message: next });
    expect(sent.at(-1)).toMatchObject({ type: 'messageNew', message: { id: '03' } });
    table.dispose();
  });
});

describe('TableTalk holding what players send to a size (audit msg-gm#11)', () => {
  it('takes a device’s pictures up to its budget for the hour, then refuses them', async () => {
    vi.useFakeTimers();
    try {
      const sendToStore = vi.fn(async () => ({}));
      const talk = { listen: () => () => undefined, send: sendToStore } as unknown as TalkService;
      const client = { deviceId: 'dev1' } as Client;
      const reject = vi.fn();
      const host = {
        talk,
        campaignId: () => 'c1',
        clients: () => [client],
        held: () => ['pc1'],
        party: () => [{ id: 'pc1', name: 'Pip' }],
        characterOf: () => undefined,
        send: vi.fn(),
        reject,
        labelOf: () => 'Pip’s phone',
        pictures: { keep: vi.fn(async () => 'messages/pictures/x.png'), forget: vi.fn() },
        tableRoll: () => undefined,
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      } as unknown as TableTalkHost;
      const table = new TableTalk(host);
      // A PNG just under a message picture's limit.
      const png = Buffer.alloc(PICTURE_BYTES - 1024);
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
      const fits = Math.floor(PICTURE_BUDGET_BYTES / png.length);
      const send = () =>
        table.receive(client, {
          type: 'messageSend',
          as: 'pc1',
          text: '',
          picture: { type: 'image/png', data: png.toString('base64') },
        });
      for (let i = 0; i < fits; i++) {
        // One a second and a bit, under the ten-in-ten-seconds limit.
        vi.advanceTimersByTime(1100);
        await send();
      }
      expect(sendToStore).toHaveBeenCalledTimes(fits);
      expect(reject).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1100);
      await send();
      expect(reject).toHaveBeenLastCalledWith(
        client,
        'That is a lot of pictures for now. Send more in a while.',
        undefined,
      );
      // An hour on, the budget is there again.
      vi.advanceTimersByTime(PICTURE_BUDGET_MS);
      await send();
      expect(sendToStore).toHaveBeenCalledTimes(fits + 1);
      table.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('TableTalk saying what failed (audit msg-gm#14)', () => {
  it('tells a page its read mark was not kept, not that a message was', async () => {
    const talk = {
      listen: () => () => undefined,
      read: vi.fn(async () => {
        throw new Error('disk full');
      }),
    } as unknown as TalkService;
    const client = { deviceId: 'dev1' } as Client;
    const reject = vi.fn();
    const warn = vi.fn();
    const host = {
      talk,
      campaignId: () => 'c1',
      clients: () => [client],
      held: () => ['pc1'],
      party: () => [{ id: 'pc1', name: 'Pip' }],
      send: vi.fn(),
      reject,
      logger: { info: vi.fn(), warn, error: vi.fn() },
    } as unknown as TableTalkHost;
    const table = new TableTalk(host);
    await table.receive(client, {
      type: 'messageRead',
      as: 'pc1',
      conversationId: 'd1',
      upTo: '01',
    });
    expect(reject).toHaveBeenCalledWith(
      client,
      'Could not mark the conversation read. It will be tried again when you next open it.',
      undefined,
    );
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('messageRead'));
    table.dispose();
  });
});

describe('TableTalk keeping a device’s sends in order (audit msg-gm#10)', () => {
  it('keeps text sent after a picture below it, though the picture took longer', async () => {
    const kept: string[] = [];
    const talk = {
      listen: () => () => undefined,
      send: vi.fn(async (_c: string, input: { text: string }) => {
        kept.push(input.text);
        return {};
      }),
    } as unknown as TalkService;
    let copied: () => void = () => undefined;
    const client = { deviceId: 'dev1' } as Client;
    const host = {
      talk,
      campaignId: () => 'c1',
      clients: () => [client],
      held: () => ['pc1'],
      party: () => [{ id: 'pc1', name: 'Pip' }],
      send: vi.fn(),
      reject: vi.fn(),
      labelOf: () => 'Pip’s phone',
      // The picture is written slowly: it is kept when the test says.
      pictures: {
        keep: () =>
          new Promise((done) => {
            copied = () => done('messages/pictures/x.png');
          }),
        forget: vi.fn(),
      },
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    } as unknown as TableTalkHost;
    const table = new TableTalk(host);
    const png = Buffer.alloc(2048);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
    const picture = table.receive(client, {
      type: 'messageSend',
      as: 'pc1',
      text: 'Look',
      picture: { type: 'image/png', data: png.toString('base64') },
    });
    const text = table.receive(client, { type: 'messageSend', as: 'pc1', text: 'at this' });
    await vi.waitFor(() => expect(copied).not.toBe(undefined));
    await new Promise((r) => setTimeout(r, 10));
    expect(kept).toEqual([]);
    copied();
    await Promise.all([picture, text]);
    expect(kept).toEqual(['Look', 'at this']);
    table.dispose();
  });
});

describe('TableTalk pacing read marks (audit msg-gm#15)', () => {
  it('keeps one a second for a device and conversation, and the latest of those between', async () => {
    vi.useFakeTimers();
    try {
      const read = vi.fn(async () => undefined);
      const talk = { listen: () => () => undefined, read } as unknown as TalkService;
      const client = { deviceId: 'dev1' } as Client;
      const host = {
        talk,
        campaignId: () => 'c1',
        clients: () => [client],
        held: () => ['pc1'],
        party: () => [{ id: 'pc1', name: 'Pip' }],
        send: vi.fn(),
        reject: vi.fn(),
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      } as unknown as TableTalkHost;
      const table = new TableTalk(host);
      const mark = (upTo: string, conversationId = 'd1') =>
        table.receive(client, { type: 'messageRead', as: 'pc1', conversationId, upTo });
      await mark('01');
      await mark('02');
      await mark('03');
      // Another conversation is not held up by this one.
      await mark('01', 'd2');
      expect(read.mock.calls).toEqual([
        ['c1', 'd1', 'pc1', '01'],
        ['c1', 'd2', 'pc1', '01'],
      ]);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(read.mock.calls.at(-1)).toEqual(['c1', 'd1', 'pc1', '03']);
      expect(read).toHaveBeenCalledTimes(3);
      table.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops, without an error, a paced mark whose character was let go in the meantime', async () => {
    vi.useFakeTimers();
    try {
      const read = vi.fn(async () => undefined);
      const reject = vi.fn();
      const talk = { listen: () => () => undefined, read } as unknown as TalkService;
      const client = { deviceId: 'dev1' } as Client;
      let held = ['pc1'];
      const host = {
        talk,
        campaignId: () => 'c1',
        clients: () => [client],
        held: () => held,
        party: () => [{ id: 'pc1', name: 'Pip' }],
        send: vi.fn(),
        reject,
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      } as unknown as TableTalkHost;
      const table = new TableTalk(host);
      const mark = (upTo: string) =>
        table.receive(client, { type: 'messageRead', as: 'pc1', conversationId: 'd1', upTo });
      await mark('01');
      await mark('02');
      // Switch character: the device holds nothing when the waiting mark comes due.
      held = [];
      await vi.advanceTimersByTimeAsync(1_000);
      expect(read.mock.calls).toEqual([['c1', 'd1', 'pc1', '01']]);
      expect(reject).not.toHaveBeenCalled();
      // A send as a character it does not hold is still refused.
      await table.receive(client, { type: 'messageSend', as: 'pc1', text: 'Hi' });
      expect(reject).toHaveBeenCalledWith(client, 'You no longer hold that character.', undefined);
      table.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
