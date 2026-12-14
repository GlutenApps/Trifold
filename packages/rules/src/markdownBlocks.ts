/**
 * A note's markdown read into blocks, for showing it where the notes editor is not (ADR 0103: a
 * handout on a phone, and in either console's conversations). It reads what the notes editor
 * writes (headings, paragraphs, lists, quotes, rules, code, tables and pictures) with bold,
 * italic, struck and code text. A link keeps only its text: a handout opens nothing. Anything
 * else is kept as the text it is, so nothing the GM wrote is lost.
 */

export interface TextSpan {
  text: string;
  bold?: true;
  italic?: true;
  strike?: true;
  code?: true;
}
export interface PictureSpan {
  picture: { src: string; alt: string };
}
export type Span = TextSpan | PictureSpan;

export type MarkdownBlock =
  | { kind: 'heading'; level: number; spans: Span[] }
  | { kind: 'paragraph'; spans: Span[] }
  | { kind: 'list'; ordered: boolean; start: number; items: MarkdownBlock[][] }
  | { kind: 'quote'; blocks: MarkdownBlock[] }
  | { kind: 'rule' }
  | { kind: 'code'; text: string }
  | { kind: 'table'; head: Span[][]; rows: Span[][][] }
  | { kind: 'picture'; src: string; alt: string };

// Linear on any line: the closing hashes and spaces are taken off with string code
// (`headingText`), never by a pattern with runs of spaces on both sides of the text.
const HEADING = /^(#{1,6})\s+(.*)$/;
const RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
const FENCE = /^ {0,3}(```|~~~)/;
const QUOTE = /^ {0,3}>\s?/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_ROW = /^\s*\|/;
const TABLE_RULE = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;
const PICTURE_ALONE = /^\s*!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)\s*$/;

const indentOf = (line: string) => (line.match(/^\s*/)?.[0] ?? '').replace(/\t/g, '    ').length;

/**
 * Quotes and lists nested deeper than this are read as plain text: what a note or a book holds
 * is a few levels deep, and reading each level again is what a crafted text would use to run
 * the reader out of stack.
 */
const MAX_DEPTH = 12;

/**
 * Text longer than this in one paragraph, heading or cell is kept as plain text, unmarked. The
 * inline patterns cost the square of a text's length when it is full of openers with no
 * closers; honest paragraphs are far shorter (the longest in either SRD is about 5,400
 * characters), and a text from someone else must not hold up the window that shows it.
 */
const INLINE_MAX = 8_000;

/**
 * A text longer than this is read with no inline marks at all, so many paragraphs each under
 * `INLINE_MAX` cannot add up either. A GM's handout is at most 60,000 characters
 * (HANDOUT_TEXT_MAX), and a book's longest rule far less.
 */
const MARKED_MAX = 100_000;

type Inline = (text: string) => Span[];
const plain: Inline = (text) => (text ? [{ text }] : []);

/**
 * Reads markdown into blocks. Never throws: a text it cannot read comes back as one paragraph
 * of its own words.
 */
/** A picture inside a line: `![alt](path)`, with an optional title. */
const INLINE_PICTURE = /!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/.source;

export function markdownBlocks(markdown: string): MarkdownBlock[] {
  try {
    const inline: Inline = markdown.length > MARKED_MAX ? plain : (text) => markdownInline(text);
    return readBlocks(markdown.replace(/\r\n?/g, '\n').split('\n'), 0, inline);
  } catch {
    return markdown.trim() ? [{ kind: 'paragraph', spans: [{ text: markdown }] }] : [];
  }
}

/** A heading's text without the closing hashes the notes editor may leave after it. */
function headingText(rest: string): string {
  const t = rest.trimEnd();
  let end = t.length;
  while (end > 0 && t[end - 1] === '#') end--;
  // Hashes close the heading only when they stand apart from its text (`## Title ##`).
  if (end === t.length || (end > 0 && !/\s/.test(t[end - 1]!))) return t;
  return t.slice(0, end).trimEnd();
}

function startsBlock(line: string, next: string | undefined): boolean {
  return (
    HEADING.test(line) ||
    RULE.test(line) ||
    FENCE.test(line) ||
    QUOTE.test(line) ||
    ITEM.test(line) ||
    (TABLE_ROW.test(line) && next !== undefined && TABLE_RULE.test(next))
  );
}

function readBlocks(lines: string[], depth: number, inline: Inline): MarkdownBlock[] {
  if (depth > MAX_DEPTH) {
    const text = joinLines(lines.filter((l) => l.trim()));
    return text ? [{ kind: 'paragraph', spans: inline(text) }] : [];
  }
  const blocks: MarkdownBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trimStart().startsWith(fence[1]!))
        body.push(lines[i++]!);
      i++;
      blocks.push({ kind: 'code', text: body.join('\n') });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({
        kind: 'heading',
        level: heading[1]!.length,
        spans: inline(headingText(heading[2]!)),
      });
      i++;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ kind: 'rule' });
      i++;
      continue;
    }
    if (QUOTE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && lines[i]!.trim() && QUOTE.test(lines[i]!)) {
        inner.push(lines[i++]!.replace(QUOTE, ''));
      }
      blocks.push({ kind: 'quote', blocks: readBlocks(inner, depth + 1, inline) });
      continue;
    }
    if (ITEM.test(line)) {
      i = readList(lines, i, blocks, depth, inline);
      continue;
    }
    if (TABLE_ROW.test(line) && i + 1 < lines.length && TABLE_RULE.test(lines[i + 1]!)) {
      const head = cells(line, inline);
      const rows: Span[][][] = [];
      i += 2;
      while (i < lines.length && TABLE_ROW.test(lines[i]!)) rows.push(cells(lines[i++]!, inline));
      blocks.push({ kind: 'table', head, rows });
      continue;
    }
    const alone = PICTURE_ALONE.exec(line);
    if (alone) {
      blocks.push({ kind: 'picture', alt: alone[1]!, src: alone[2]! });
      i++;
      continue;
    }
    const text: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim() &&
      !(text.length && startsBlock(lines[i]!, lines[i + 1]))
    ) {
      text.push(lines[i++]!);
    }
    blocks.push({ kind: 'paragraph', spans: inline(joinLines(text)) });
  }
  return blocks;
}

/** A paragraph's lines as one text: a soft break is a space, a hard one a new line. */
function joinLines(lines: string[]): string {
  return lines
    .map((l, n) => {
      const last = n === lines.length - 1;
      const t = l.trim();
      if (last) return t;
      if (/ {2,}$/.test(l) || t.endsWith('\\')) return `${t.replace(/\\$/, '')}\n`;
      return `${t} `;
    })
    .join('');
}

/** A list from line `i`: its items at one indent, each read again with its own lines. */
function readList(
  lines: string[],
  start: number,
  out: MarkdownBlock[],
  depth: number,
  inline: Inline,
): number {
  const first = ITEM.exec(lines[start]!)!;
  const base = indentOf(lines[start]!);
  const ordered = /\d/.test(first[2]!);
  const items: MarkdownBlock[][] = [];
  let i = start;
  while (i < lines.length) {
    const m = ITEM.exec(lines[i]!);
    if (!m || indentOf(lines[i]!) !== base || /\d/.test(m[2]!) !== ordered) break;
    const own: string[] = [m[3]!];
    // Where the item's own text starts: its further lines are read from there.
    const inner = base + m[2]!.length + 1;
    i++;
    while (i < lines.length) {
      const l = lines[i]!;
      if (!l.trim()) {
        // A blank line ends the item unless more of it, indented, follows.
        const next = lines[i + 1];
        if (next !== undefined && next.trim() && indentOf(next) > base) {
          own.push('');
          i++;
          continue;
        }
        break;
      }
      if (indentOf(l) > base) {
        own.push(l.slice(Math.min(indentOf(l), Math.max(inner, base + 2))));
        i++;
        continue;
      }
      // A line not indented that is no new block carries the item's paragraph on.
      if (!startsBlock(l, lines[i + 1]) && own[own.length - 1]!.trim()) {
        own.push(l);
        i++;
        continue;
      }
      break;
    }
    items.push(readBlocks(own, depth + 1, inline));
    if (i < lines.length && !lines[i]!.trim()) {
      const next = lines[i + 1];
      const nm = next !== undefined ? ITEM.exec(next) : null;
      if (nm && indentOf(next!) === base && /\d/.test(nm[2]!) === ordered) i++;
    }
  }
  out.push({
    kind: 'list',
    ordered,
    start: ordered ? Number.parseInt(first[2]!, 10) || 1 : 1,
    items,
  });
  return i;
}

function cells(line: string, inline: Inline): Span[][] {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1);
  return t.split(/(?<!\\)\|/).map((c) => inline(c.trim().replace(/\\\|/g, '|')));
}

type Marks = Omit<TextSpan, 'text'>;

const INLINE = new RegExp(
  [
    /\\([\\`*_{}[\]()#+\-.!|>~])/.source, // 1 an escaped character
    /`([^`]+)`/.source, // 2 code
    INLINE_PICTURE, // 3, 4 a picture
    /\[([^\]]+)\]\(\s*<?[^)\s>]*>?(?:\s+"[^"]*")?\s*\)/.source, // 5 a link
    /\*\*(.+?)\*\*/.source, // 6 bold
    /__(.+?)__/.source, // 7 bold
    /~~(.+?)~~/.source, // 8 struck
    /\*(?!\s)(.+?)(?<!\s)\*/.source, // 9 italic
    '(?<![\\p{L}\\p{N}])_(?!\\s)(.+?)(?<!\\s)_(?![\\p{L}\\p{N}])', // 10 italic
  ].join('|'),
  'gu',
);

/** Inline text into spans, marks nested. */
export function markdownInline(text: string, marks: Marks = {}): Span[] {
  if (text.length > INLINE_MAX) return text ? [{ text, ...marks }] : [];
  const spans: Span[] = [];
  const push = (t: string) => {
    if (!t) return;
    const last = spans[spans.length - 1];
    if (last && 'text' in last && sameMarks(last, marks)) last.text += t;
    else spans.push({ text: t, ...marks });
  };
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    push(text.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[1] !== undefined) push(m[1]);
    else if (m[2] !== undefined) spans.push({ text: m[2], ...marks, code: true });
    else if (m[4] !== undefined) spans.push({ picture: { src: m[4], alt: m[3] ?? '' } });
    else if (m[5] !== undefined) spans.push(...markdownInline(m[5], marks));
    else if (m[6] !== undefined || m[7] !== undefined) {
      spans.push(...markdownInline((m[6] ?? m[7])!, { ...marks, bold: true }));
    } else if (m[8] !== undefined) spans.push(...markdownInline(m[8], { ...marks, strike: true }));
    else if (m[9] !== undefined || m[10] !== undefined) {
      spans.push(...markdownInline((m[9] ?? m[10])!, { ...marks, italic: true }));
    }
  }
  push(text.slice(at));
  return merge(spans);
}

const sameMarks = (a: TextSpan, b: Marks) =>
  !!a.bold === !!b.bold &&
  !!a.italic === !!b.italic &&
  !!a.strike === !!b.strike &&
  !!a.code === !!b.code;

function merge(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const s of spans) {
    const last = out[out.length - 1];
    if (last && 'text' in last && 'text' in s && !s.code && !last.code && sameMarks(last, s)) {
      last.text += s.text;
    } else out.push(s);
  }
  return out;
}

/** The pictures a note's markdown shows, by their paths, each once, in order. */
export function markdownPictures(markdown: string): string[] {
  const found = new Set<string>();
  const walk = (blocks: MarkdownBlock[]) => {
    for (const b of blocks) {
      if (b.kind === 'picture') found.add(b.src);
      else if (b.kind === 'heading' || b.kind === 'paragraph') spansPictures(b.spans);
      else if (b.kind === 'list') b.items.forEach(walk);
      else if (b.kind === 'quote') walk(b.blocks);
      else if (b.kind === 'table') [b.head, ...b.rows].forEach((r) => r.forEach(spansPictures));
    }
  };
  const spansPictures = (spans: Span[]) => {
    for (const s of spans) if ('picture' in s) found.add(s.picture.src);
  };
  walk(markdownBlocks(markdown));
  return [...found];
}

/**
 * The markdown with its pictures taken out, and how many went: a note template is shared by every
 * campaign, and a picture is a file in one campaign's folder. A line that held only pictures goes.
 */
export function withoutPictures(markdown: string): { markdown: string; removed: number } {
  let removed = 0;
  const picture = new RegExp(INLINE_PICTURE, 'g');
  const lines: string[] = [];
  for (const line of markdown.split('\n')) {
    let found = 0;
    const next = line.replace(picture, () => {
      found += 1;
      return '';
    });
    removed += found;
    if (found && next.trim() === '') continue;
    lines.push(found ? next.replace(/ {2,}/g, ' ').trimEnd() : line);
  }
  return { markdown: removed ? lines.join('\n').replace(/\n{3,}/g, '\n\n') : markdown, removed };
}
