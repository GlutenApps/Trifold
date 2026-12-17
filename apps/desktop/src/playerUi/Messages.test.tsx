import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TableConversation } from '@trifold/rules';
import { RECORD_SCHEMA_VERSION, type CompendiumRecord } from '@trifold/schema';
import { Messages, type AttachPicker, type MessageSend, type MessagesProps } from './Messages';

const lantern = {
  schemaVersion: RECORD_SCHEMA_VERSION,
  id: 'homebrew:lantern',
  key: 'greyford lantern',
  name: 'Greyford Lantern',
  displayName: 'Greyford Lantern',
  sourceId: 'homebrew',
  edition: '2024',
  tags: [],
  kind: 'item',
  data: {
    typeCode: 'G',
    magic: true,
    rarity: 'uncommon',
    stealthDisadvantage: false,
    properties: [],
    text: 'It never goes out.\n\nIts light shows the way home.',
    rolls: [],
    modifiers: [],
    contents: [],
    extra: {},
  },
} satisfies CompendiumRecord;

const party = [
  { id: 'brannoc', name: 'Brannoc' },
  { id: 'wren', name: 'Wren' },
];

const direct: TableConversation = {
  id: 'd1',
  kind: 'direct',
  members: ['brannoc'],
  startedBy: 'gm',
  createdAt: '2026-12-13T09:00:00.000Z',
  messages: [
    { id: '01', at: '2026-12-13T09:00:01.000Z', from: 'gm', text: 'The bridge creaks.' },
    { id: '02', at: '2026-12-13T09:00:02.000Z', from: 'gm', text: 'Roll for it.' },
  ],
  more: false,
  read: {},
};

const group: TableConversation = {
  id: 'g1',
  kind: 'group',
  members: ['brannoc', 'wren'],
  startedBy: 'brannoc',
  createdAt: '2026-12-13T08:00:00.000Z',
  messages: [],
  more: false,
  read: {},
};

function renderMessages(over: Partial<MessagesProps> = {}) {
  const props: MessagesProps = {
    list: [direct, group],
    party,
    readers: ['brannoc'],
    offline: null,
    send: vi.fn(),
    start: vi.fn(),
    edit: vi.fn(),
    read: vi.fn(),
    more: vi.fn(),
    pictureUrl: (conversationId, m) => `/m/${conversationId}/${m.id}`,
    variant: 'console',
    ...over,
  };
  render(<Messages {...props} />);
  return props;
}

describe('Messages (ADR 0103)', () => {
  it('lists a player’s conversations, newest first, with unread counts and names as they see them', () => {
    renderMessages();
    const rows = within(screen.getByRole('list', { name: 'Conversations' })).getAllByRole(
      'listitem',
    );
    expect(rows.map((r) => r.querySelector('.talk-row-name')?.textContent)).toEqual([
      'Your GM',
      'Wren and the GM',
    ]);
    expect(within(rows[0]!).getByRole('button')).toHaveAccessibleName('Your GM, 2 unread');
  });

  it('opens a thread, marks it read, and sends from the composer', () => {
    const props = renderMessages();
    fireEvent.click(screen.getByText('Your GM'));
    expect(screen.getByText('Roll for it.')).toBeTruthy();
    expect(props.read).toHaveBeenCalledWith('d1', 'brannoc', '02');
    const box = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.change(box, { target: { value: 'Rolling now' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(props.send).toHaveBeenCalledWith({
      clientId: expect.any(String),
      conversationId: 'd1',
      as: 'brannoc',
      text: 'Rolling now',
    });
    expect((box as HTMLTextAreaElement).value).toBe('');
  });

  it('sends a failed message again under its name, and a changed one under a new name (audit msg-player#3)', async () => {
    const props = renderMessages();
    const send = props.send as ReturnType<typeof vi.fn>;
    send.mockRejectedValueOnce(new Error('The link to the table dropped.'));
    fireEvent.click(screen.getByText('Your GM'));
    const box = screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'Once only' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await act(async () => {
      await Promise.resolve();
    });
    expect(box.value).toBe('Once only');
    const first = (send.mock.calls[0]![0] as MessageSend).clientId;
    send.mockRejectedValueOnce(new Error('No answer from the table. Try again.'));
    fireEvent.keyDown(box, { key: 'Enter' });
    await act(async () => {
      await Promise.resolve();
    });
    expect((send.mock.calls[1]![0] as MessageSend).clientId).toBe(first);
    fireEvent.change(box, { target: { value: 'Once only, changed' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect((send.mock.calls[2]![0] as MessageSend).clientId).not.toBe(first);
  });

  it('asks for the latest messages of a conversation the table sent empty (audit msg-player#12)', () => {
    const props = renderMessages({ list: [direct, { ...group, more: true }] });
    fireEvent.click(screen.getByText('Wren and the GM'));
    fireEvent.click(screen.getByRole('button', { name: 'Show older messages' }));
    expect(props.more).toHaveBeenCalledWith('g1', undefined);
  });

  it('keeps a reader scrolled up in place, and marks read only while the page is in sight', () => {
    const props: MessagesProps = {
      list: [direct],
      party,
      readers: ['brannoc'],
      offline: null,
      send: vi.fn(),
      start: vi.fn(),
      edit: vi.fn(),
      read: vi.fn(),
      more: vi.fn(),
      pictureUrl: () => '',
      variant: 'console',
    };
    const { rerender } = render(<Messages {...props} />);
    fireEvent.click(screen.getByText('Your GM'));
    const list = screen.getByRole('list', { name: 'Messages' });
    let height = 1000;
    Object.defineProperty(list, 'scrollHeight', { configurable: true, get: () => height });
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 200 });
    list.scrollTop = 100;
    fireEvent.scroll(list);
    const say = (id: string, from: string, more = false): TableConversation => ({
      ...direct,
      more,
      messages: [...direct.messages, { id, at: `2026-12-13T09:00:${id}.000Z`, from, text: id }],
    });
    // Someone else writes: the reader stays where they were.
    height = 1100;
    rerender(<Messages {...props} list={[say('10', 'gm')]} />);
    expect(list.scrollTop).toBe(100);
    // The reader's own message brings the end into sight.
    height = 1200;
    rerender(<Messages {...props} list={[say('11', 'brannoc')]} />);
    expect(list.scrollTop).toBe(1200);
    // Older messages loaded above keep the place.
    list.scrollTop = 0;
    fireEvent.scroll(list);
    height = 1500;
    const older = say('11', 'brannoc');
    rerender(
      <Messages
        {...props}
        list={[
          {
            ...older,
            messages: [
              { id: '00', at: '2026-12-13T08:59:00.000Z', from: 'gm', text: 'Earlier' },
              ...older.messages,
            ],
          },
        ]}
      />,
    );
    expect(list.scrollTop).toBe(300);
    // A page out of sight marks nothing read.
    const read = props.read as ReturnType<typeof vi.fn>;
    read.mockClear();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    rerender(<Messages {...props} list={[say('12', 'gm')]} />);
    expect(read).not.toHaveBeenCalled();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(read).toHaveBeenCalledWith('d1', 'brannoc', '12');
  });

  it('puts a message that did not go back, before anything typed since', async () => {
    let refuse!: (err: Error) => void;
    renderMessages({
      send: vi.fn(() => new Promise<void>((_resolve, reject) => (refuse = reject))),
    });
    fireEvent.click(screen.getByText('Your GM'));
    const box = screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'Rolling now' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(box.value).toBe('');
    fireEvent.change(box, { target: { value: 'and again' } });
    await act(async () => refuse(new Error('Your message was not kept. Try again.')));
    expect(box.value).toBe('Rolling now\nand again');
  });

  it('shows a message’s picture, and sends one with or without text', async () => {
    const withPicture: TableConversation = {
      ...direct,
      messages: [
        ...direct.messages,
        { id: '03', at: '2026-12-13T09:00:03.000Z', from: 'gm', attachment: { kind: 'picture' } },
      ],
    };
    const ready = {
      preview: 'data:image/png;base64,AAAA',
      table: { type: 'image/png' as const, data: 'AAAA' },
    };
    const preparePicture = vi.fn(async () => ready);
    const props = renderMessages({ list: [withPicture], preparePicture });
    expect(screen.getByText('GM: Picture')).toBeTruthy();
    fireEvent.click(screen.getByText('Your GM'));
    const img = screen.getByRole('img', { name: 'Picture from GM' });
    expect(img.getAttribute('src')).toBe('/m/d1/03');
    // One the table cannot give (swept from the campaign) says so instead of a broken image.
    fireEvent.error(img);
    expect(screen.queryByRole('img', { name: 'Picture from GM' })).toBeNull();
    expect(screen.getByText('Picture not available')).toBeTruthy();
    const file = new File([new Uint8Array([1])], 'map.png', { type: 'image/png' });
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } });
    await screen.findByRole('img', { name: 'Picture to send' });
    expect(preparePicture).toHaveBeenCalledWith(file);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(props.send).toHaveBeenCalledWith({
      clientId: expect.any(String),
      conversationId: 'd1',
      as: 'brannoc',
      text: '',
      picture: ready,
    });
    expect(screen.queryByRole('img', { name: 'Picture to send' })).toBeNull();
  });

  it('shows a roll as a card that says where it was made', () => {
    const withRolls: TableConversation = {
      ...direct,
      messages: [
        {
          id: '03',
          at: '2026-12-13T09:00:03.000Z',
          from: 'brannoc',
          attachment: {
            kind: 'roll',
            by: 'Brannoc',
            label: 'Stealth check: 1d20+7',
            expression: '1d20+7',
            total: 27,
            faces: '1d20: 20',
            outcome: 'crit',
            made: 'table',
          },
        },
        {
          id: '04',
          at: '2026-12-13T09:00:04.000Z',
          from: 'gm',
          text: 'Yours, from earlier',
          attachment: {
            kind: 'roll',
            by: 'Wren',
            label: '4d6kh3',
            expression: '4d6kh3',
            total: 15,
            faces: '4d6: 6, 5, 4, 1',
            made: 'private',
          },
        },
      ],
    };
    renderMessages({ list: [withRolls] });
    expect(screen.getByText('GM: Yours, from earlier')).toBeTruthy();
    fireEvent.click(screen.getByText('Your GM'));
    const cards = document.querySelectorAll('.talk-roll');
    expect(cards).toHaveLength(2);
    // The roller's own name is not said twice; someone else's is.
    expect(cards[0]!.textContent).toBe('27Stealth check: 1d20+71d20: 20Rolled at the table');
    expect(cards[0]!.classList.contains('crit')).toBe(true);
    expect(cards[1]!.textContent).toContain('Wren · 4d6kh3');
    expect(within(cards[1] as HTMLElement).getByText('Rolled privately')).toBeTruthy();
  });

  it('rolls dice into the conversation with what is written, and refuses what it cannot read', () => {
    const props = renderMessages({ rolls: true });
    fireEvent.click(screen.getByText('Your GM'));
    fireEvent.click(screen.getByRole('button', { name: 'Roll dice' }));
    const dice = screen.getByRole('textbox', { name: 'Dice to roll' });
    fireEvent.change(dice, { target: { value: 'two dice' } });
    fireEvent.click(screen.getByRole('button', { name: 'Roll' }));
    expect(screen.getByText(/^Cannot read/)).toBeTruthy();
    expect(props.send).not.toHaveBeenCalled();
    fireEvent.change(dice, { target: { value: '1d20+7' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), {
      target: { value: 'Sneaking ' },
    });
    fireEvent.submit(dice);
    // Enter twice is one roll.
    fireEvent.submit(dice);
    expect(props.send).toHaveBeenCalledTimes(1);
    expect(props.send).toHaveBeenCalledWith({
      clientId: expect.any(String),
      conversationId: 'd1',
      as: 'brannoc',
      text: 'Sneaking',
      roll: '1d20+7',
    });
    // Ready to roll again; the caption went with the roll.
    expect((dice as HTMLInputElement).value).toBe('1d20+7');
    expect((screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement).value).toBe(
      '',
    );
  });

  it('shares a roll into the conversation picked for it', () => {
    const sharing = {
      tableId: 'table-1',
      label: 'Stealth check: 1d20+7',
      expression: '1d20+7',
      total: 19,
      faces: '1d20: 12',
    };
    const shareTaken = vi.fn();
    const cancelShare = vi.fn();
    const props = renderMessages({ sharing, shareTaken, cancelShare });
    expect(screen.getByRole('status').textContent).toContain('pick a conversation');
    fireEvent.click(screen.getByText('Your GM'));
    expect(shareTaken).toHaveBeenCalled();
    expect(screen.getByText('Goes with your message, with where it was rolled.')).toBeTruthy();
    expect(document.querySelector('.talk-pending .talk-roll')?.textContent).toContain('19');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(props.send).toHaveBeenCalledWith({
      clientId: expect.any(String),
      conversationId: 'd1',
      as: 'brannoc',
      text: '',
      sharedRoll: sharing,
    });
  });

  it('shows a record as a card that opens to it, and to the Compendium when it is there', async () => {
    const opened = vi.fn();
    const findRecord = vi.fn(async () => opened);
    renderMessages({
      list: [
        {
          ...direct,
          messages: [
            {
              id: '03',
              at: '2026-12-13T09:00:03.000Z',
              from: 'gm',
              text: 'Take this',
              attachment: { kind: 'record', record: lantern },
            },
          ],
        },
      ],
      findRecord,
    });
    fireEvent.click(screen.getByText('Your GM'));
    const head = screen.getByRole('button', { name: /Greyford Lantern/ });
    expect(head.textContent).toContain('Adventuring gear · uncommon · magic');
    expect(head.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('It never goes out.')).toBeNull();
    fireEvent.click(head);
    expect(screen.getByText('It never goes out.')).toBeTruthy();
    expect(screen.getByText('Its light shows the way home.')).toBeTruthy();
    expect(findRecord).toHaveBeenCalledWith(lantern);
    fireEvent.click(await screen.findByRole('button', { name: 'Open in Compendium' }));
    expect(opened).toHaveBeenCalled();
  });

  it('shows a handout’s text and pictures, read from its markdown', () => {
    renderMessages({
      list: [
        {
          ...direct,
          messages: [
            {
              id: '04',
              at: '2026-12-13T09:00:04.000Z',
              from: 'gm',
              attachment: {
                kind: 'handout',
                title: 'Hesper’s letter',
                body: '## Dear friend\n\nThe **ferry** lied.\n\n![The seal](picture:0)\n\n![Lost](images/x.png)',
                pictures: [{ width: 40, height: 20 }],
              },
            },
          ],
        },
      ],
      pictureUrl: (c, m, index) => `/m/${c}/${m.id}${index ? `/${index}` : ''}`,
    });
    fireEvent.click(screen.getByText('Your GM'));
    expect(
      screen.getByRole('button', { name: /Hesper’s letter/ }).getAttribute('aria-expanded'),
    ).toBe('true');
    expect(screen.getByRole('heading', { name: 'Dear friend' })).toBeTruthy();
    expect(screen.getByText('ferry').tagName).toBe('STRONG');
    const seal = screen.getByRole('img', { name: 'The seal' });
    expect(seal.getAttribute('src')).toBe('/m/d1/04');
    expect(seal.getAttribute('width')).toBe('40');
    // A picture the handout does not carry shows its words.
    expect(screen.getByText('[Lost]')).toBeTruthy();
    // So does one the table cannot give.
    fireEvent.error(seal);
    expect(screen.queryByRole('img', { name: 'The seal' })).toBeNull();
    expect(screen.getByText('[The seal]')).toBeTruthy();
  });

  it('adds a record from a picker, says what sending shares, and sends it', () => {
    const pickers: AttachPicker[] = [
      {
        kind: 'record',
        label: 'Add a record',
        render: ({ pick }) => (
          <button
            type="button"
            onClick={() => pick({ record: { record: lantern, share: { kind: 'record' } } })}
          >
            Pick the lantern
          </button>
        ),
      },
      {
        kind: 'handout',
        label: 'Add a handout',
        render: ({ pick }) => (
          <button
            type="button"
            onClick={() => pick({ handout: { noteId: 'n1', title: 'Rumours' } })}
          >
            Pick a note
          </button>
        ),
      },
    ];
    const props = renderMessages({ readers: ['gm'], pickers });
    fireEvent.click(screen.getByText('Brannoc'));
    fireEvent.click(screen.getByRole('button', { name: 'Add a record' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pick the lantern' }));
    expect(screen.queryByRole('button', { name: 'Pick the lantern' })).toBeNull();
    expect(screen.getByRole('status').textContent).toContain(
      'This record isn’t shared with your players. Sending shares it with them.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Share this record and send' }));
    expect(props.send).toHaveBeenCalledWith({
      clientId: expect.any(String),
      conversationId: 'd1',
      as: 'gm',
      text: '',
      record: { record: lantern, share: { kind: 'record' } },
    });
    // A handout goes by its note.
    fireEvent.click(screen.getByRole('button', { name: 'Add a handout' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pick a note' }));
    expect(screen.getByRole('status').textContent).toContain('Rumours');
    fireEvent.click(screen.getByRole('button', { name: 'Remove the handout' }));
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add a handout' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pick a note' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(props.send).toHaveBeenLastCalledWith({
      clientId: expect.any(String),
      conversationId: 'd1',
      as: 'gm',
      text: '',
      noteId: 'n1',
    });
  });

  it('shows an item offered, with Add to inventory, Take or Take back as the reader may', () => {
    const offered: TableConversation = {
      ...group,
      messages: [
        {
          id: '05',
          at: '2026-12-13T09:00:05.000Z',
          from: 'gm',
          attachment: {
            kind: 'item',
            name: 'Greyford Lantern',
            quantity: 1,
            record: lantern,
            state: 'offered',
          },
        },
        {
          id: '06',
          at: '2026-12-13T09:00:06.000Z',
          from: 'brannoc',
          attachment: {
            kind: 'item',
            name: 'Rope',
            quantity: 2,
            from: { characterId: 'c', itemId: 'i' },
            state: 'offered',
          },
        },
      ],
    };
    const handItem = vi.fn();
    renderMessages({ list: [offered], handItem, takesToSheet: () => true });
    fireEvent.click(screen.getByText('Wren and the GM'));
    const [lamp, rope] = [...document.querySelectorAll('.talk-item')] as HTMLElement[];
    expect(lamp!.textContent).toContain('Offered');
    // A compendium item opens to its record.
    fireEvent.click(within(lamp!).getByRole('button', { name: /Greyford Lantern/ }));
    expect(lamp!.textContent).toContain('It never goes out.');
    fireEvent.click(within(lamp!).getByRole('button', { name: 'Add to inventory' }));
    expect(handItem).toHaveBeenCalledWith('g1', '05', 'brannoc', 'take');
    // The reader gave the rope: they can take it back, not take it.
    expect(rope!.textContent).toContain('2 × Rope');
    expect(within(rope!).queryByRole('button', { name: /Take$|Add to inventory/ })).toBeNull();
    fireEvent.click(within(rope!).getByRole('button', { name: 'Take back' }));
    expect(handItem).toHaveBeenCalledWith('g1', '06', 'brannoc', 'return');
  });

  it('lets a phone take an item to write down, and shows who took one', async () => {
    const items: TableConversation = {
      ...direct,
      messages: [
        {
          id: '05',
          at: '2026-12-13T09:00:05.000Z',
          from: 'gm',
          attachment: { kind: 'item', name: 'Rope', quantity: 1, state: 'offered' },
        },
        {
          id: '06',
          at: '2026-12-13T09:00:06.000Z',
          from: 'gm',
          attachment: {
            kind: 'item',
            name: 'Lamp',
            quantity: 1,
            state: 'taken',
            taken: { by: 'brannoc', at: '2026-12-13T09:01:00.000Z' },
          },
        },
      ],
    };
    const handItem = vi.fn();
    renderMessages({ list: [items], handItem, variant: 'phone' });
    fireEvent.click(screen.getByText('Your GM'));
    const [rope, lamp] = [...document.querySelectorAll('.talk-item')] as HTMLElement[];
    expect(rope!.textContent).toContain('Write it on your sheet.');
    fireEvent.click(within(rope!).getByRole('button', { name: 'Take' }));
    // A second tap before the table answers is not a second take.
    await act(async () => undefined);
    fireEvent.click(within(rope!).getByRole('button', { name: 'Take' }));
    expect(handItem).toHaveBeenCalledTimes(1);
    expect(handItem).toHaveBeenCalledWith('d1', '05', 'brannoc', 'take');
    expect(lamp!.textContent).toContain('You took it');
    expect(within(lamp!).queryByRole('button')).toBeNull();
  });

  it('gives an item from the sheet into one of the giver’s conversations, as many as asked', () => {
    const giving = {
      name: 'Torch',
      quantity: 1,
      max: 3,
      sheet: {
        item: {
          kind: 'item' as const,
          name: 'Torch',
          quantity: 1,
          from: { characterId: 'c', itemId: 'i' },
          state: 'offered' as const,
        },
        as: 'brannoc',
      },
    };
    const givingTaken = vi.fn();
    const props = renderMessages({ giving, givingTaken, cancelGiving: vi.fn() });
    expect(screen.getByRole('status').textContent).toContain('Give Torch: pick a conversation.');
    fireEvent.click(screen.getByText('Wren and the GM'));
    expect(givingTaken).toHaveBeenCalled();
    expect(screen.getByText(/leaves your sheet when someone takes it/)).toBeTruthy();
    const many = screen.getByRole('spinbutton', { name: 'How many' });
    fireEvent.change(many, { target: { value: '9' } });
    expect((many as HTMLInputElement).value).toBe('3');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(props.send).toHaveBeenCalledWith({
      clientId: expect.any(String),
      conversationId: 'g1',
      as: 'brannoc',
      text: '',
      item: { ...giving, quantity: 3 },
    });
  });

  it('gives a PC with no conversation yet a row to write to their GM from', () => {
    const props = renderMessages({ list: [] });
    fireEvent.click(screen.getByText('Write to your GM'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), {
      target: { value: 'Hello' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(props.send).toHaveBeenCalledWith({
      as: 'brannoc',
      text: 'Hello',
      clientId: expect.any(String),
    });
  });

  it('offers a given item once, though the first message to the GM opens the thread again', () => {
    const giving = {
      name: 'Torch',
      quantity: 1,
      max: 1,
      sheet: {
        item: {
          kind: 'item' as const,
          name: 'Torch',
          quantity: 1,
          from: { characterId: 'c', itemId: 'i' },
          state: 'offered' as const,
        },
        as: 'brannoc',
      },
    };
    const props: MessagesProps = {
      list: [],
      party,
      readers: ['brannoc'],
      offline: null,
      send: vi.fn(),
      start: vi.fn(),
      edit: vi.fn(),
      read: vi.fn(),
      more: vi.fn(),
      pictureUrl: () => '',
      variant: 'console',
      giving,
      givingTaken: vi.fn(),
      cancelGiving: vi.fn(),
    };
    const { rerender } = render(<Messages {...props} />);
    fireEvent.click(screen.getByText('Write to your GM'));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(props.send).toHaveBeenCalledWith(expect.objectContaining({ item: giving }));
    // The table answers with the new conversation; the item was taken from the sheet's request.
    rerender(<Messages {...props} giving={undefined} list={[direct]} />);
    expect(screen.getByText('The bridge creaks.')).toBeTruthy();
    expect(screen.queryByRole('spinbutton', { name: 'How many' })).toBeNull();
  });

  it('leaves nothing waiting in a conversation opened after a share was cancelled', () => {
    const roll = (total: number) => ({
      tableId: 'table-1',
      label: 'Stealth check: 1d20+7',
      expression: '1d20+7',
      total,
      faces: '1d20: 12',
    });
    const props: MessagesProps = {
      list: [direct, group],
      party,
      readers: ['brannoc'],
      offline: null,
      send: vi.fn(),
      start: vi.fn(),
      edit: vi.fn(),
      read: vi.fn(),
      more: vi.fn(),
      pictureUrl: () => '',
      variant: 'console',
      shareTaken: vi.fn(),
      cancelShare: vi.fn(),
    };
    const { rerender } = render(<Messages {...props} sharing={roll(19)} />);
    fireEvent.click(screen.getByText('Your GM'));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    // Another roll to share sends the view to the list; it is cancelled there.
    rerender(<Messages {...props} sharing={roll(7)} />);
    rerender(<Messages {...props} />);
    fireEvent.click(screen.getByText('Wren and the GM'));
    expect(document.querySelector('.talk-pending')).toBeNull();
  });

  it('writes as a PC the device still holds, after the one picked is let go', () => {
    const props: MessagesProps = {
      list: [direct, { ...group, title: 'Scouts' }],
      party,
      readers: ['brannoc', 'wren'],
      offline: null,
      send: vi.fn(),
      start: vi.fn(),
      edit: vi.fn(),
      read: vi.fn(),
      more: vi.fn(),
      pictureUrl: () => '',
      variant: 'console',
    };
    const { rerender } = render(<Messages {...props} />);
    fireEvent.click(screen.getByText('Scouts'));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'wren' } });
    // Wren is given to another device while the thread is open.
    rerender(<Messages {...props} readers={['brannoc']} />);
    const box = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.change(box, { target: { value: 'Still here' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(props.send).toHaveBeenCalledWith({
      clientId: expect.any(String),
      conversationId: 'g1',
      as: 'brannoc',
      text: 'Still here',
    });
  });

  it('starts a group as a PC the device still holds', () => {
    const props: MessagesProps = {
      list: [direct, group],
      party: [...party, { id: 'odo', name: 'Odo' }],
      readers: ['brannoc', 'wren'],
      offline: null,
      send: vi.fn(),
      start: vi.fn(),
      edit: vi.fn(),
      read: vi.fn(),
      more: vi.fn(),
      pictureUrl: () => '',
      variant: 'console',
    };
    const { rerender } = render(<Messages {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'wren' } });
    rerender(<Messages {...props} readers={['brannoc']} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Odo' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'First message' }), {
      target: { value: 'Plan?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(props.start).toHaveBeenCalledWith(
      expect.objectContaining({ as: 'brannoc', members: ['odo'] }),
    );
  });

  it('starts a group as a player, who needs a first message', () => {
    const props = renderMessages();
    fireEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    // The player's own PC is not offered: they are always in it.
    expect(screen.queryByRole('checkbox', { name: 'Brannoc' })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Wren' }));
    const start = screen.getByRole('button', { name: 'Start' }) as HTMLButtonElement;
    expect(start.disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: 'First message' }), {
      target: { value: 'Plan?' },
    });
    fireEvent.click(start);
    expect(props.start).toHaveBeenCalledWith({
      as: 'brannoc',
      members: ['wren'],
      title: '',
      text: 'Plan?',
    });
  });

  it('starts one conversation for a double click on Start', () => {
    let done: () => void = () => undefined;
    const start = vi.fn(() => new Promise<void>((r) => (done = r)));
    renderMessages({ start: start as MessagesProps['start'] });
    fireEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Wren' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'First message' }), {
      target: { value: 'Plan?' },
    });
    const button = screen.getByRole('button', { name: 'Start' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(start).toHaveBeenCalledTimes(1);
    expect((button as HTMLButtonElement).disabled).toBe(true);
    act(() => done());
  });

  it('shows the GM every conversation by its PCs, and keeps the composer shut while offline', () => {
    renderMessages({ readers: ['gm'], offline: 'Not at the table: messages are read-only.' });
    expect(screen.getByText('Brannoc')).toBeTruthy();
    expect(screen.getByText('Brannoc and Wren')).toBeTruthy();
    fireEvent.click(screen.getByText('Brannoc'));
    const box = screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
    expect(box.disabled).toBe(true);
  });

  it('lets the player who started a group add to it, keeping its members ticked', () => {
    const props = renderMessages({
      party: [...party, { id: 'pip', name: 'Pip' }],
    });
    fireEvent.click(screen.getByText('Wren and the GM'));
    fireEvent.click(screen.getByRole('button', { name: 'Add people' }));
    expect((screen.getByRole('checkbox', { name: 'Wren' }) as HTMLInputElement).disabled).toBe(
      true,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pip' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(props.edit).toHaveBeenCalledWith('g1', { members: ['pip'] });
  });
});
