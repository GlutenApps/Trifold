import { describe, expect, it } from 'vitest';
import {
  CONVERSATION_SCHEMA_VERSION,
  RECORD_SCHEMA_VERSION,
  type CompendiumRecord,
  type Conversation,
  type Message,
} from '@trifold/schema';
import {
  applyTalk,
  conversationName,
  conversationsOf,
  handoutPictureIndex,
  handoutPictureRef,
  isTalkUpdate,
  latestFirst,
  latestWithin,
  markTalkRead,
  mergeMessages,
  messagePicturePath,
  messageRecord,
  messageRoll,
  messageSummary,
  messagesBytes,
  messageTextProblem,
  namesText,
  NO_TALK,
  pageMessage,
  TALK_RECENT,
  TALK_SEND_BYTES,
  tableConversation,
  unreadFor,
  unreadTotal,
  utf8Bytes,
  type TableConversation,
} from './talk';

const msg = (
  id: string,
  from: string,
  at = `2026-12-13T10:00:${id.padStart(2, '0')}.000Z`,
): Message => ({
  id,
  at,
  from,
  text: `Message ${id}`,
});

const stored = (over: Partial<Conversation> = {}): Conversation => ({
  schemaVersion: CONVERSATION_SCHEMA_VERSION,
  id: 'c1',
  kind: 'direct',
  members: ['brannoc'],
  startedBy: 'gm',
  createdAt: '2026-12-13T09:00:00.000Z',
  messages: [],
  read: {},
  ...over,
});

const names: Record<string, string> = { brannoc: 'Brannoc', wren: 'Wren', pip: 'Pip' };
const nameOf = (id: string) => names[id] ?? 'Someone';

describe('tableConversation', () => {
  it('sends the latest messages only, and the read marks of the readers asked for', () => {
    const messages = Array.from({ length: TALK_RECENT + 5 }, (_, i) =>
      msg(String(i).padStart(4, '0'), 'gm'),
    );
    const c = stored({ messages, read: { gm: '0001', brannoc: '0002', wren: '0003' } });
    const sent = tableConversation(c, ['brannoc']);
    expect(sent.messages).toHaveLength(TALK_RECENT);
    expect(sent.messages[0]!.id).toBe('0005');
    expect(sent.more).toBe(true);
    expect(sent.read).toEqual({ brannoc: '0002' });
    expect(tableConversation(c).read).toEqual(c.read);
    expect('schemaVersion' in sent).toBe(false);
  });

  it('keeps a page’s messages within the bytes the table sends at once; the console gets them all', () => {
    // Twelve messages of about 512 KB: 6 MB, more than one message to a player's Trifold holds.
    const big = 'x'.repeat(512 * 1024);
    const messages = Array.from({ length: 12 }, (_, i) => ({
      ...msg(String(i).padStart(2, '0'), 'gm'),
      text: big,
    }));
    const sent = tableConversation(stored({ messages }), ['brannoc']);
    expect(messagesBytes(sent.messages)).toBeLessThanOrEqual(TALK_SEND_BYTES);
    expect(sent.messages.at(-1)!.id).toBe('11');
    expect(sent.messages.length).toBe(7);
    expect(sent.more).toBe(true);
    expect(tableConversation(stored({ messages })).messages).toHaveLength(12);
    // Past the budget, the newest message still goes when it is small, not when it is large.
    expect(tableConversation(stored({ messages }), ['brannoc'], 0).messages).toEqual([]);
    const small = [...messages, msg('12', 'gm')];
    expect(tableConversation(stored({ messages: small }), ['brannoc'], 0)).toMatchObject({
      messages: [msg('12', 'gm')],
      more: true,
    });
  });
});

describe('latestWithin', () => {
  it('keeps the latest that fit, oldest first, and the latest alone when asked to', () => {
    const three = [msg('1', 'gm'), msg('2', 'gm'), msg('3', 'gm')];
    const one = utf8Bytes(JSON.stringify(three[2]));
    expect(latestWithin(three, one * 2).map((m) => m.id)).toEqual(['2', '3']);
    expect(latestWithin(three, 0)).toEqual([]);
    expect(latestWithin(three, 0, true).map((m) => m.id)).toEqual(['3']);
  });

  it('counts UTF-8 bytes', () => {
    expect(utf8Bytes('a')).toBe(1);
    expect(utf8Bytes('é')).toBe(2);
    expect(utf8Bytes('’')).toBe(3);
    expect(utf8Bytes('🐉')).toBe(4);
  });
});

describe('pictures in messages', () => {
  const picture: Message = {
    id: '9',
    at: '2026-12-13T10:00:09.000Z',
    from: 'gm',
    attachment: {
      kind: 'picture',
      path: 'messages/pictures/01J0000000000000000000000A.png',
      width: 640,
      height: 480,
    },
  };

  it('never tells a page where a picture is kept', () => {
    expect(pageMessage(picture).attachment).toEqual({ kind: 'picture', width: 640, height: 480 });
    expect(picture.attachment).toHaveProperty('path');
    const sent = tableConversation(stored({ messages: [msg('1', 'gm'), picture] }), ['brannoc']);
    expect(sent.messages.map((m) => m.attachment)).toEqual([
      undefined,
      { kind: 'picture', width: 640, height: 480 },
    ]);
    // A message with no picture is passed as it is.
    expect(pageMessage(msg('1', 'gm'))).toEqual(msg('1', 'gm'));
  });

  it('sends a kind a page does not show as a line of text, within a message’s length', () => {
    const item = {
      ...msg('2', 'gm'),
      text: 'x'.repeat(2000),
      attachment: { kind: 'item' as const, name: 'Rope', quantity: 1, state: 'offered' as const },
    };
    const plain = pageMessage(item, new Set(['picture']));
    expect(plain).not.toHaveProperty('attachment');
    expect(plain.text).toMatch(/^x+\n\nItem: Rope \(needs a newer Trifold to show\)$/);
    expect(plain.text!.length).toBeLessThanOrEqual(2000);
    // Unsaid, a page shows every kind there was before it could say.
    expect(pageMessage(item).attachment).toEqual(item.attachment);
    const sent = tableConversation(stored({ messages: [item] }), ['brannoc'], undefined, new Set());
    expect(sent.messages[0]).not.toHaveProperty('attachment');
  });

  it('sums a message up by its text, or as a picture', () => {
    expect(messageSummary(msg('1', 'gm'))).toBe('Message 1');
    expect(messageSummary(picture)).toBe('Picture');
    expect(messageSummary({ ...picture, text: 'The map' })).toBe('The map');
  });
});

describe('rolls in messages', () => {
  const rolled = messageRoll(
    {
      by: 'Brannoc',
      label: 'Stealth check: 1d20+7',
      expression: '1d20+7',
      total: 27,
      faces: '1d20: 20',
      outcome: 'crit',
    },
    'table',
  );

  it('carries a roll as its card shows it, said in a line', () => {
    expect(rolled).toEqual({
      kind: 'roll',
      by: 'Brannoc',
      label: 'Stealth check: 1d20+7',
      expression: '1d20+7',
      total: 27,
      faces: '1d20: 20',
      outcome: 'crit',
      made: 'table',
    });
    const m: Message = {
      id: '5',
      at: '2026-12-13T10:00:05.000Z',
      from: 'brannoc',
      attachment: rolled,
    };
    expect(messageSummary(m)).toBe('Rolled 27: Stealth check: 1d20+7');
    expect(messageSummary({ ...m, text: 'Sneaking past' })).toBe('Sneaking past');
    // A page gets a roll as it is: only a picture's file is kept back.
    expect(pageMessage(m)).toEqual(m);
  });

  it('holds what a player shares to what a message keeps', () => {
    const long = messageRoll(
      { by: '', label: 'x'.repeat(500), expression: '1d4', total: 2.7, faces: '1d4: 2' },
      'private',
    );
    expect(long.label).toHaveLength(120);
    expect(long.by).toBe('Someone');
    expect(long.total).toBe(2);
    expect(long.made).toBe('private');
    expect(long).not.toHaveProperty('outcome');
  });
});

describe('records and handouts in messages', () => {
  const handout: Message = {
    id: '7',
    at: '2026-12-13T10:00:07.000Z',
    from: 'gm',
    attachment: {
      kind: 'handout',
      title: 'Hesper’s letter',
      body: '![seal](picture:0) and ![map](picture:1)',
      pictures: [
        { path: 'messages/pictures/01J0000000000000000000000A.png', width: 10, height: 20 },
        { path: 'messages/pictures/01J0000000000000000000000B.jpg' },
      ],
    },
  };

  it('finds a handout’s pictures by their place, and never tells a page where they are', () => {
    expect(messagePicturePath(handout, 0)).toBe('messages/pictures/01J0000000000000000000000A.png');
    expect(messagePicturePath(handout, 1)).toBe('messages/pictures/01J0000000000000000000000B.jpg');
    expect(messagePicturePath(handout, 2)).toBeUndefined();
    expect(pageMessage(handout).attachment).toEqual({
      ...handout.attachment,
      pictures: [{ width: 10, height: 20 }, {}],
    });
    expect(messageSummary(handout)).toBe('Handout: Hesper’s letter');
    expect(handoutPictureRef(3)).toBe('picture:3');
    expect(handoutPictureIndex('picture:3')).toBe(3);
    expect(handoutPictureIndex('images/a.png')).toBeUndefined();
  });

  it('carries a record as it is, without what it was made from', () => {
    const record = {
      schemaVersion: RECORD_SCHEMA_VERSION,
      id: 'homebrew:k1',
      key: 'wick of sam',
      name: 'Wick of Sam',
      displayName: 'Wick of Sam',
      sourceId: 'homebrew',
      edition: '2024',
      tags: [],
      basedOn: { recordId: 'x', sourceId: 'y' },
      kind: 'feat',
      data: { text: 'Light.', rolls: [], modifiers: [], extra: {} },
    } satisfies CompendiumRecord;
    const carried = messageRecord(record);
    expect(carried.kind).toBe('record');
    expect(carried.record).not.toHaveProperty('basedOn');
    expect(carried.record.name).toBe('Wick of Sam');
    const m: Message = { id: '8', at: '2026-12-13T10:00:08.000Z', from: 'gm', attachment: carried };
    expect(messageSummary(m)).toBe('Wick of Sam');
    expect(pageMessage(m)).toEqual(m);
    expect(messagePicturePath(m)).toBeUndefined();
  });
});

describe('who sees what', () => {
  it('finds the conversations a device’s PCs are in', () => {
    const list = [
      stored({ id: 'a', members: ['brannoc'] }),
      stored({ id: 'b', kind: 'group', members: ['wren', 'pip'] }),
    ];
    expect(conversationsOf(list, ['pip']).map((c) => c.id)).toEqual(['b']);
    expect(conversationsOf(list, [])).toEqual([]);
  });

  it('counts unread messages after the reader’s mark, never their own', () => {
    const c = stored({ messages: [msg('01', 'gm'), msg('02', 'brannoc'), msg('03', 'gm')] });
    expect(unreadFor(c, 'brannoc')).toBe(2);
    expect(unreadFor({ ...c, read: { brannoc: '01' } }, 'brannoc')).toBe(1);
    expect(unreadFor(c, 'gm')).toBe(1);
    const group = { ...c, id: 'g', members: ['wren', 'brannoc'] };
    expect(unreadTotal([c, group], ['brannoc'])).toBe(4);
    expect(unreadTotal([c], ['wren'])).toBe(0);
  });

  it('never counts as unread what a device wrote as its other PC in a group', () => {
    const group = stored({
      id: 'g',
      kind: 'group',
      members: ['brannoc', 'wren', 'pip'],
      messages: [msg('01', 'pip'), msg('02', 'wren')],
    });
    // The device holds Brannoc and Wren; its unread is read as Brannoc, the first in the group.
    expect(unreadTotal([group], ['brannoc', 'wren'])).toBe(1);
    expect(unreadFor(group, 'brannoc', ['brannoc', 'wren'])).toBe(1);
    expect(unreadFor(group, 'brannoc')).toBe(2);
  });

  it('names a conversation for its reader', () => {
    expect(conversationName(stored(), 'gm', nameOf)).toBe('Brannoc');
    expect(conversationName(stored(), 'brannoc', nameOf)).toBe('Your GM');
    const group = stored({ kind: 'group', members: ['brannoc', 'wren', 'pip'] });
    expect(conversationName(group, 'gm', nameOf)).toBe('Brannoc, Wren and Pip');
    expect(conversationName(group, 'wren', nameOf)).toBe('Brannoc, Pip and the GM');
    expect(conversationName({ ...group, title: 'Night watch' }, 'wren', nameOf)).toBe(
      'Night watch',
    );
    expect(namesText(['A'])).toBe('A');
    expect(namesText(['A', 'B'])).toBe('A and B');
  });

  it('puts the conversation that moved last first', () => {
    const old = stored({ id: 'old', messages: [msg('01', 'gm')] });
    const fresh = stored({ id: 'new', createdAt: '2026-12-13T11:00:00.000Z' });
    expect(latestFirst([old, fresh]).map((c) => c.id)).toEqual(['new', 'old']);
  });

  it('says why a message cannot be sent', () => {
    expect(messageTextProblem('   ', 10)).toBe('Write something first.');
    expect(messageTextProblem('x'.repeat(11), 10)).toMatch(/up to 10/);
    expect(messageTextProblem(' ok ', 10)).toBeNull();
  });
});

describe('applyTalk', () => {
  const sent = (over: Partial<TableConversation> = {}): TableConversation => ({
    ...tableConversation(stored()),
    ...over,
  });

  it('replaces everything with a whole list', () => {
    const state = applyTalk(NO_TALK, {
      type: 'conversations',
      party: [{ id: 'brannoc', name: 'Brannoc' }],
      list: [sent()],
    });
    expect(state.list).toHaveLength(1);
    expect(applyTalk(state, { type: 'conversations', party: [], list: [] })).toEqual(NO_TALK);
  });

  it('takes a resumed list: what changed merges, what is kept stays, the rest goes', () => {
    const a = sent({ id: 'a' });
    const b = sent({ id: 'b' });
    const gone = sent({ id: 'gone' });
    const state = applyTalk(NO_TALK, { type: 'conversations', party: [], list: [a, b, gone] });
    const newer = { ...b, messages: [...b.messages, msg('09', 'gm')] };
    const next = applyTalk(state, {
      type: 'conversationsResume',
      party: [{ id: 'brannoc', name: 'Brannoc' }],
      list: [newer],
      keep: ['a'],
      resume: 'r2',
    });
    expect(next.list.map((c) => c.id)).toEqual(['a', 'b']);
    expect(next.list[0]).toBe(a);
    expect(next.list[1]!.messages.at(-1)!.id).toBe('09');
    expect(next.party).toEqual([{ id: 'brannoc', name: 'Brannoc' }]);
  });

  it('takes a new party alone, keeping the list', () => {
    const state = applyTalk(NO_TALK, {
      type: 'conversations',
      party: [{ id: 'brannoc', name: 'Brannoc' }],
      list: [sent()],
    });
    const next = applyTalk(state, {
      type: 'talkParty',
      party: [{ id: 'brannoc', name: 'Brannoc the Bold' }],
    });
    expect(next.party).toEqual([{ id: 'brannoc', name: 'Brannoc the Bold' }]);
    expect(next.list).toBe(state.list);
  });

  it('adds each message once, in order, and ignores one for a conversation it does not have', () => {
    let state = applyTalk(NO_TALK, { type: 'conversation', conversation: sent() });
    state = applyTalk(state, {
      type: 'messageNew',
      conversationId: 'c1',
      message: msg('02', 'gm'),
    });
    state = applyTalk(state, {
      type: 'messageNew',
      conversationId: 'c1',
      message: msg('01', 'gm'),
    });
    state = applyTalk(state, {
      type: 'messageNew',
      conversationId: 'c1',
      message: msg('02', 'gm'),
    });
    expect(state.list[0]!.messages.map((m) => m.id)).toEqual(['01', '02']);
    expect(
      applyTalk(state, { type: 'messageNew', conversationId: 'zz', message: msg('03', 'gm') }),
    ).toEqual(state);
  });

  it('keeps older messages fetched before when a conversation is sent again', () => {
    let state = applyTalk(NO_TALK, {
      type: 'conversation',
      conversation: sent({ messages: [msg('05', 'gm')], more: true }),
    });
    state = applyTalk(state, {
      type: 'messageHistory',
      conversationId: 'c1',
      messages: [msg('03', 'gm'), msg('04', 'gm')],
      more: false,
    });
    expect(state.list[0]!.more).toBe(false);
    state = applyTalk(state, {
      type: 'conversation',
      conversation: sent({ title: 'Renamed', messages: [msg('05', 'gm')], more: true }),
    });
    expect(state.list[0]!.messages.map((m) => m.id)).toEqual(['03', '04', '05']);
    expect(state.list[0]!.more).toBe(false);
    expect(state.list[0]!.title).toBe('Renamed');
  });

  it('moves a read mark forward only', () => {
    const state = applyTalk(NO_TALK, {
      type: 'conversation',
      conversation: sent({ read: { brannoc: '05' } }),
    });
    expect(markTalkRead(state, 'c1', 'brannoc', '03')).toEqual(state);
    expect(markTalkRead(state, 'c1', 'brannoc', '07').list[0]!.read).toEqual({ brannoc: '07' });
    expect(mergeMessages([msg('02', 'gm')], [msg('01', 'gm')]).map((m) => m.id)).toEqual([
      '01',
      '02',
    ]);
  });

  it('takes a read mark from the table as a mark alone, forward only', () => {
    const state = applyTalk(NO_TALK, {
      type: 'conversation',
      conversation: sent({ messages: [msg('05', 'gm')], read: { brannoc: '05' } }),
    });
    const read = (upTo: string, conversationId = 'c1') =>
      applyTalk(state, { type: 'conversationRead', conversationId, reader: 'brannoc', upTo });
    const moved = read('07').list[0]!;
    expect(moved.read).toEqual({ brannoc: '07' });
    expect(moved.messages).toBe(state.list[0]!.messages);
    expect(read('03')).toEqual(state);
    expect(read('07', 'zz')).toEqual(state);
    expect(isTalkUpdate({ type: 'conversationRead' })).toBe(true);
  });

  it('keeps the names a list sends of PCs not in the party (audit msg-player#14)', () => {
    const names = [{ id: 'vex', name: 'Vex' }];
    const state = applyTalk(NO_TALK, { type: 'conversations', party: [], list: [], names });
    expect(state.names).toEqual(names);
    // A party change alone brings the names as they are now.
    const odo = [{ id: 'odo', name: 'Odo' }];
    expect(applyTalk(state, { type: 'talkParty', party: [], names: odo }).names).toEqual(odo);
    expect(applyTalk(state, { type: 'talkParty', party: [] })).not.toHaveProperty('names');
    expect(applyTalk(state, { type: 'conversations', party: [], list: [] })).not.toHaveProperty(
      'names',
    );
  });

  it('keeps a message object it has when the table sends the same again (audit msg-player#11)', () => {
    const had = msg('01', 'gm');
    const merged = mergeMessages([had], [{ ...had }]);
    expect(merged[0]).toBe(had);
    const changed = { ...had, text: 'Changed' };
    expect(mergeMessages([had], [changed])[0]).toBe(changed);
  });
});
