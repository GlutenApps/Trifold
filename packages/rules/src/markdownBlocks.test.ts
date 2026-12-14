import { describe, expect, it } from 'vitest';
import {
  markdownInline,
  markdownBlocks,
  markdownPictures,
  withoutPictures,
} from './markdownBlocks';

const p = (text: string) => ({ kind: 'paragraph', spans: [{ text }] });

describe('markdownBlocks (ADR 0103 handouts)', () => {
  it('reads headings, paragraphs, rules and soft and hard breaks', () => {
    expect(
      markdownBlocks('# The letter\n\nDear friend,\nwe are\n\n---\n\nYours  \nHesper'),
    ).toEqual([
      { kind: 'heading', level: 1, spans: [{ text: 'The letter' }] },
      p('Dear friend, we are'),
      { kind: 'rule' },
      p('Yours\nHesper'),
    ]);
    expect(markdownBlocks('## Closing ##')).toEqual([
      { kind: 'heading', level: 2, spans: [{ text: 'Closing' }] },
    ]);
    expect(markdownBlocks('')).toEqual([]);
  });

  it('reads bold, italic, struck and code text, nested, and keeps a link’s text only', () => {
    expect(markdownInline('a **bold _and italic_** b')).toEqual([
      { text: 'a ' },
      { text: 'bold ', bold: true },
      { text: 'and italic', bold: true, italic: true },
      { text: ' b' },
    ]);
    expect(markdownInline('*one* __two__ ~~three~~ `x*y`')).toEqual([
      { text: 'one', italic: true },
      { text: ' ' },
      { text: 'two', bold: true },
      { text: ' ' },
      { text: 'three', strike: true },
      { text: ' ' },
      { text: 'x*y', code: true },
    ]);
    expect(markdownInline('see [the map](https://example.invalid/x) now')).toEqual([
      { text: 'see the map now' },
    ]);
    // Underscores inside words and escaped marks are text.
    expect(markdownInline('snake_case_name and \\*not italic\\*')).toEqual([
      { text: 'snake_case_name and *not italic*' },
    ]);
    // An unclosed mark is text.
    expect(markdownInline('2 * 3 and **open')).toEqual([{ text: '2 * 3 and **open' }]);
  });

  it('reads lists, nested and ordered, with items of several lines', () => {
    expect(markdownBlocks('- one\n- two\n  - two a\n  - two b\n- three\ncarried on')).toEqual([
      {
        kind: 'list',
        ordered: false,
        start: 1,
        items: [
          [p('one')],
          [
            p('two'),
            {
              kind: 'list',
              ordered: false,
              start: 1,
              items: [[p('two a')], [p('two b')]],
            },
          ],
          [p('three carried on')],
        ],
      },
    ]);
    expect(markdownBlocks('3. third\n4. fourth\n\n5. fifth\n\nAfter')).toEqual([
      {
        kind: 'list',
        ordered: true,
        start: 3,
        items: [[p('third')], [p('fourth')], [p('fifth')]],
      },
      p('After'),
    ]);
    // A different kind of list starts a new one.
    expect(markdownBlocks('- a\n1. b').map((b) => b.kind === 'list' && b.ordered)).toEqual([
      false,
      true,
    ]);
  });

  it('reads quotes, code and tables', () => {
    expect(markdownBlocks('> Beware\n> the **bridge**\n\nok')).toEqual([
      {
        kind: 'quote',
        blocks: [
          { kind: 'paragraph', spans: [{ text: 'Beware the ' }, { text: 'bridge', bold: true }] },
        ],
      },
      p('ok'),
    ]);
    expect(markdownBlocks('```\nline *1*\n  line 2\n```')).toEqual([
      { kind: 'code', text: 'line *1*\n  line 2' },
    ]);
    expect(
      markdownBlocks('| d6 | Rumour |\n| --- | :-- |\n| 1 | The *ferry* |\n| 2 | a \\| b |'),
    ).toEqual([
      {
        kind: 'table',
        head: [[{ text: 'd6' }], [{ text: 'Rumour' }]],
        rows: [
          [[{ text: '1' }], [{ text: 'The ' }, { text: 'ferry', italic: true }]],
          [[{ text: '2' }], [{ text: 'a | b' }]],
        ],
      },
    ]);
    // A line that starts with a bar but has no rule under it is a paragraph.
    expect(markdownBlocks('| not a table')).toEqual([p('| not a table')]);
  });

  it('takes pictures out of a note, with the lines that held only them', () => {
    const md =
      '# Prep\n\n![Map](images/01ABC.png)\n\nText ![](images/02DEF.jpg) more\n\n- keep this';
    expect(withoutPictures(md)).toEqual({
      markdown: '# Prep\n\nText more\n\n- keep this',
      removed: 2,
    });
    expect(withoutPictures('No pictures [a link](x)')).toEqual({
      markdown: 'No pictures [a link](x)',
      removed: 0,
    });
  });

  it('reads pictures alone and inline, and lists each picture once', () => {
    const md =
      '![The seal](images/01ABC.png)\n\nText ![](images/02DEF.jpg) more\n\n![again](images/01ABC.png)';
    expect(markdownBlocks(md)).toEqual([
      { kind: 'picture', src: 'images/01ABC.png', alt: 'The seal' },
      {
        kind: 'paragraph',
        spans: [
          { text: 'Text ' },
          { picture: { src: 'images/02DEF.jpg', alt: '' } },
          { text: ' more' },
        ],
      },
      { kind: 'picture', src: 'images/01ABC.png', alt: 'again' },
    ]);
    expect(markdownPictures(md)).toEqual(['images/01ABC.png', 'images/02DEF.jpg']);
    expect(markdownPictures('- ![x](a.png)\n\n> ![y](b.png)\n\n| ![z](c.png) |\n| - |')).toEqual([
      'a.png',
      'b.png',
      'c.png',
    ]);
  });

  it('reads Windows line ends', () => {
    expect(markdownBlocks('# A\r\n\r\nb')).toEqual([
      { kind: 'heading', level: 1, spans: [{ text: 'A' }] },
      p('b'),
    ]);
  });

  it('keeps a hash that is part of a heading’s last word', () => {
    expect(markdownBlocks('## Notes on C#')).toEqual([
      { kind: 'heading', level: 2, spans: [{ text: 'Notes on C#' }] },
    ]);
    expect(markdownBlocks('# Title #  ')).toEqual([
      { kind: 'heading', level: 1, spans: [{ text: 'Title' }] },
    ]);
  });
});

/**
 * Text another person sent (a record in a conversation, ADR 0103) must not hold up the window
 * that shows it, nor throw: the inputs the 2026-12-13 audit measured, each in well under a
 * second (about 0.2 s here). Before the fix the heading took 49 s at 8,000 spaces, and deep
 * nesting threw. The bound leaves room for a slow CI runner (1.5 s seen on macOS) and still
 * fails long before the old behaviour would finish.
 */
describe('markdownBlocks on crafted text', () => {
  const quick = (run: () => unknown) => {
    const start = Date.now();
    run();
    expect(Date.now() - start).toBeLessThan(5000);
  };

  it('reads a heading full of spaces in linear time', () => {
    const md = `# x${' '.repeat(200_000)}y`;
    quick(() => expect(markdownBlocks(md)[0]).toMatchObject({ kind: 'heading', level: 1 }));
  });

  it('reads lists and quotes nested thousands deep without running out of stack', () => {
    for (const md of ['- '.repeat(4_000) + 'x', '> '.repeat(7_000) + 'x', '1. '.repeat(3_000)]) {
      quick(() => expect(markdownBlocks(md).length).toBeGreaterThan(0));
    }
  });

  it('keeps a paragraph too long to mark as plain text', () => {
    for (const text of ['['.repeat(200_000), '_a '.repeat(60_000), '**a '.repeat(60_000)]) {
      quick(() => expect(markdownBlocks(text)).toEqual([p(text.trim())]));
    }
  });

  it('reads many paragraphs, each just short enough to mark, quickly', () => {
    quick(() => markdownBlocks(('!['.repeat(3_950) + '\n\n').repeat(12)));
    const long = ('['.repeat(7_000) + '\n\n').repeat(40);
    quick(() => expect(markdownBlocks(long)).toHaveLength(40));
  });

  it('marks an honest long paragraph as usual', () => {
    const text = `${'a word '.repeat(1_000)}**end**`;
    const [block] = markdownBlocks(text);
    expect(block).toMatchObject({ kind: 'paragraph' });
    expect((block as { spans: unknown[] }).spans).toContainEqual({ text: 'end', bold: true });
  });
});
