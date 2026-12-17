import { mkdtemp, readdir, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { messagePicturePath } from '@trifold/rules';
import {
  CAMPAIGN_CONVERSATIONS_MAX,
  CONVERSATION_SCHEMA_VERSION,
  PC_GROUPS_MAX,
  RECORD_SCHEMA_VERSION,
} from '@trifold/schema';
import { ulid } from 'ulid';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LibraryStore } from '../library/LibraryStore';
import {
  ConversationStore,
  messageIdAfter,
  TalkError,
  UNREADABLE_MESSAGE_TEXT,
  withoutAttachment,
} from './conversations';

const DIR = 'campaigns/greyford/messages';

let root: string;
let store: LibraryStore;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'trifold-talk-'));
  store = await LibraryStore.open(root);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const open = () => ConversationStore.open(store, DIR);

describe('ConversationStore (ADR 0103)', () => {
  it('starts a PC’s own conversation with its first message, once, and keeps it in a file', async () => {
    const talk = await open();
    const first = await talk.send({ from: 'brannoc', text: '  Hello  ', deviceLabel: 'Sam' });
    expect(first.created).toBe(true);
    expect(first.conversation).toMatchObject({
      kind: 'direct',
      members: ['brannoc'],
      startedBy: 'brannoc',
      read: { brannoc: first.message.id },
    });
    expect(first.message).toMatchObject({ from: 'brannoc', text: 'Hello', deviceLabel: 'Sam' });
    const answer = await talk.send({ from: 'gm', pcId: 'brannoc', text: 'Hi' });
    expect(answer.created).toBe(false);
    expect(answer.conversation.id).toBe(first.conversation.id);
    // The GM starting it again gets the same one.
    const again = await talk.start({ from: 'gm', members: ['brannoc'] });
    expect(again.conversation.id).toBe(first.conversation.id);

    const reread = await open();
    expect(reread.list()).toHaveLength(1);
    expect(reread.get(first.conversation.id)?.messages.map((m) => m.text)).toEqual(['Hello', 'Hi']);
    expect(await readdir(store.resolvePath(DIR))).toEqual([`${first.conversation.id}.json`]);
  });

  it('gives each new message an id above the last, though the clock went back', async () => {
    const talk = await open();
    const first = await talk.send({ from: 'brannoc', text: 'One' });
    const now = Date.now;
    // The computer's clock is set back an hour.
    Date.now = () => now() - 3_600_000;
    try {
      const second = await talk.send({ from: 'gm', pcId: 'brannoc', text: 'Two' });
      const third = await talk.send({ from: 'gm', pcId: 'brannoc', text: 'Three' });
      expect(second.message.id > first.message.id).toBe(true);
      expect(third.message.id > second.message.id).toBe(true);
    } finally {
      Date.now = now;
    }
    expect(messageIdAfter('01ARZ3NDEKTSV4RRFFQ69G5FAV')).toMatch(/^[0-9A-Z]{26}$/);
    expect(messageIdAfter('7ZZZZZZZZZZZZZZZZZZZZZZZZY')).toBe('7ZZZZZZZZZZZZZZZZZZZZZZZZZ');
    expect(messageIdAfter('7ZZZZZZZZZ0000000000000ZZZ')).toBe('7ZZZZZZZZZ0000000000001000');
  });

  it('keeps at most so many conversations, and groups a PC starts (audit msg-gm#11)', async () => {
    const dir = store.resolvePath(DIR);
    await mkdir(dir, { recursive: true });
    const at = '2026-12-14T09:00:00.000Z';
    const seed = async (n: number, over: (i: number) => object) => {
      for (let i = 0; i < n; i++) {
        const id = `c${String(i).padStart(4, '0')}`;
        const c = {
          schemaVersion: CONVERSATION_SCHEMA_VERSION,
          id,
          kind: 'group',
          members: ['brannoc', 'wren'],
          startedBy: 'gm',
          createdAt: at,
          messages: [],
          read: {},
          ...over(i),
        };
        await writeFile(join(dir, `${id}.json`), JSON.stringify(c), 'utf8');
      }
    };
    // Brannoc has started as many groups as a PC may.
    await seed(PC_GROUPS_MAX, () => ({ startedBy: 'brannoc' }));
    let talk = await open();
    await expect(talk.start({ from: 'brannoc', members: ['wren'] })).rejects.toThrow(
      `A character can start up to ${PC_GROUPS_MAX} groups.`,
    );
    // Wren may, and the GM may.
    await talk.start({ from: 'wren', members: ['brannoc'] });
    await talk.start({ from: 'gm', members: ['brannoc', 'wren'] });
    // A campaign at its most keeps no new one, not even a PC’s first direct message.
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    await seed(CAMPAIGN_CONVERSATIONS_MAX, () => ({}));
    talk = await open();
    await expect(talk.send({ from: 'brannoc', text: 'Hello' })).rejects.toThrow(
      'the most it keeps',
    );
    // A conversation it has still takes messages.
    await talk.send({ from: 'gm', conversationId: 'c0000', text: 'Still here' });
  });

  it('lets only members write, and refuses empty or long text', async () => {
    const talk = await open();
    const { conversation } = await talk.start({ from: 'gm', members: ['brannoc', 'wren'] });
    expect(conversation.kind).toBe('group');
    await expect(
      talk.send({ from: 'pip', conversationId: conversation.id, text: 'Let me in' }),
    ).rejects.toBeInstanceOf(TalkError);
    await expect(
      talk.send({ from: 'gm', conversationId: conversation.id, text: '  ' }),
    ).rejects.toThrow('Write something first.');
    await expect(
      talk.send({ from: 'gm', conversationId: conversation.id, text: 'x'.repeat(2001) }),
    ).rejects.toThrow(/up to 2000/);
    await expect(talk.send({ from: 'gm', conversationId: 'gone', text: 'Hi' })).rejects.toThrow(
      'That conversation is gone.',
    );
  });

  it('puts a player in the group they start, and lets them add to it but nothing more', async () => {
    const talk = await open();
    const { conversation, message } = await talk.start({
      from: 'brannoc',
      members: ['wren'],
      title: '  Night watch ',
      text: 'Plan?',
    });
    expect(conversation).toMatchObject({
      kind: 'group',
      members: ['brannoc', 'wren'],
      title: 'Night watch',
    });
    expect(message?.text).toBe('Plan?');
    const added = await talk.edit(conversation.id, 'brannoc', { members: ['pip'] });
    expect(added.conversation.members).toEqual(['brannoc', 'wren', 'pip']);
    expect(added.before).toEqual(['brannoc', 'wren']);
    await expect(talk.edit(conversation.id, 'wren', { members: ['pip'] })).rejects.toThrow(
      'Only your GM can change this conversation.',
    );
    await expect(talk.edit(conversation.id, 'brannoc', { title: 'Mine' })).rejects.toThrow(
      'Only your GM can change this conversation.',
    );
    // A starter the GM took out cannot add themself (or anyone) back.
    await talk.edit(conversation.id, 'gm', { members: ['wren', 'pip'] });
    await expect(talk.edit(conversation.id, 'brannoc', { members: ['brannoc'] })).rejects.toThrow(
      'That conversation isn’t yours.',
    );
    expect(talk.get(conversation.id)?.members).toEqual(['wren', 'pip']);
  });

  it('writes nothing for an edit that changes nothing, and never takes `gm` as a member', async () => {
    const talk = await open();
    const { conversation } = await talk.start({ from: 'gm', members: ['brannoc', 'wren'] });
    const same = await talk.edit(conversation.id, 'gm', { members: ['brannoc', 'wren'] });
    expect(same.changed).toBe(false);
    // A card whose id is `gm` (a campaign file made to) cannot be put in a conversation.
    await expect(talk.start({ from: 'gm', members: ['gm', 'wren'] })).rejects.toThrow(
      'A character called “gm” cannot be in messages.',
    );
    await expect(talk.edit(conversation.id, 'gm', { members: ['gm'] })).rejects.toThrow(
      'A character called “gm” cannot be in messages.',
    );
  });

  it('lets the GM rename a group and take members out, with their read marks', async () => {
    const talk = await open();
    const { conversation } = await talk.start({
      from: 'gm',
      members: ['brannoc', 'wren'],
      text: 'Hi',
    });
    const last = conversation.messages[0]!.id;
    await talk.read(conversation.id, 'wren', last);
    const { conversation: next } = await talk.edit(conversation.id, 'gm', {
      title: 'Scouts',
      members: ['brannoc'],
    });
    expect(next.title).toBe('Scouts');
    expect(next.members).toEqual(['brannoc']);
    expect(next.read).toEqual({ gm: last });
    const untitled = await talk.edit(conversation.id, 'gm', { title: null });
    expect(untitled.conversation.title).toBeUndefined();
    const direct = (await talk.start({ from: 'gm', members: ['pip'] })).conversation;
    await expect(talk.edit(direct.id, 'gm', { title: 'No' })).rejects.toThrow(
      'Only a group can change its name or members.',
    );
  });

  it('sends a picture with or without text, and refuses a message with neither', async () => {
    const talk = await open();
    const attachment = {
      kind: 'picture' as const,
      path: 'messages/pictures/01J0000000000000000000000A.jpg',
    };
    const bare = await talk.send({ from: 'gm', pcId: 'brannoc', text: '', attachment });
    expect(bare.message.text).toBeUndefined();
    expect(bare.message.attachment).toEqual(attachment);
    const both = await talk.send({ from: 'gm', pcId: 'brannoc', text: ' The map ', attachment });
    expect(both.message.text).toBe('The map');
    await expect(talk.send({ from: 'gm', pcId: 'brannoc', text: '' })).rejects.toThrow(
      'Write something first.',
    );
    const reread = await open();
    expect(reread.list()[0]!.messages.map((m) => messagePicturePath(m))).toEqual([
      attachment.path,
      attachment.path,
    ]);
  });

  it('keeps a roll in a message, and reads it back as it was sent', async () => {
    const talk = await open();
    const attachment = {
      kind: 'roll' as const,
      by: 'Brannoc Hale',
      label: 'Stealth check: 1d20+7',
      expression: '1d20+7',
      total: 19,
      faces: '1d20: 12',
      made: 'table' as const,
    };
    await talk.send({ from: 'brannoc', pcId: 'brannoc', text: '', attachment });
    const reread = await open();
    expect(reread.list()[0]!.messages[0]!.attachment).toEqual(attachment);
  });

  it('keeps a record and a handout in messages, and reads them back as they were sent', async () => {
    const talk = await open();
    const record = {
      kind: 'record' as const,
      record: {
        schemaVersion: RECORD_SCHEMA_VERSION as typeof RECORD_SCHEMA_VERSION,
        id: 'srd-2024:alert',
        key: 'alert',
        name: 'Alert',
        displayName: 'Alert',
        sourceId: 'srd-2024',
        edition: '2024' as const,
        tags: [],
        kind: 'feat' as const,
        data: { text: 'Always ready.', rolls: [], modifiers: [], extra: {} },
      },
    };
    const handout = {
      kind: 'handout' as const,
      title: 'Hesper’s letter',
      body: '![seal](picture:0)',
      pictures: [{ path: 'messages/pictures/01J00000000000000000000001.png', width: 4 }],
    };
    await talk.send({ from: 'gm', pcId: 'brannoc', text: '', attachment: record });
    await talk.send({ from: 'gm', pcId: 'brannoc', text: 'Read this', attachment: handout });
    const kept = (await open()).list()[0]!.messages.map((m) => m.attachment);
    expect(kept).toEqual([record, handout]);
    expect(messagePicturePath((await open()).list()[0]!.messages[1]!)).toBe(
      handout.pictures[0]!.path,
    );
  });

  describe('attachments kept apart (ADR 0105)', () => {
    const alert = {
      schemaVersion: RECORD_SCHEMA_VERSION as typeof RECORD_SCHEMA_VERSION,
      id: 'srd-2024:alert',
      key: 'alert',
      name: 'Alert',
      displayName: 'Alert',
      sourceId: 'srd-2024',
      edition: '2024' as const,
      tags: [],
      kind: 'feat' as const,
      data: { text: 'Always ready.', rolls: [], modifiers: [], extra: {} },
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a file read as it lies on disk
    type Stored = Record<string, any>;
    const readRaw = async (path: string) =>
      JSON.parse(await readFile(join(store.resolvePath(DIR), path), 'utf8')) as Stored;

    it('writes a record, a handout’s text and an item’s record once, beside the conversation', async () => {
      const talk = await open();
      const first = await talk.send({
        from: 'gm',
        pcId: 'brannoc',
        text: '',
        attachment: { kind: 'record', record: alert },
      });
      const id = first.conversation.id;
      const handout = await talk.send({
        from: 'gm',
        conversationId: id,
        text: '',
        attachment: { kind: 'handout', title: 'Letter', body: 'Meet at dusk.', pictures: [] },
      });
      const item = await talk.send({
        from: 'gm',
        conversationId: id,
        text: '',
        attachment: { kind: 'item', name: 'Alert', quantity: 1, record: alert, state: 'offered' },
      });
      const file = await readRaw(`${id}.json`);
      expect(file['schemaVersion']).toBe(CONVERSATION_SCHEMA_VERSION);
      expect(file['messages'].map((m: { attachment: unknown }) => m.attachment)).toEqual([
        { kind: 'record', apart: true, name: 'Alert', recordKind: 'feat', key: 'alert' },
        { kind: 'handout', title: 'Letter', pictures: [], apart: true },
        { kind: 'item', name: 'Alert', quantity: 1, state: 'offered', apart: true },
      ]);
      expect((await readRaw(`attachments/${id}/${first.message.id}.json`))['record']).toEqual(
        alert,
      );
      expect((await readRaw(`attachments/${id}/${handout.message.id}.json`))['body']).toBe(
        'Meet at dusk.',
      );
      // Taken: the conversation changes, the item's record file is not written again.
      const writes = vi.spyOn(store, 'writeJson');
      await talk.handItem(id, item.message.id, 'brannoc', 'take');
      expect(writes.mock.calls.map(([path]) => path)).toEqual([`${DIR}/${id}.json`]);
      writes.mockRestore();
      const reread = (await open()).get(id)!;
      expect(reread.messages.map((m) => m.attachment?.kind)).toEqual(['record', 'handout', 'item']);
      expect(reread.messages[0]!.attachment).toEqual({ kind: 'record', record: alert });
      expect(reread.messages[2]!.attachment).toMatchObject({ record: alert, state: 'taken' });
    });

    it('moves an older file’s attachments out when it opens, files first', async () => {
      const dir = store.resolvePath(DIR);
      await mkdir(dir, { recursive: true });
      const at = '2026-12-14T09:00:00.000Z';
      await writeFile(
        join(dir, 'old.json'),
        JSON.stringify({
          schemaVersion: 5,
          id: 'old',
          kind: 'direct',
          members: ['brannoc'],
          startedBy: 'gm',
          createdAt: at,
          messages: [{ id: 'm1', at, from: 'gm', attachment: { kind: 'record', record: alert } }],
          read: {},
        }),
        'utf8',
      );
      const talk = await open();
      expect(talk.get('old')!.messages[0]!.attachment).toEqual({ kind: 'record', record: alert });
      const file = await readRaw('old.json');
      expect(file['schemaVersion']).toBe(CONVERSATION_SCHEMA_VERSION);
      expect(file['messages'][0].attachment).toMatchObject({ kind: 'record', apart: true });
      expect((await readRaw('attachments/old/m1.json'))['record']).toEqual(alert);
    });

    it('keeps a record whose file is gone aside as a message that does not read', async () => {
      const talk = await open();
      const sent = await talk.send({
        from: 'gm',
        pcId: 'brannoc',
        text: '',
        attachment: { kind: 'record', record: alert },
      });
      const id = sent.conversation.id;
      await rm(join(store.resolvePath(DIR), 'attachments', id), { recursive: true });
      const warnings: string[] = [];
      const reread = await ConversationStore.open(store, DIR, (m) => warnings.push(m));
      expect(reread.get(id)!.messages[0]!.text).toBe(UNREADABLE_MESSAGE_TEXT);
      expect(warnings.length).toBeGreaterThan(0);
    });
  });

  it('keeps an item offered until someone else takes it, or its giver takes it back', async () => {
    const talk = await open();
    const group = await talk.start({ from: 'gm', members: ['brannoc', 'wren'] });
    const id = group.conversation.id;
    const rope = await talk.send({
      from: 'brannoc',
      conversationId: id,
      text: '',
      attachment: {
        kind: 'item',
        name: 'Rope',
        quantity: 2,
        from: { characterId: 'char-b', itemId: 'i1' },
        state: 'offered',
      },
    });
    const mid = rope.message.id;
    await expect(talk.handItem(id, mid, 'brannoc', 'take')).rejects.toThrow(/take it back/);
    await expect(talk.handItem(id, mid, 'wren', 'return')).rejects.toThrow(/Only who gave it/);
    await expect(talk.handItem(id, mid, 'pip', 'take')).rejects.toThrow(TalkError);
    await expect(talk.handItem(id, 'gone', 'wren', 'take')).rejects.toThrow(/message is gone/);

    const taken = await talk.handItem(id, mid, 'wren', 'take', 'char-w');
    expect(taken.message.id).toBe(mid);
    expect(taken.message.attachment).toMatchObject({
      kind: 'item',
      state: 'taken',
      taken: { by: 'wren', characterId: 'char-w' },
    });
    await expect(talk.handItem(id, mid, 'gm', 'take')).rejects.toThrow(/already taken/);

    // Read back as it was left, at the current version.
    const reread = (await open()).get(id)!;
    expect(reread.messages.find((m) => m.id === mid)?.attachment).toMatchObject({
      state: 'taken',
    });

    const lamp = await talk.send({
      from: 'gm',
      conversationId: id,
      text: 'For the dark',
      attachment: { kind: 'item', name: 'Lamp', quantity: 1, state: 'offered' },
    });
    const back = await talk.handItem(id, lamp.message.id, 'gm', 'return');
    expect(back.message.attachment).toMatchObject({ state: 'returned' });
    await expect(talk.handItem(id, lamp.message.id, 'wren', 'take')).rejects.toThrow(/taken back/);
  });

  it('moves a read mark forward only, to a message that is there', async () => {
    const talk = await open();
    const a = await talk.send({ from: 'gm', pcId: 'brannoc', text: 'One' });
    const b = await talk.send({ from: 'gm', pcId: 'brannoc', text: 'Two' });
    const id = a.conversation.id;
    expect(await talk.read(id, 'brannoc', b.message.id)).not.toBeNull();
    expect(await talk.read(id, 'brannoc', a.message.id)).toBeNull();
    expect(await talk.read(id, 'brannoc', 'nope')).toBeNull();
    expect(await talk.read(id, 'wren', b.message.id)).toBeNull();
  });

  it('gives older messages a page at a time', async () => {
    const talk = await open();
    const sent = [];
    for (let i = 0; i < 5; i += 1) {
      sent.push((await talk.send({ from: 'gm', pcId: 'brannoc', text: `M${i}` })).message);
    }
    const id = talk.list()[0]!.id;
    const page = talk.history(id, sent[4]!.id, 2);
    expect(page.messages.map((m) => m.text)).toEqual(['M2', 'M3']);
    expect(page.more).toBe(true);
    expect(talk.history(id, sent[1]!.id, 2)).toEqual({ messages: [sent[0]], more: false });
    // Without `before`, the latest: for a page sent the conversation empty.
    expect(talk.history(id, undefined, 2)).toEqual({ messages: [sent[3], sent[4]], more: true });
  });

  it('sets a damaged file aside and reads the rest', async () => {
    const talk = await open();
    const { conversation } = await talk.send({ from: 'gm', pcId: 'brannoc', text: 'Kept' });
    await mkdir(store.resolvePath(DIR), { recursive: true });
    await writeFile(join(store.resolvePath(DIR), 'broken.json'), '{ not json', 'utf8');
    const warnings: string[] = [];
    const reread = await ConversationStore.open(store, DIR, (m) => warnings.push(m));
    expect(reread.list().map((c) => c.id)).toEqual([conversation.id]);
    expect(warnings).toHaveLength(1);
  });

  it('keeps a conversation whose one message no longer reads, with that message kept aside (audit msg-gm#1)', async () => {
    const talk = await open();
    const { conversation } = await talk.send({ from: 'brannoc', text: 'Before' });
    const after = await talk.send({ from: 'gm', pcId: 'brannoc', text: 'After' });
    const path = join(store.resolvePath(DIR), `${conversation.id}.json`);
    const file = JSON.parse(await readFile(path, 'utf8')) as { messages: unknown[] };
    // A message a newer Trifold wrote, carrying a kind this one does not know, between the two.
    const odd = {
      id: 'odd-message',
      at: conversation.messages[0]!.at,
      from: 'gm',
      attachment: { kind: 'map', path: 'messages/pictures/01J00000000000000000000000.png' },
    };
    // And one with not even an id.
    file.messages.splice(1, 0, odd, { text: 'nameless' });
    await writeFile(path, JSON.stringify(file), 'utf8');

    const warnings: string[] = [];
    const reread = await ConversationStore.open(store, DIR, (m) => warnings.push(m));
    const kept = reread.get(conversation.id)!;
    expect(kept.messages.map((m) => m.text)).toEqual(['Before', UNREADABLE_MESSAGE_TEXT, 'After']);
    expect(kept.messages[1]).toMatchObject({ id: odd.id, from: 'gm' });
    expect(kept.messages[2]!.id).toBe(after.message.id);
    expect(warnings).toHaveLength(1);

    // The originals are kept beside it, where the media sweep reads them, and the file now reads.
    const names = await readdir(store.resolvePath(DIR));
    const aside = names.find((n) => n.startsWith(`${conversation.id}.json.unread-`))!;
    const keptAside = JSON.parse(await readFile(join(store.resolvePath(DIR), aside), 'utf8'));
    expect(keptAside.messages.map((u: { raw: unknown }) => u.raw)).toEqual([
      odd,
      { text: 'nameless' },
    ]);
    expect(JSON.stringify(keptAside)).toContain('01J00000000000000000000000.png');
    const again: string[] = [];
    await ConversationStore.open(store, DIR, (m) => again.push(m));
    expect(again).toEqual([]);
  });

  it('refuses to write a conversation that would not read back', async () => {
    const talk = await open();
    await expect(
      talk.send({
        from: 'gm',
        pcId: 'brannoc',
        text: '',
        // A roll whose total is not a whole number: the schema refuses it.
        attachment: {
          kind: 'roll',
          by: 'GM',
          label: 'Odd',
          expression: '1d4',
          total: 1.5,
          faces: '',
          made: 'table',
        },
      }),
    ).rejects.toThrow('would not read back');
    expect(talk.list()).toEqual([]);
  });
});

describe('message storage kept to a size (DESIGN §10 item 79)', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const later = () => Date.now() + 31 * DAY;
  /** A picture of `bytes` in the campaign's messages/pictures/, as `addPicture` keeps one. */
  const picture = async (bytes: number) => {
    const path = `messages/pictures/${ulid()}.png`;
    await mkdir(store.resolvePath(`${DIR}/pictures`), { recursive: true });
    await writeFile(
      store.resolvePath(`${DIR}/${path.slice('messages/'.length)}`),
      Buffer.alloc(bytes),
    );
    return { kind: 'picture' as const, path };
  };
  const exists = (path: string) =>
    readFile(store.resolvePath(`${DIR}/${path.slice('messages/'.length)}`)).then(
      () => true,
      () => false,
    );

  it('removes the oldest pictures until a fifth under the budget, and says so in their messages', async () => {
    const talk = await open();
    const sent = [];
    let id: string | undefined;
    for (let n = 0; n < 4; n += 1) {
      const attachment = await picture(10_000);
      const one = await talk.send({
        from: 'gm',
        ...(id ? { conversationId: id } : { pcId: 'brannoc' }),
        text: n === 0 ? 'The map' : '',
        attachment,
      });
      id = one.conversation.id;
      sent.push({ id: one.message.id, path: attachment.path });
    }
    await talk.send({ from: 'brannoc', conversationId: id!, text: 'Thanks' });

    const day = new Date(later()).toISOString().slice(0, 10);
    const done = await talk.trim(30_000, later(), 1);
    expect(done).toMatchObject({ removed: 2, bytes: 20_000 });
    expect(done.changed.map((c) => c.message.id)).toEqual([sent[0]!.id, sent[1]!.id]);
    expect(await Promise.all(sent.map((s) => exists(s.path)))).toEqual([false, false, true, true]);

    const reread = (await open()).get(id!)!;
    expect(reread.messages[0]).not.toHaveProperty('attachment');
    expect(reread.messages[0]!.text).toBe(
      `The map\n\nA picture is no longer kept: removed on ${day} to save space.`,
    );
    expect(reread.messages[2]!.attachment).toMatchObject({ kind: 'picture' });
    // Under the budget now: nothing more goes.
    expect((await talk.trim(30_000, later(), 1)).removed).toBe(0);
  });

  it('keeps anything under 30 days old, the latest messages and an item still offered', async () => {
    const talk = await open();
    const first = await talk.send({
      from: 'gm',
      pcId: 'brannoc',
      text: '',
      attachment: await picture(50_000),
    });
    const id = first.conversation.id;
    const record = {
      schemaVersion: RECORD_SCHEMA_VERSION as typeof RECORD_SCHEMA_VERSION,
      id: 'srd-2024:alert',
      key: 'alert',
      name: 'Alert',
      displayName: 'Alert',
      sourceId: 'srd-2024',
      edition: '2024' as const,
      tags: [],
      kind: 'feat' as const,
      data: { text: 'x'.repeat(20_000), rolls: [], modifiers: [], extra: {} },
    };
    const item = await talk.send({
      from: 'gm',
      conversationId: id,
      text: '',
      attachment: { kind: 'item', name: 'Rope', quantity: 1, record, state: 'offered' },
    });
    await talk.send({
      from: 'gm',
      conversationId: id,
      text: '',
      attachment: await picture(50_000),
    });

    // Over the budget, but all of it new.
    expect((await talk.trim(1_000, Date.now(), 1)).removed).toBe(0);
    // Old enough: the first picture goes; the offered item and the latest picture stay.
    expect((await talk.trim(1_000, later(), 1)).changed.map((c) => c.message.id)).toEqual([
      first.message.id,
    ]);
    // Taken, its record copy may go, and the item stays.
    await talk.handItem(id, item.message.id, 'brannoc', 'take');
    const done = await talk.trim(1_000, later(), 1);
    expect(done.changed.map((c) => c.message.id)).toEqual([item.message.id]);
    const reread = (await open()).get(id)!;
    expect(reread.messages[1]!.attachment).toEqual({
      kind: 'item',
      name: 'Rope',
      quantity: 1,
      state: 'taken',
      taken: { by: 'brannoc', at: expect.any(String) },
    });
    // An item keeps its message as it was: what it is still says so.
    expect(reread.messages[1]!.text ?? '').toBe('');
  });

  it('keeps a picture another message still shows', async () => {
    const talk = await open();
    const shared = await picture(10_000);
    const first = await talk.send({ from: 'gm', pcId: 'brannoc', text: '', attachment: shared });
    const id = first.conversation.id;
    await talk.send({ from: 'gm', conversationId: id, text: '', attachment: shared });
    await talk.send({ from: 'gm', conversationId: id, text: 'Later' });

    const done = await talk.trim(1_000, later(), 2);
    expect(done).toMatchObject({ removed: 0, bytes: 0, changed: [] });
    expect(await exists(shared.path)).toBe(true);
    expect((await talk.trim(1_000, later(), 1)).bytes).toBe(10_000);
    expect(await exists(shared.path)).toBe(false);
  });

  it('says what a removed record or handout was, within a message’s length', () => {
    const at = new Date().toISOString();
    const base = { id: '01J0000000000000000000000A', from: 'gm' as const, at };
    expect(
      withoutAttachment(
        {
          ...base,
          text: 'y'.repeat(2000),
          attachment: { kind: 'handout', title: 'Letter', body: 'Hi', pictures: [] },
        },
        '2027-01-20',
      ).text,
    ).toMatch(/^y+\n\nHandout “Letter” is no longer kept: removed on 2027-01-20 to save space\.$/);
    expect(
      withoutAttachment(
        {
          ...base,
          text: 'y'.repeat(2000),
          attachment: { kind: 'handout', title: 'Letter', body: 'Hi', pictures: [] },
        },
        '2027-01-20',
      ).text?.length,
    ).toBeLessThanOrEqual(2000);
  });
});
