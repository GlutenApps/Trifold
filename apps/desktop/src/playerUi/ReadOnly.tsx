import { Fragment, useMemo, useState, type ReactNode } from 'react';
import type { CompendiumRecord } from '@trifold/schema';
import { markdownBlocks, recordSheet, type MarkdownBlock, type Span } from '@trifold/rules';

/**
 * What a message carries to read (ADR 0103), the same on a phone and in either console: a
 * compendium record laid out as its page lays it out, with nothing to roll, and a note's text
 * as a handout, read from its markdown without the notes editor, which the phone page does not
 * load. Nothing here links or fetches but the pictures it is given addresses for.
 */

/** A picture a text names, as the place showing it can fetch it; none shows its words. */
export type PictureFor = (
  src: string,
) => { url: string; width?: number; height?: number } | undefined;

export function MarkdownText({ markdown, picture }: { markdown: string; picture?: PictureFor }) {
  // Read once per text, not on every render of the thread around it (audit msg-player#11): a
  // handout may run to 60,000 characters, and the thread renders on every key typed.
  const blocks = useMemo(() => markdownBlocks(markdown), [markdown]);
  return <Blocks blocks={blocks} picture={picture} />;
}

function Blocks({
  blocks,
  picture,
}: {
  blocks: MarkdownBlock[];
  picture?: PictureFor | undefined;
}) {
  return (
    <>
      {blocks.map((b, i) => (
        <Block key={i} block={b} picture={picture} />
      ))}
    </>
  );
}

function Block({ block: b, picture }: { block: MarkdownBlock; picture?: PictureFor | undefined }) {
  switch (b.kind) {
    case 'heading': {
      // A handout sits inside a message: its headings start below the thread's own.
      const Tag = (['h3', 'h4', 'h5', 'h6'] as const)[Math.min(b.level, 4) - 1]!;
      return (
        <Tag className="md-heading">
          <Spans spans={b.spans} picture={picture} />
        </Tag>
      );
    }
    case 'paragraph':
      return (
        <p>
          <Spans spans={b.spans} picture={picture} />
        </p>
      );
    case 'list': {
      const items = b.items.map((item, i) => (
        <li key={i}>
          <Blocks blocks={item} picture={picture} />
        </li>
      ));
      return b.ordered ? <ol start={b.start}>{items}</ol> : <ul>{items}</ul>;
    }
    case 'quote':
      return (
        <blockquote>
          <Blocks blocks={b.blocks} picture={picture} />
        </blockquote>
      );
    case 'rule':
      return <hr />;
    case 'code':
      return <pre>{b.text}</pre>;
    case 'table':
      return (
        <div className="md-table">
          <table>
            <thead>
              <tr>
                {b.head.map((c, i) => (
                  <th key={i}>
                    <Spans spans={c} picture={picture} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j}>
                      <Spans spans={c} picture={picture} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'picture':
      return (
        <p className="md-picture">
          <Picture src={b.src} alt={b.alt} picture={picture} />
        </p>
      );
  }
}

function Picture({
  src,
  alt,
  picture,
}: {
  src: string;
  alt: string;
  picture?: PictureFor | undefined;
}) {
  const found = picture?.(src);
  // One the table could not give shows its words, as one with no address does.
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  if (!found || brokenUrl === found.url) {
    return <span className="muted">{alt ? `[${alt}]` : '[Picture]'}</span>;
  }
  return (
    <img
      src={found.url}
      alt={alt}
      onError={() => setBrokenUrl(found.url)}
      {...(found.width && found.height ? { width: found.width, height: found.height } : {})}
    />
  );
}

function Spans({ spans, picture }: { spans: Span[]; picture?: PictureFor | undefined }) {
  return (
    <>
      {spans.map((s, i) => {
        if ('picture' in s) {
          return <Picture key={i} src={s.picture.src} alt={s.picture.alt} picture={picture} />;
        }
        let node: ReactNode = s.text;
        if (s.code) node = <code>{node}</code>;
        if (s.strike) node = <s>{node}</s>;
        if (s.italic) node = <em>{node}</em>;
        if (s.bold) node = <strong>{node}</strong>;
        return <Fragment key={i}>{node}</Fragment>;
      })}
    </>
  );
}

/** A compendium record laid out to read (`recordSheet`), under a heading the place gives it. */
export function RecordView({ record }: { record: CompendiumRecord }) {
  const sheet = recordSheet(record);
  return (
    <div className="read-record">
      {sheet.facts.length > 0 && <Facts facts={sheet.facts} />}
      {sheet.abilities && (
        <table className="read-abilities">
          <thead>
            <tr>
              <th />
              <th scope="col">Score</th>
              <th scope="col">Mod</th>
              <th scope="col">Save</th>
            </tr>
          </thead>
          <tbody>
            {sheet.abilities.map((a) => (
              <tr key={a.name}>
                <th scope="row">{a.name}</th>
                <td>{a.score}</td>
                <td>{a.mod}</td>
                <td>{a.save}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {sheet.details.length > 0 && <Facts facts={sheet.details} />}
      {sheet.markdown !== undefined ? (
        <MarkdownText markdown={sheet.markdown} />
      ) : (
        sheet.text.map((p, i) => <p key={i}>{p}</p>)
      )}
      {sheet.sections.map((s, i) => (
        <section key={i} className="read-section">
          <h4>{s.heading}</h4>
          {s.intro && <p>{s.intro}</p>}
          {s.entries.map((e, i) => (
            <div key={i} className="read-entry">
              {e.text.map((p, j) => (
                <p key={j}>
                  {j === 0 && e.name && <strong>{e.name}. </strong>}
                  {p}
                </p>
              ))}
              {e.text.length === 0 && e.name && (
                <p>
                  <strong>{e.name}.</strong>
                </p>
              )}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

function Facts({ facts }: { facts: { label: string; value: string }[] }) {
  return (
    <dl className="read-facts">
      {facts.map((f) => (
        <Fragment key={f.label}>
          <dt>{f.label}</dt>
          <dd>{f.value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

const kindLines = new WeakMap<CompendiumRecord, string>();

/**
 * What a record is, in a line: its kind as the record sheet names it. Worked out once per record,
 * as a thread's cards ask on every render.
 */
export function recordKindLine(record: CompendiumRecord): string {
  let line = kindLines.get(record);
  if (line === undefined) {
    line = recordSheet(record).kind;
    kindLines.set(record, line);
  }
  return line;
}
