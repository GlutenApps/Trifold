import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import type { ClientMessage, MessagePictureFile } from '@trifold/api';
import { fitTablePicture } from './picture';
import { sendId } from './connection';
import type {
  CompendiumRecord,
  Message,
  MessageItem as GivenItem,
  MessageRoll,
  Speaker,
} from '@trifold/schema';
import { MarkdownText, RecordView, recordKindLine } from './ReadOnly';
import {
  conversationName,
  handoutPictureIndex,
  itemLine,
  itemQuantity,
  itemStateText,
  messageSummary,
  latestFirst,
  speakerName,
  tableRollProblem,
  TABLE_ROLL_MAX_LENGTH,
  unreadFor,
  type SharedRoll,
  type TableConversation,
  TALK_PICTURE_EDGE,
  type TablePicture,
  type TalkMember,
  type RecordShareNeed,
} from '@trifold/rules';
import { CONVERSATION_TITLE_MAX, MESSAGE_TEXT_MAX } from '@trifold/schema';

/** How long Roll waits after a roll before it rolls again. */
const ROLL_PAUSE_MS = 1500;
/** How long an item's Take or Take back waits for the table before it may be pressed again. */
const ITEM_WAIT_MS = 5000;

/**
 * Messages (ADR 0103): the conversations one reader sees, a thread with its composer, and a new
 * conversation's form. The same view in three places: the GM console's dock tool, the player
 * console's, and the phone page's Messages tool; what it reads and how it sends come from the
 * place. `readers` is `['gm']` for the GM, else the PCs the device holds, each a member of its
 * own conversations; a player holding two PCs picks which one writes.
 */
export interface MessagesProps {
  list: readonly TableConversation[];
  /** The campaign's PCs: names, and who a conversation can be started with. */
  party: readonly TalkMember[];
  /**
   * Who a conversation can be started with or have added, when fewer than `party`: the GM's
   * console leaves out PCs that left the campaign or are not on the table, whose names old
   * conversations still show.
   */
  pickable?: readonly TalkMember[];
  readers: readonly Speaker[];
  /** Why nothing can be sent now, or null when it can. */
  offline: string | null;
  /** A message to a conversation; without `conversationId`, to `as`'s own conversation with the GM. */
  send(input: MessageSend): Promise<void> | void;
  /**
   * Makes a picture ready to send (ADR 0103): the GM's is copied into the campaign, a player's
   * fitted on the device. Null when it cannot be used. Without it, no picture can be added.
   */
  preparePicture?(file: Blob): Promise<PendingPicture | null>;
  /**
   * Where a message's picture is shown from, or a handout's `index`-th; none while it cannot be
   * fetched.
   */
  pictureUrl(conversationId: string, message: Message, index?: number): string | undefined;
  /**
   * More a message can carry (ADR 0103), each with its own composer button: a compendium record,
   * a note as a handout. The place draws the picker, which picks what waits to go.
   */
  pickers?: readonly AttachPicker[];
  /**
   * Opens a record sent in a message in this place's Compendium, when it has the record: null
   * when it does not, and the card offers nothing.
   */
  findRecord?(record: CompendiumRecord): Promise<(() => void) | null>;
  /**
   * Whether the composer has a dice button (ADR 0103): a roll made at the table, on the GM's
   * machine, and shown only in the conversation.
   */
  rolls?: boolean;
  /**
   * A roll from the roll log on its way into a conversation: the list asks which, and the one
   * picked opens with it ready to send. `shareTaken` says it was picked; `cancelShare` drops it.
   */
  sharing?: RollToShare | null;
  shareTaken?(): void;
  cancelShare?(): void;
  /**
   * An item from the player's sheet on its way into a conversation (ADR 0103), as a roll to
   * share is: the list asks which of the giver's conversations, and the one picked opens with it.
   */
  giving?: PendingItem | null;
  givingTaken?(): void;
  cancelGiving?(): void;
  /**
   * Takes a message's item as `as`, or takes back one `as` gave (ADR 0103). Without it, an item's
   * card offers neither.
   */
  handItem?(
    conversationId: string,
    messageId: string,
    as: Speaker,
    action: 'take' | 'return',
  ): Promise<void> | void;
  /** Whether an item `as` takes goes onto a Trifold sheet here (Add to inventory). */
  takesToSheet?(as: Speaker): boolean;
  /** A new conversation: the GM with one PC is that PC's own, anything else a group. */
  start(input: {
    as: Speaker;
    members: string[];
    title: string;
    text: string;
  }): Promise<void> | void;
  /** A group renamed or its members set (GM), or members added (the player who started it). */
  edit?(conversationId: string, change: { title?: string | null; members?: string[] }): void;
  read(conversationId: string, as: Speaker, upTo: string): void;
  /** Older messages than `before`; without it, the latest, for a conversation sent empty. */
  more(conversationId: string, before?: string): void;
  error?: string | null;
  clearError?(): void;
  /** Something Trifold did for the player that they should know of, not a failure. */
  notice?: string | null;
  clearNotice?(): void;
  variant: 'console' | 'phone';
  /** Changed to ask for the focus (a hotkey): the open composer, else the list. */
  focusKey?: number;
}

/** What a message is sent with: its text, and at most one thing beside it. */
export interface MessageSend {
  conversationId?: string;
  /** The send's name for the table's answer: the same when a failed send is tried again. */
  clientId?: string;
  as: Speaker;
  text: string;
  picture?: PendingPicture;
  /** An expression the table rolls into the conversation. */
  roll?: string;
  sharedRoll?: RollToShare;
  /** A compendium record, and what must be shared before it goes (the GM's to do). */
  record?: PendingRecord;
  /** One of the GM's notes, sent as a handout. */
  noteId?: string;
  /** An item given: from the compendium, by name, or from the player's sheet. */
  item?: PendingItem;
}

/**
 * An item to give (ADR 0103): the GM's from the compendium (`record`, with what the campaign
 * must share first) or by name; a player's from their sheet (`sheet`, as the table takes it, and
 * the PC who gives it). `max` is what the sheet has.
 */
export interface PendingItem {
  name: string;
  quantity: number;
  max?: number;
  record?: PendingRecord;
  sheet?: { item: GivenItem; as: string };
}

/** A record to send, and what the campaign must share first, when anything (ADR 0103). */
export interface PendingRecord {
  record: CompendiumRecord;
  share?: RecordShareNeed | null;
}

/** Something picked to go with the next message, from a picker. */
export type Picked =
  | { record: PendingRecord }
  | { handout: { noteId: string; title: string } }
  | { item: PendingItem };

/** A composer button that opens a picker for something a message can carry. */
export interface AttachPicker {
  kind: 'record' | 'handout' | 'item';
  /** The button's name: "Add a record", "Add a handout", "Give an item". */
  label: string;
  render(props: { pick(picked: Picked): void; close(): void }): ReactNode;
}

/**
 * A roll from a roll log to share (ADR 0103). `by` names who rolled when the GM shares it; a
 * player's is named for the character they write as, and a table roll by the table's own record.
 */
export type RollToShare = SharedRoll & { by?: string };

/** A picture made ready to go with the next message, and what shows it before it goes. */
export type PendingPicture = { preview: string } & (
  { file: MessagePictureFile } | { table: TablePicture & { width?: number; height?: number } }
);

/** A player's picture fitted on their device for a message (ADR 0103), and its preview. */
export async function prepareTablePicture(file: Blob): Promise<PendingPicture | null> {
  const fitted = await fitTablePicture(file, TALK_PICTURE_EDGE).catch(() => null);
  return fitted ? { table: fitted, preview: `data:${fitted.type};base64,${fitted.data}` } : null;
}

/** A message that did not go, put back before what was typed after it. */
function joinText(unsent: string, typed: string): string {
  return typed.trim() ? `${unsent}\n${typed}` : unsent;
}

/** A message from a player's device, with what it carries. */
export function tableMessageSend(
  input: MessageSend,
): Extract<ClientMessage, { type: 'messageSend' }> {
  const shared = input.sharedRoll ? sharedOnly(input.sharedRoll) : undefined;
  return {
    type: 'messageSend',
    as: input.as,
    text: input.text,
    ...(input.clientId ? { clientId: input.clientId } : {}),
    ...(input.conversationId ? { conversationId: input.conversationId } : {}),
    ...(input.picture && 'table' in input.picture ? { picture: input.picture.table } : {}),
    ...(input.roll ? { roll: input.roll } : {}),
    ...(shared ? { sharedRoll: shared } : {}),
    ...(input.record ? { record: input.record.record } : {}),
    ...(input.item?.sheet
      ? { item: { ...input.item.sheet.item, quantity: itemQuantity(input.item.quantity) } }
      : {}),
  };
}

/** A shared roll as the table takes it: who rolled is the table's to say. */
const sharedOnly = ({ by: _by, ...roll }: RollToShare): SharedRoll => roll;

/**
 * What waits to go with the next message: a picture, a roll shared from the roll log, a record
 * or a handout.
 */
type Pending = PendingPicture | { shared: RollToShare } | Picked;
const isPicture = (p: Pending | null): p is PendingPicture => !!p && 'preview' in p;

/** What a message sends for what waits to go with it. */
function carried(p: Pending | null): Partial<MessageSend> {
  if (!p) return {};
  if (isPicture(p)) return { picture: p };
  if ('shared' in p) return { sharedRoll: p.shared };
  if ('record' in p) return { record: p.record };
  if ('item' in p) return { item: p.item };
  return { noteId: p.handout.noteId };
}

/** What the campaign must share before what waits goes: a record's, or a compendium item's. */
function shareOf(p: Pending | null): RecordShareNeed | null {
  if (p && 'record' in p) return p.record.share ?? null;
  if (p && 'item' in p) return p.item.record?.share ?? null;
  return null;
}

/** What waits to go, as its Remove button names it. */
function pendingName(p: Pending | null): string {
  if (!p || isPicture(p)) return 'picture';
  if ('shared' in p) return 'roll';
  if ('item' in p) return 'item';
  return 'record' in p ? 'record' : 'handout';
}

/** The line beside what waits to go. */
function pendingNote(p: Pending | null, share: RecordShareNeed | null): string {
  if (share?.kind === 'book') {
    return `${share.name} isn’t shared with your players. Sending shares the book with them.`;
  }
  if (share?.kind === 'record') {
    return 'This record isn’t shared with your players. Sending shares it with them.';
  }
  if (p && 'shared' in p) return 'Goes with your message, with where it was rolled.';
  if (p && 'handout' in p) return 'A copy of the note as it is now goes with your message.';
  if (p && 'item' in p) {
    return p.item.sheet
      ? 'It leaves your sheet when someone takes it. Until then you can take it back.'
      : 'Offered until someone takes it. Until then you can take it back.';
  }
  return 'Goes with your message.';
}

/** What is open: the list, a conversation, a player's first message to the GM, or the form. */
type Open =
  | { kind: 'list' }
  | { kind: 'thread'; id: string }
  | { kind: 'direct'; pcId: string }
  | { kind: 'new' };

const timeText = (at: string) => {
  const d = new Date(at);
  const today = new Date().toDateString() === d.toDateString();
  return today
    ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
};

export function Messages(props: MessagesProps) {
  const { list, party, readers, variant } = props;
  const pickable = props.pickable ?? party;
  const gm = readers.includes('gm');
  const [open, setOpen] = useState<Open>({ kind: 'list' });
  // A shared roll or a given item, once a conversation is picked for it, goes into that
  // conversation's composer.
  const [carry, setCarry] = useState<Pending | null>(null);
  const { sharing, shareTaken, giving, givingTaken } = props;
  // A roll to share or an item to give asks which conversation: the list shows, whatever was open.
  useEffect(() => {
    if (sharing || giving) setOpen({ kind: 'list' });
  }, [sharing, giving]);
  /** The PC an item from a sheet is given by: only their conversations can take it. */
  const giver = giving?.sheet?.as;
  const pick = (next: Open) => {
    if (giving) {
      setCarry({ item: giving });
      givingTaken?.();
    } else if (sharing) {
      setCarry({ shared: sharing });
      shareTaken?.();
    } else {
      setCarry(null);
    }
    setOpen(next);
  };
  const names = useMemo(() => new Map(party.map((p) => [p.id, p.name] as const)), [party]);
  const nameOf = (id: string) => names.get(id) ?? 'Someone';
  const btn = variant === 'phone' ? 'pc-btn' : 'btn';

  // The reader a conversation is seen as: the GM, or the first held PC in it.
  const readerIn = (c: { members: readonly string[] }): Speaker | undefined =>
    gm ? 'gm' : readers.find((r) => c.members.includes(r));
  const title = (c: TableConversation) => {
    const reader = readerIn(c) ?? 'gm';
    const name = conversationName(c, reader, nameOf);
    // A player holding two PCs has two conversations with the GM.
    return !gm && c.kind === 'direct' && readers.length > 1 ? `${name} · ${nameOf(reader)}` : name;
  };

  const sorted = useMemo(() => latestFirst(list), [list]);
  const thread = open.kind === 'thread' ? list.find((c) => c.id === open.id) : undefined;
  // A player's first message to the GM starts their conversation: once it is there, it is open.
  const started =
    open.kind === 'direct'
      ? list.find((c) => c.kind === 'direct' && c.members[0] === open.pcId)
      : undefined;
  useEffect(() => {
    if (started) setOpen({ kind: 'thread', id: started.id });
  }, [started]);
  // A conversation this reader lost (a PC let go, or taken out of a group) closes.
  useEffect(() => {
    if (open.kind === 'thread' && !thread) setOpen({ kind: 'list' });
  }, [open, thread]);

  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (props.focusKey && open.kind === 'list') listRef.current?.focus();
    // Only a new request moves the focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.focusKey]);

  const banner = (
    <>
      {props.error && (
        <div className="banner error talk-error" role="alert">
          <span>{props.error}</span>
          {props.clearError && (
            <button type="button" className={`${btn} small`} onClick={props.clearError}>
              Dismiss
            </button>
          )}
        </div>
      )}
      {props.notice && (
        <div className="banner warn talk-error" role="status">
          <span>{props.notice}</span>
          {props.clearNotice && (
            <button type="button" className={`${btn} small`} onClick={props.clearNotice}>
              Dismiss
            </button>
          )}
        </div>
      )}
    </>
  );

  if (open.kind === 'new') {
    return (
      <div className={`talk talk-${variant}`}>
        {banner}
        <NewConversation {...props} btn={btn} gm={gm} onDone={() => setOpen({ kind: 'list' })} />
      </div>
    );
  }

  if (open.kind === 'thread' || open.kind === 'direct') {
    const c = thread;
    const pcId = open.kind === 'direct' ? open.pcId : undefined;
    const heading = c
      ? title(c)
      : readers.length > 1
        ? `Your GM · ${nameOf(pcId ?? '')}`
        : 'Your GM';
    return (
      <div className={`talk talk-${variant}`}>
        {banner}
        <Thread
          {...props}
          key={c?.id ?? pcId}
          conversation={c}
          directPc={pcId}
          heading={heading}
          nameOf={nameOf}
          btn={btn}
          gm={gm}
          carry={carry}
          onCarryTaken={() => setCarry(null)}
          onBack={() => {
            setCarry(null);
            setOpen({ kind: 'list' });
          }}
        />
      </div>
    );
  }

  // A held PC with no conversation with the GM yet still has a row to write to them from.
  const unstarted = gm
    ? []
    : readers.filter(
        (pc) =>
          (!giver || pc === giver) && !list.some((c) => c.kind === 'direct' && c.members[0] === pc),
      );
  const rows = giver ? sorted.filter((c) => c.members.includes(giver)) : sorted;
  return (
    <div className={`talk talk-${variant}`}>
      {banner}
      <div className="talk-bar">
        <button
          type="button"
          className={`${btn} primary`}
          onClick={() => setOpen({ kind: 'new' })}
          disabled={gm ? pickable.length === 0 : pickable.length < 2}
          title={!gm && pickable.length < 2 ? 'There is nobody else in the party yet' : undefined}
        >
          New conversation
        </button>
        {props.offline && <span className="muted small talk-offline">{props.offline}</span>}
      </div>
      {giving && (
        <div className="talk-sharing" role="status">
          <span>
            Give <strong>{itemLine(giving)}</strong>: pick a conversation.
          </span>
          {props.cancelGiving && (
            <button type="button" className={`${btn} small`} onClick={props.cancelGiving}>
              Cancel
            </button>
          )}
        </div>
      )}
      {sharing && !giving && (
        <div className="talk-sharing" role="status">
          <span>
            Share <strong>{sharing.total}</strong> · {sharing.label}: pick a conversation.
          </span>
          {props.cancelShare && (
            <button type="button" className={`${btn} small`} onClick={props.cancelShare}>
              Cancel
            </button>
          )}
        </div>
      )}
      <ul className="talk-list" aria-label="Conversations" tabIndex={-1} ref={listRef}>
        {unstarted.map((pc) => (
          <li key={`direct:${pc}`}>
            <button
              type="button"
              className="talk-row"
              onClick={() => pick({ kind: 'direct', pcId: pc })}
            >
              <span className="talk-row-name">
                {readers.length > 1 ? `Your GM · ${nameOf(pc)}` : 'Your GM'}
              </span>
              <span className="talk-row-last muted">Write to your GM</span>
            </button>
          </li>
        ))}
        {rows.map((c) => {
          const reader = readerIn(c);
          const unread = reader ? unreadFor(c, reader, readers) : 0;
          const last = c.messages.at(-1);
          return (
            <li key={c.id}>
              <button
                type="button"
                className={`talk-row${unread ? ' unread' : ''}`}
                data-conversation={c.id}
                // The count is in the name, so a screen reader says "Wren, 2 unread".
                aria-label={unread > 0 ? `${title(c)}, ${unread} unread` : undefined}
                onClick={() => pick({ kind: 'thread', id: c.id })}
              >
                <span className="talk-row-name">{title(c)}</span>
                {unread > 0 && (
                  <span className="talk-count" aria-hidden="true">
                    {unread}
                  </span>
                )}
                <span className="talk-row-last muted">
                  {last
                    ? `${speakerName(last.from, nameOf)}: ${messageSummary(last)}`
                    : 'No messages yet'}
                </span>
                {last && <span className="talk-row-at muted">{timeText(last.at)}</span>}
              </button>
            </li>
          );
        })}
        {rows.length === 0 && unstarted.length === 0 && (
          <li className="muted talk-empty">
            {gm
              ? 'No conversations yet. Start one with a player’s character, or a group.'
              : 'No conversations yet.'}
          </li>
        )}
      </ul>
    </div>
  );
}

function Thread(
  props: MessagesProps & {
    conversation: TableConversation | undefined;
    directPc: string | undefined;
    heading: string;
    nameOf(id: string): string;
    btn: string;
    gm: boolean;
    /** A shared roll or a given item the reader picked this conversation for. */
    carry: Pending | null;
    /** The composer has the carried roll or item: the list forgets it, so it goes once. */
    onCarryTaken(): void;
    onBack(): void;
  },
) {
  const { conversation: c, readers, nameOf, btn, gm, variant } = props;
  const writers = c
    ? gm
      ? (['gm'] as Speaker[])
      : readers.filter((r) => c.members.includes(r))
    : props.directPc
      ? [props.directPc]
      : [];
  // An item from a sheet is given by the PC whose sheet it is.
  const giver = props.carry && 'item' in props.carry ? props.carry.item.sheet?.as : undefined;
  const [chosen, setAs] = useState<Speaker>(
    giver && writers.includes(giver) ? giver : (writers[0] ?? 'gm'),
  );
  const [text, setText] = useState('');
  const [pending, setPending] = useState<Pending | null>(props.carry);
  // Who writes: an item from a sheet waiting to go is given by its own PC; otherwise the one
  // chosen while the device still holds it, or the first it holds (a PC let go, or given to
  // another device, with the thread open never writes here).
  const sheetGiver = pending && 'item' in pending ? pending.item.sheet?.as : undefined;
  const lockedTo = sheetGiver && writers.includes(sheetGiver) ? sheetGiver : undefined;
  const as: Speaker = lockedTo ?? (writers.includes(chosen) ? chosen : (writers[0] ?? 'gm'));
  // Taken once: the thread opened again (after a first message to the GM starts the
  // conversation, say) has nothing waiting to go.
  useEffect(() => {
    if (props.carry) props.onCarryTaken();
    // Only the carry this thread opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [rolling, setRolling] = useState(false);
  const [picking, setPicking] = useState<AttachPicker['kind'] | null>(null);
  const [dice, setDice] = useState('');
  const [rollProblem, setRollProblem] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [pictureProblem, setPictureProblem] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLOListElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const messages = c?.messages ?? [];
  const lastId = messages.at(-1)?.id;

  // Opening a conversation, and every message while it is open and the page is in sight, marks
  // it read: a phone in a pocket on a thread reads nothing.
  const { read } = props;
  const visible = usePageVisible();
  const readKey = c && visible ? `${c.id}:${lastId}:${JSON.stringify(c.read)}` : '';
  useEffect(() => {
    if (!c || !lastId || !visible) return;
    for (const w of writers) {
      const mark = c.read[w];
      if (!mark || mark < lastId) read(c.id, w, lastId);
    }
    // writers follow from c and readers, which readKey covers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readKey]);

  // The newest message in sight when the thread opens, and when one arrives while the reader is
  // at the end or it is their own; a reader scrolled up keeps their place. Older ones loaded
  // above keep it too. A picture arrives after its message, so one that loads while the reader
  // is at the end keeps them there.
  const atEnd = useRef(true);
  const firstId = messages[0]?.id;
  const shown = useRef<{
    first?: string | undefined;
    last?: string | undefined;
    height: number;
  } | null>(null);
  const lastFrom = messages.at(-1)?.from;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const before = shown.current;
    if (
      !before ||
      (before.last !== lastId && (atEnd.current || writers.includes(lastFrom ?? '')))
    ) {
      el.scrollTop = el.scrollHeight;
      atEnd.current = true;
    } else if (before.first !== firstId && before.last === lastId) {
      el.scrollTop += el.scrollHeight - before.height;
    }
    shown.current = { first: firstId, last: lastId, height: el.scrollHeight };
    // writers follow from the conversation, as lastId does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastId, firstId]);
  const followPicture = () => {
    const el = scroller.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  };
  useEffect(() => {
    if (props.focusKey) composer.current?.focus();
  }, [props.focusKey]);

  const canSend =
    !props.offline && !preparing && writers.length > 0 && (text.trim().length > 0 || !!pending);
  /** What the campaign must share before the record or item waiting goes (the GM's). */
  const share = shareOf(pending);
  const picker = picking ? props.pickers?.find((p) => p.kind === picking) : undefined;
  /**
   * The last send that failed, by what it held (audit msg-player#3): sent again unchanged, it
   * keeps its name, so a table that kept it already, its answer lost, does not keep it twice.
   */
  const failedSend = useRef<{ clientId: string; key: string; carried: unknown } | null>(null);
  const nameFor = (key: string, carriedNow: unknown) => {
    const last = failedSend.current;
    failedSend.current = null;
    return last && last.key === key && last.carried === carriedNow ? last.clientId : sendId();
  };
  const submit = () => {
    if (!canSend) return;
    const body = text;
    const sent = pending;
    const key = `text:${c?.id ?? ''}:${as}:${body.trim()}`;
    const clientId = nameFor(key, sent);
    setText('');
    setPending(null);
    void Promise.resolve(
      props.send({
        ...(c ? { conversationId: c.id } : {}),
        as,
        clientId,
        text: body.trim(),
        ...carried(sent),
      }),
    ).catch(() => {
      // Not sent: the text comes back, before anything typed since, and what it carried too.
      failedSend.current = { clientId, key, carried: sent };
      setText((now) => joinText(body, now));
      setPending((now) => now ?? sent);
    });
  };
  // A roll made at the table into this conversation, with what is written as its caption.
  const roll = () => {
    const expression = dice.trim();
    if (!expression || props.offline || writers.length === 0) return;
    // A second tap (or Enter) just after the first is not a second roll.
    if (Date.now() - rolledAt.current < ROLL_PAUSE_MS) return;
    const problem = tableRollProblem(expression);
    setRollProblem(problem);
    if (problem) return;
    rolledAt.current = Date.now();
    setRollPause(true);
    const body = text;
    // A roll tried again under the same name is not rolled again where it was already made.
    const key = `roll:${c?.id ?? ''}:${as}:${expression}:${body.trim()}`;
    const clientId = nameFor(key, null);
    setText('');
    void Promise.resolve(
      props.send({
        ...(c ? { conversationId: c.id } : {}),
        as,
        clientId,
        text: body.trim(),
        roll: expression,
      }),
    ).catch(() => {
      failedSend.current = { clientId, key, carried: null };
      rolledAt.current = 0;
      setRollPause(false);
      setText((now) => joinText(body, now));
    });
  };
  const rolledAt = useRef(0);
  const [rollPause, setRollPause] = useState(false);
  useEffect(() => {
    if (!rollPause) return;
    const t = window.setTimeout(() => setRollPause(false), ROLL_PAUSE_MS);
    return () => window.clearTimeout(t);
  }, [rollPause]);
  const { preparePicture } = props;
  const addPicture = (file: Blob) => {
    if (!preparePicture) return;
    setPreparing(true);
    setPictureProblem(null);
    void preparePicture(file)
      .then(
        (ready) => {
          if (ready) setPending(ready);
          else setPictureProblem('That picture can’t be used.');
        },
        () => setPictureProblem('That picture can’t be used.'),
      )
      .finally(() => setPreparing(false));
  };
  // A picture pasted into the box goes with the message (the GM's notes take one the same way).
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const file = [...e.clipboardData.files].find((f) => f.type.startsWith('image/'));
    if (!file || !preparePicture) return;
    e.preventDefault();
    addPicture(file);
  };
  const closed = !!props.offline || writers.length === 0;
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // On a computer Enter sends and Shift+Enter starts a line; a phone's Return is a line.
    if (variant === 'console' && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };
  const mayEdit =
    !!c && c.kind === 'group' && !!props.edit && (gm || writers.includes(c.startedBy));
  const memberLine = c
    ? c.kind === 'group'
      ? `${c.members.map(nameOf).join(', ')} and the GM`
      : null
    : null;

  return (
    <section className="talk-thread" aria-label={props.heading}>
      <header className="talk-head">
        <button
          type="button"
          className={variant === 'phone' ? 'pc-btn ghost' : 'chrome-btn'}
          aria-label="Back to conversations"
          title="Back to conversations"
          onClick={props.onBack}
        >
          <BackIcon />
        </button>
        <span className="talk-title">
          <strong>{props.heading}</strong>
          {memberLine && <span className="muted small">{memberLine}</span>}
        </span>
        {mayEdit && (
          <button
            type="button"
            className={`${btn} small`}
            aria-pressed={editing}
            onClick={() => setEditing((e) => !e)}
          >
            {gm ? 'Edit' : 'Add people'}
          </button>
        )}
      </header>
      {editing && c && props.edit && (
        <GroupEdit
          conversation={c}
          party={props.party}
          pickable={props.pickable ?? props.party}
          gm={gm}
          btn={btn}
          offline={props.offline}
          onSave={(change) => {
            props.edit?.(c.id, change);
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      )}
      <ol
        className="talk-messages"
        ref={scroller}
        aria-label="Messages"
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
        onLoadCapture={followPicture}
      >
        {c?.more && (
          <li className="talk-more">
            <button
              type="button"
              className={`${btn} small`}
              onClick={() => props.more(c.id, messages[0]?.id)}
            >
              Show older messages
            </button>
          </li>
        )}
        {messages.map((m) => (
          <MessageItem
            key={m.id}
            message={m}
            own={writers.includes(m.from)}
            nameOf={nameOf}
            picture={c && m.attachment ? props.pictureUrl(c.id, m) : undefined}
            handoutPicture={(index) => (c ? props.pictureUrl(c.id, m, index) : undefined)}
            findRecord={props.findRecord}
            btn={btn}
            items={
              c
                ? {
                    writers,
                    readers,
                    gm,
                    phone: variant === 'phone',
                    ...(props.handItem && !props.offline
                      ? {
                          hand: (who: Speaker, action: 'take' | 'return') =>
                            props.handItem?.(c.id, m.id, who, action),
                        }
                      : {}),
                    ...(props.takesToSheet ? { toSheet: props.takesToSheet } : {}),
                  }
                : undefined
            }
          />
        ))}
        {messages.length === 0 && (
          <li className="muted talk-empty">
            {gm ? 'Nothing here yet.' : 'Only your GM sees what you write here.'}
          </li>
        )}
      </ol>
      {(pending || preparing || pictureProblem) && (
        <div className="talk-pending" role="status">
          {isPicture(pending) && <img src={pending.preview} alt="Picture to send" />}
          {pending && 'shared' in pending && (
            <RollCard
              roll={{ ...pending.shared, kind: 'roll', by: pending.shared.by ?? '', made: 'table' }}
              pending
            />
          )}
          {pending && 'record' in pending && (
            <span className="talk-pending-what">
              <strong>{pending.record.record.displayName}</strong>
              <span className="muted small">{recordKindLine(pending.record.record)}</span>
            </span>
          )}
          {pending && 'handout' in pending && (
            <span className="talk-pending-what">
              <strong>{pending.handout.title}</strong>
              <span className="muted small">Handout</span>
            </span>
          )}
          {pending && 'item' in pending && (
            <span className="talk-pending-what talk-pending-item">
              <strong>{pending.item.name}</strong>
              <label className="talk-qty">
                <span className="muted small">How many</span>
                <input
                  type="number"
                  min={1}
                  max={pending.item.max ?? 9999}
                  value={pending.item.quantity}
                  onChange={(e) => {
                    const n = itemQuantity(Number(e.target.value));
                    const quantity = Math.min(n, pending.item.max ?? n);
                    setPending({ item: { ...pending.item, quantity } });
                  }}
                />
              </label>
            </span>
          )}
          <span className={`small${share ? ' talk-share-note' : ' muted'}`}>
            {preparing ? 'Adding the picture…' : (pictureProblem ?? pendingNote(pending, share))}
          </span>
          {(pending || pictureProblem) && (
            <button
              type="button"
              className={variant === 'phone' ? 'pc-btn ghost' : 'chrome-btn'}
              aria-label={`Remove the ${pendingName(pending)}`}
              title={`Remove the ${pendingName(pending)}`}
              onClick={() => {
                setPending(null);
                setPictureProblem(null);
              }}
            >
              <CrossIcon />
            </button>
          )}
        </div>
      )}
      {picker && (
        <div className="talk-picker">
          {picker.render({
            pick: (picked) => {
              setPending(picked);
              setPictureProblem(null);
              setPicking(null);
            },
            close: () => setPicking(null),
          })}
        </div>
      )}
      {rolling && (
        <form
          className="talk-rollbar"
          onSubmit={(e) => {
            e.preventDefault();
            roll();
          }}
        >
          <input
            type="text"
            aria-label="Dice to roll"
            placeholder="1d20+5, 2d6 adv"
            maxLength={TABLE_ROLL_MAX_LENGTH}
            value={dice}
            disabled={closed}
            autoFocus
            onChange={(e) => {
              setDice(e.target.value);
              setRollProblem(null);
            }}
          />
          <button type="submit" className={btn} disabled={closed || !dice.trim() || rollPause}>
            Roll
          </button>
          <span className={`small talk-rollbar-note${rollProblem ? ' problem' : ' muted'}`}>
            {rollProblem ?? 'Rolled at the table, seen only here. What you wrote goes with it.'}
          </span>
        </form>
      )}
      <div className="talk-compose">
        {writers.length > 1 && (
          <label className="talk-as">
            <span className="muted small">As</span>
            <select
              value={as}
              disabled={!!lockedTo}
              title={lockedTo ? 'The item goes from its own sheet' : undefined}
              onChange={(e) => setAs(e.target.value)}
            >
              {writers.map((w) => (
                <option key={w} value={w}>
                  {nameOf(w)}
                </option>
              ))}
            </select>
          </label>
        )}
        <textarea
          ref={composer}
          className="talk-input"
          aria-label="Message"
          placeholder={props.offline ?? 'Write a message'}
          rows={2}
          maxLength={MESSAGE_TEXT_MAX}
          value={text}
          disabled={closed}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          onPaste={onPaste}
        />
        {(props.pickers ?? []).map((p) => (
          <button
            key={p.kind}
            type="button"
            className={variant === 'phone' ? 'pc-btn' : 'chrome-btn'}
            aria-label={p.label}
            title={p.label}
            aria-pressed={picking === p.kind}
            disabled={closed}
            onClick={() => {
              setRolling(false);
              setPicking((k) => (k === p.kind ? null : p.kind));
            }}
          >
            {p.kind === 'record' ? (
              <RecordIcon />
            ) : p.kind === 'item' ? (
              <ItemIcon />
            ) : (
              <HandoutIcon />
            )}
          </button>
        ))}
        {props.rolls && (
          <button
            type="button"
            className={variant === 'phone' ? 'pc-btn' : 'chrome-btn'}
            aria-label="Roll dice"
            title="Roll dice"
            aria-pressed={rolling}
            disabled={closed}
            onClick={() => {
              setPicking(null);
              setRolling((r) => !r);
            }}
          >
            <DiceIcon />
          </button>
        )}
        {preparePicture && (
          <>
            <button
              type="button"
              className={variant === 'phone' ? 'pc-btn' : 'chrome-btn'}
              aria-label="Add a picture"
              title="Add a picture"
              disabled={closed || preparing}
              onClick={() => fileInput.current?.click()}
            >
              <PictureIcon />
            </button>
            <input
              ref={fileInput}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              aria-hidden="true"
              tabIndex={-1}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) addPicture(file);
              }}
            />
          </>
        )}
        <button type="button" className={`${btn} primary`} disabled={!canSend} onClick={submit}>
          {share?.kind === 'book'
            ? 'Share the book and send'
            : share?.kind === 'record'
              ? 'Share this record and send'
              : 'Send'}
        </button>
      </div>
    </section>
  );
}

/** What an item's card needs to offer Take, Add to inventory or Take back. */
interface ItemHands {
  /** Who this reader writes as here. */
  writers: readonly Speaker[];
  readers: readonly Speaker[];
  gm: boolean;
  phone: boolean;
  hand?(as: Speaker, action: 'take' | 'return'): Promise<void> | void;
  toSheet?(as: Speaker): boolean;
}

function MessageItem({
  message: m,
  own,
  nameOf,
  picture,
  handoutPicture,
  findRecord,
  btn,
  items,
}: {
  message: Message;
  own: boolean;
  nameOf(id: string): string;
  picture: string | undefined;
  handoutPicture(index: number): string | undefined;
  findRecord: MessagesProps['findRecord'];
  btn: string;
  items: ItemHands | undefined;
}) {
  const [large, setLarge] = useState(false);
  // A picture the table could not give (swept from the campaign, say) says so instead.
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null);
  const shown = m.attachment?.kind === 'picture';
  const broken = !!picture && brokenSrc === picture;
  const rolled = m.attachment?.kind === 'roll' ? m.attachment : undefined;
  return (
    <li className={`talk-msg${own ? ' own' : ''}${m.from === 'gm' ? ' gm' : ''}`}>
      <span className="talk-msg-head">
        <strong>{speakerName(m.from, nameOf)}</strong>
        <time className="muted" dateTime={m.at}>
          {timeText(m.at)}
        </time>
      </span>
      {shown &&
        (picture && !broken ? (
          <button
            type="button"
            className={`talk-pic${large ? ' large' : ''}`}
            aria-pressed={large}
            aria-label={large ? 'Show the picture smaller' : 'Show the picture larger'}
            onClick={() => setLarge((l) => !l)}
          >
            <img
              src={picture}
              alt={`Picture from ${speakerName(m.from, nameOf)}`}
              onError={() => setBrokenSrc(picture)}
              {...(m.attachment?.kind === 'picture' && m.attachment.width && m.attachment.height
                ? { width: m.attachment.width, height: m.attachment.height }
                : {})}
            />
          </button>
        ) : (
          <span className="muted small talk-pic-missing">
            {broken ? 'Picture not available' : 'Picture (shown at the table)'}
          </span>
        ))}
      {m.text && <span className="talk-msg-text">{m.text}</span>}
      {rolled && <RollCard roll={rolled} sender={speakerName(m.from, nameOf)} />}
      {m.attachment?.kind === 'record' && (
        <RecordCard record={m.attachment.record} findRecord={findRecord} btn={btn} />
      )}
      {m.attachment?.kind === 'handout' && (
        <HandoutCard handout={m.attachment} picture={handoutPicture} />
      )}
      {m.attachment?.kind === 'item' && (
        <ItemCard
          item={m.attachment}
          from={m.from}
          nameOf={nameOf}
          hands={items}
          findRecord={findRecord}
          btn={btn}
        />
      )}
    </li>
  );
}

/**
 * A roll in a conversation (ADR 0103), shaped like a table roll's float (ADR 0099): the total,
 * what it was, the faces, and where it was made, so the GM knows which rolls to trust.
 */
function RollCard({
  roll,
  sender,
  pending,
}: {
  roll: MessageRoll;
  /** Who sent the message, so a roll by someone else (the GM sharing theirs) names them. */
  sender?: string;
  /** Not sent yet: where it was made is the table's to say. */
  pending?: boolean;
}) {
  const by = roll.by && roll.by !== sender ? roll.by : null;
  return (
    <div className={`talk-roll${roll.outcome ? ` ${roll.outcome}` : ''}`}>
      <span className="talk-roll-total">{roll.total}</span>
      <span className="talk-roll-body">
        <span className="talk-roll-label">
          {by && <strong>{by} · </strong>}
          {roll.label}
        </span>
        {roll.faces && <span className="muted small">{roll.faces}</span>}
        {!pending && (
          <span
            className={`small talk-roll-made ${roll.made}`}
            title={
              roll.made === 'table'
                ? 'Made on the GM’s Trifold'
                : 'Made on the player’s own computer and shared, not made at the table'
            }
          >
            {roll.made === 'table' ? 'Rolled at the table' : 'Rolled privately'}
          </span>
        )}
      </span>
    </div>
  );
}

/**
 * A compendium record in a message (ADR 0103): its name and kind, opening to the whole record as
 * it was sent, and to it in this place's Compendium when the place has it.
 */
function RecordCard({
  record,
  findRecord,
  btn,
}: {
  record: CompendiumRecord;
  findRecord: MessagesProps['findRecord'];
  btn: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="talk-attached talk-record">
      <button
        type="button"
        className="talk-attached-head"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <strong>{record.displayName}</strong>
        <span className="muted small">{recordKindLine(record)}</span>
      </button>
      {open && (
        <div className="talk-attached-body">
          <RecordCardBody record={record} findRecord={findRecord} btn={btn} />
        </div>
      )}
    </div>
  );
}

/** A record as a message carries it, and Open in Compendium when this place has it. */
function RecordCardBody({
  record,
  findRecord,
  btn,
}: {
  record: CompendiumRecord;
  findRecord: MessagesProps['findRecord'];
  btn: string;
}) {
  const [openHere, setOpenHere] = useState<(() => void) | null>(null);
  useEffect(() => {
    if (!findRecord) return;
    let stale = false;
    void findRecord(record)
      .catch(() => null)
      .then((go) => {
        if (!stale) setOpenHere(() => go);
      });
    return () => {
      stale = true;
    };
  }, [findRecord, record]);
  return (
    <>
      <RecordView record={record} />
      {openHere && (
        <button type="button" className={`${btn} small`} onClick={openHere}>
          Open in Compendium
        </button>
      )}
    </>
  );
}

/**
 * An item given in a message (ADR 0103): what and how many, where it is now, and what this reader
 * can do while it is offered: take it (onto their Trifold sheet, Add to inventory), or, as its
 * giver, take it back. A compendium item opens to its record.
 */
function ItemCard({
  item,
  from,
  nameOf,
  hands,
  findRecord,
  btn,
}: {
  item: GivenItem;
  from: Speaker;
  nameOf(id: string): string;
  hands: ItemHands | undefined;
  findRecord: MessagesProps['findRecord'];
  btn: string;
}) {
  const [open, setOpen] = useState(false);
  // Busy from a tap until the item's state changes, the table refuses, or a while passes: a
  // second tap before the table answers is not a second take.
  const [busyAt, setBusyAt] = useState<string | null>(null);
  const busy = busyAt === item.state;
  const acting = useRef(false);
  useEffect(() => {
    acting.current = busy;
    if (!busy) return;
    const t = window.setTimeout(() => setBusyAt(null), ITEM_WAIT_MS);
    return () => window.clearTimeout(t);
  }, [busy]);
  const who = (s: Speaker) => (s === 'gm' ? 'the GM' : nameOf(s));
  const state = itemStateText(item, who, hands?.readers ?? []);
  const writers = hands?.writers ?? [];
  const gave = writers.includes(from);
  const taker = writers.find((w) => w !== from);
  const hand = hands?.hand;
  const act = (as: Speaker, action: 'take' | 'return') => {
    if (!hand || acting.current) return;
    acting.current = true;
    setBusyAt(item.state);
    void Promise.resolve(hand(as, action)).catch(() => {
      acting.current = false;
      setBusyAt(null);
    });
  };
  const toSheet = !!taker && !!hands?.toSheet?.(taker);
  const record = item.record;
  return (
    <div className={`talk-attached talk-item ${item.state}`}>
      {record ? (
        <button
          type="button"
          className="talk-attached-head"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          <strong>{itemLine(item)}</strong>
          <span className="muted small">{recordKindLine(record)}</span>
        </button>
      ) : (
        <span className="talk-attached-head">
          <strong>{itemLine(item)}</strong>
          <span className="muted small">Item</span>
        </span>
      )}
      {open && record && (
        <div className="talk-attached-body">
          <RecordCardBody record={record} findRecord={findRecord} btn={btn} />
        </div>
      )}
      <div className="talk-item-state">
        <span className={`small talk-item-${item.state}`}>{state}</span>
        {item.state === 'offered' && hand && gave && (
          <button
            type="button"
            className={`${btn} small`}
            disabled={busy}
            onClick={() => act(from, 'return')}
          >
            Take back
          </button>
        )}
        {item.state === 'offered' && hand && !gave && taker && (
          <>
            <button
              type="button"
              className={`${btn} small primary`}
              disabled={busy}
              onClick={() => act(taker, 'take')}
            >
              {toSheet ? 'Add to inventory' : 'Take'}
            </button>
            {!toSheet && !hands?.gm && <span className="muted small">Write it on your sheet.</span>}
          </>
        )}
      </div>
    </div>
  );
}

/** One of the GM's notes as a handout (ADR 0103): its title, opening to its text and pictures. */
function HandoutCard({
  handout,
  picture,
}: {
  handout: Extract<NonNullable<Message['attachment']>, { kind: 'handout' }>;
  picture(index: number): string | undefined;
}) {
  const [open, setOpen] = useState(true);
  return (
    <div className="talk-attached talk-handout">
      <button
        type="button"
        className="talk-attached-head"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="muted small">Handout</span>
        <strong>{handout.title}</strong>
      </button>
      {open && (
        <div className="talk-attached-body talk-handout-text">
          <MarkdownText
            markdown={handout.body}
            picture={(src) => {
              const index = handoutPictureIndex(src);
              const url = index === undefined ? undefined : picture(index);
              const size = index === undefined ? undefined : handout.pictures[index];
              return url
                ? {
                    url,
                    ...(size?.width ? { width: size.width } : {}),
                    ...(size?.height ? { height: size.height } : {}),
                  }
                : undefined;
            }}
          />
        </div>
      )}
    </div>
  );
}

function Picks({
  party,
  picked,
  fixed,
  onToggle,
}: {
  party: readonly TalkMember[];
  picked: ReadonlySet<string>;
  /** Members shown ticked that cannot be taken off. */
  fixed?: ReadonlySet<string>;
  onToggle(id: string): void;
}) {
  return (
    <fieldset className="talk-picks">
      <legend className="muted small">With</legend>
      {party.map((p) => (
        <label key={p.id} className="talk-pick">
          <input
            type="checkbox"
            checked={picked.has(p.id) || !!fixed?.has(p.id)}
            disabled={!!fixed?.has(p.id)}
            onChange={() => onToggle(p.id)}
          />
          <span>{p.name}</span>
        </label>
      ))}
    </fieldset>
  );
}

const toggled = (set: ReadonlySet<string>, id: string) => {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
};

function NewConversation(props: MessagesProps & { btn: string; gm: boolean; onDone(): void }) {
  const { readers, btn, gm } = props;
  const party = props.pickable ?? props.party;
  const [chosen, setAs] = useState<Speaker>(gm ? 'gm' : (readers[0] ?? 'gm'));
  const as: Speaker = gm ? 'gm' : readers.includes(chosen) ? chosen : (readers[0] ?? 'gm');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const choices = gm ? party : party.filter((p) => p.id !== as);
  const members = [...picked].filter((id) => choices.some((p) => p.id === id));
  const group = gm ? members.length > 1 : members.length > 0;
  // A player's group needs its first message to start; the GM may start one empty.
  const ready = !props.offline && members.length > 0 && (gm || text.trim().length > 0);
  const [starting, setStarting] = useState(false);
  const startingNow = useRef(false);
  const submit = () => {
    if (!ready || startingNow.current) return;
    // One conversation for a double click on Start.
    startingNow.current = true;
    setStarting(true);
    void Promise.resolve(
      props.start({ as, members, title: group ? title.trim() : '', text: text.trim() }),
    ).then(props.onDone, () => {
      startingNow.current = false;
      setStarting(false);
    });
  };
  return (
    <section className="talk-new" aria-label="New conversation">
      <header className="talk-head">
        <button
          type="button"
          className={props.variant === 'phone' ? 'pc-btn ghost' : 'chrome-btn'}
          aria-label="Back to conversations"
          title="Back to conversations"
          onClick={props.onDone}
        >
          <BackIcon />
        </button>
        <strong className="talk-title">New conversation</strong>
      </header>
      {!gm && readers.length > 1 && (
        <label className="talk-as">
          <span className="muted small">As</span>
          <select value={as} onChange={(e) => setAs(e.target.value)}>
            {readers.map((r) => (
              <option key={r} value={r}>
                {party.find((p) => p.id === r)?.name ?? 'Someone'}
              </option>
            ))}
          </select>
        </label>
      )}
      <Picks party={choices} picked={picked} onToggle={(id) => setPicked((s) => toggled(s, id))} />
      <p className="muted small">
        {gm
          ? group
            ? 'A group: everyone ticked, and you.'
            : 'One character: their own conversation with you.'
          : 'Your GM is in every conversation.'}
      </p>
      {group && (
        <label className="talk-field">
          <span className="muted small">Name (optional)</span>
          <input
            type="text"
            value={title}
            maxLength={CONVERSATION_TITLE_MAX}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
      )}
      <textarea
        className="talk-input"
        aria-label="First message"
        placeholder={gm ? 'First message (optional)' : 'First message'}
        rows={3}
        maxLength={MESSAGE_TEXT_MAX}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="talk-actions">
        <button type="button" className={btn} onClick={props.onDone}>
          Cancel
        </button>
        <button
          type="button"
          className={`${btn} primary`}
          disabled={!ready || starting}
          onClick={submit}
        >
          Start
        </button>
      </div>
      {props.offline && <p className="muted small">{props.offline}</p>}
    </section>
  );
}

function GroupEdit({
  conversation: c,
  party,
  pickable,
  gm,
  btn,
  offline,
  onSave,
  onCancel,
}: {
  conversation: TableConversation;
  party: readonly TalkMember[];
  pickable: readonly TalkMember[];
  gm: boolean;
  btn: string;
  offline: string | null;
  onSave(change: { title?: string | null; members?: string[] }): void;
  onCancel(): void;
}) {
  const [title, setTitle] = useState(c.title ?? '');
  // The GM sets the members; the player who started the group can only add.
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set(gm ? c.members : []));
  const fixed = gm ? undefined : new Set(c.members);
  const members = gm ? [...picked] : [...c.members, ...picked];
  const save = () =>
    onSave(gm ? { title: title.trim() || null, members } : { members: [...picked] });
  return (
    <div className="talk-edit">
      {gm && (
        <label className="talk-field">
          <span className="muted small">Name</span>
          <input
            type="text"
            value={title}
            maxLength={CONVERSATION_TITLE_MAX}
            placeholder="Called by its members’ names"
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
      )}
      <Picks
        party={[
          ...pickable,
          // A member who can no longer be picked stays listed, so the GM can take them off.
          ...party.filter((p) => c.members.includes(p.id) && !pickable.some((q) => q.id === p.id)),
        ]}
        picked={picked}
        {...(fixed ? { fixed } : {})}
        onToggle={(id) => setPicked((s) => toggled(s, id))}
      />
      <div className="talk-actions">
        <button type="button" className={btn} onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className={`${btn} primary`}
          disabled={!!offline || members.length === 0 || (!gm && picked.size === 0)}
          onClick={save}
        >
          Save
        </button>
      </div>
    </div>
  );
}

/** The back chevron: drawn here, as this view is shared with the phone page. */
function BackIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M15 6l-6 6 6 6" />
    </svg>
  );
}

function PictureIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4" />
      <circle cx="15.5" cy="9" r="1.5" />
    </svg>
  );
}

function DiceIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 2.5l8.5 4.9v9.2L12 21.5l-8.5-4.9V7.4z" />
      <path d="M12 2.5v6M3.5 7.4L12 8.5l8.5-1.1M12 8.5l-5 8.6h10z" />
    </svg>
  );
}

function RecordIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 5.5A2.5 2.5 0 0 1 7.5 3H19v14H7.5A2.5 2.5 0 0 0 5 19.5z" />
      <path d="M5 19.5A2.5 2.5 0 0 0 7.5 22H19v-5" />
    </svg>
  );
}

function HandoutIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 3h9l4 4v14H6z" />
      <path d="M14 3v5h5M9 12h7M9 16h7" />
    </svg>
  );
}

function ItemIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 8h14l-1 12H6z" />
      <path d="M9 8V6a3 3 0 0 1 6 0v2" />
    </svg>
  );
}

function CrossIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

/** Whether the page is in sight (not a hidden tab, nor a phone in a pocket). */
function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden');
  useEffect(() => {
    const changed = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', changed);
    return () => document.removeEventListener('visibilitychange', changed);
  }, []);
  return visible;
}
