import { describe, expect, it, vi } from 'vitest';
import type { ServerMessage } from '@trifold/api';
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
      list: () => new Promise<Conversation[]>((done) => (answer = done)),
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
