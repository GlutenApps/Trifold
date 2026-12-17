import type { TableConversation } from '@trifold/rules';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMessagesStore } from './messagesStore';

const conversation = (id: string): TableConversation => ({
  id,
  kind: 'direct',
  members: ['brannoc'],
  startedBy: 'gm',
  createdAt: '2026-12-14T09:00:00.000Z',
  messages: [{ id: '01', at: '2026-12-14T09:00:01.000Z', from: 'gm', text: 'Hello' }],
  more: false,
  read: {},
});

/** A promise and the hand that settles it, for an answer that comes later. */
function later<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let messages: Record<string, ReturnType<typeof vi.fn>>;
let before: unknown;

beforeEach(() => {
  messages = {
    list: vi.fn(async () => []),
    send: vi.fn(),
    history: vi.fn(),
  };
  const bridge = window.trifold as unknown as { messages: unknown };
  before = bridge.messages;
  bridge.messages = messages;
  useMessagesStore.setState({
    campaignId: null,
    list: [],
    error: null,
    sharing: null,
    giving: null,
  });
});

afterEach(() => {
  (window.trifold as unknown as { messages: unknown }).messages = before;
});

describe('messagesStore (ADR 0103)', () => {
  it("says when the GM's read mark was not kept (audit msg-gm#14)", async () => {
    messages.read = vi.fn(async () => {
      throw new Error('disk full');
    });
    useMessagesStore.setState({ campaignId: 'c1', list: [conversation('d1')] });
    useMessagesStore.getState().read('d1', '01');
    await vi.waitFor(() =>
      expect(useMessagesStore.getState().error).toBe(
        'Could not mark the conversation read: disk full',
      ),
    );
  });

  it('leaves out an answer that comes after another campaign opened', async () => {
    await useMessagesStore.getState().load('c1');
    const sent = later<TableConversation>();
    messages.send!.mockReturnValueOnce(sent.promise);
    const sending = useMessagesStore.getState().send({ text: 'Hi' });
    await useMessagesStore.getState().load('c2');
    sent.resolve(conversation('d1'));
    await sending;
    expect(useMessagesStore.getState().list).toEqual([]);
    // Nor does a refusal for the last campaign show in this one's banner.
    const refused = later<TableConversation>();
    messages.send!.mockReturnValueOnce(refused.promise);
    const failing = useMessagesStore.getState().send({ text: 'Hi' });
    await useMessagesStore.getState().load('c3');
    refused.reject(new Error('That conversation is gone.'));
    await expect(failing).rejects.toThrow();
    expect(useMessagesStore.getState().error).toBeNull();
  });

  it('forgets a roll or item waiting to be shared when another campaign opens', async () => {
    await useMessagesStore.getState().load('c1');
    useMessagesStore.setState({ sharing: { label: 'Attack', total: 17 } as never });
    await useMessagesStore.getState().load('c2');
    expect(useMessagesStore.getState().sharing).toBeNull();
    useMessagesStore.setState({ giving: { name: 'Rope', quantity: 1 } });
    await useMessagesStore.getState().load('c3');
    expect(useMessagesStore.getState().giving).toBeNull();
  });
});
