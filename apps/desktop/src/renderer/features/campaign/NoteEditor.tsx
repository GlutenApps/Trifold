import { useEffect, useRef, useState } from 'react';
import { mergeAttributes } from '@tiptap/core';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Image, type ImageOptions } from '@tiptap/extension-image';
import { mediaUrl } from '@trifold/api';
import { errorMessage } from '@trifold/schema';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { Markdown } from '@tiptap/markdown';
import { hk } from '../../platform';
import { Icon, type IconName } from '../shell/icons';
import { SearchHighlight } from './searchHighlight';

/**
 * The Tiptap editor behind every note and template body (ADR 0010): markdown in, markdown out,
 * so note files stay readable in any editor. The SearchHighlight extension from
 * searchHighlight.ts draws the notes panel's search hit; `NoteEditor` below has the toolbar and
 * the rule that opening a note never writes it.
 */
export interface Highlight {
  phrase: string;
  /** Which occurrence to show, counting from 0 in reading order. */
  active: number;
}

/**
 * A path inside the campaign folder (`images/<id>.jpg`), as a note's markdown keeps its pictures
 * (DESIGN.md §6.3): no scheme, not absolute, never climbing out with `..`, no backslash.
 */
export function isCampaignPath(src: string): boolean {
  return (
    src !== '' &&
    !/^[a-z][a-z0-9+.-]*:/i.test(src) &&
    !src.startsWith('/') &&
    !src.includes('\\') &&
    !src.split('/').includes('..')
  );
}

/**
 * A picture's address as the note keeps it: a campaign path stays as it is, and this campaign's
 * own media address (what a copied picture carries to the clipboard) turns back into its path.
 * Anything else is kept as written, so nothing the GM wrote is lost, but never shown.
 */
export function notePictureSrc(src: string | null, campaignSlug: string | null): string | null {
  if (!src || isCampaignPath(src) || !campaignSlug) return src;
  const own = mediaUrl(campaignSlug, '');
  if (!src.startsWith(own)) return src;
  try {
    const path = src.slice(own.length).split('/').map(decodeURIComponent).join('/');
    return isCampaignPath(path) ? path : src;
  } catch {
    return src;
  }
}

/**
 * Pictures in a note: the markdown keeps the campaign-relative path, so the note file stays
 * readable and travels with the campaign; the editor shows it from the campaign folder. Only a
 * campaign path of the open campaign is ever shown: an address anywhere else (the web, a file on
 * the computer, a network share), from an imported campaign or a paste, shows as its alt text and
 * is never fetched (CLAUDE.md, ground rule 1).
 */
const NoteImage = Image.extend<ImageOptions & { campaignSlug: string | null }>({
  addOptions() {
    return { ...this.parent!(), campaignSlug: null };
  },
  addAttributes() {
    const slug = this.options.campaignSlug;
    return {
      ...this.parent!(),
      src: {
        default: null,
        parseHTML: (el: HTMLElement) => notePictureSrc(el.getAttribute('src'), slug),
      },
    };
  },
  parseMarkdown(token, helpers) {
    return helpers.createNode('image', {
      src: notePictureSrc(token.href ?? null, this.options.campaignSlug),
      title: token.title,
      alt: token.text,
    });
  },
  renderHTML({ HTMLAttributes }) {
    const { src: raw, ...attrs } = HTMLAttributes as { src?: unknown };
    const src = typeof raw === 'string' ? raw : '';
    const slug = this.options.campaignSlug;
    const shown = slug && isCampaignPath(src) ? { src: mediaUrl(slug, src) } : {};
    return ['img', mergeAttributes(this.options.HTMLAttributes, attrs, shown)];
  },
});

/** The pictures among pasted or dropped files. */
function pictureFiles(files: FileList | null | undefined): File[] {
  return Array.from(files ?? []).filter((f) =>
    ['image/png', 'image/jpeg', 'image/webp'].includes(f.type),
  );
}

/**
 * The note body: formatted text in, markdown out (ADR 0010). The toolbar covers what a prep
 * note needs; typing markdown prefixes (`# `, `- `, `1. `, `> `, `[ ] `) still works for anyone
 * with the habit. A search highlight from the notes panel is shown and scrolled into view. With a
 * campaign, Insert picture, pasting or dropping a picture copies it into the campaign, shrunk
 * (`notes.addPicture`), and puts it in the note.
 */
export function NoteEditor({
  markdown,
  onChange,
  highlight = null,
  autoFocus = false,
  campaignSlug = null,
}: {
  markdown: string;
  onChange(markdown: string): void;
  highlight?: Highlight | null;
  autoFocus?: boolean;
  /** The open campaign the note belongs to: shows its pictures and lets the DM add one. */
  campaignSlug?: string | null;
}) {
  const [pictureBusy, setPictureBusy] = useState(false);
  const [pictureError, setPictureError] = useState<string | null>(null);
  // Paste and drop are set up with the editor; they reach the current way to add a picture here.
  const addPictureRef = useRef<
    ((input?: { bytes: Uint8Array; name?: string }, at?: number) => Promise<void>) | null
  >(null);
  const addFiles = (files: File[], at?: number) => {
    const add = addPictureRef.current;
    if (!add) return;
    void (async () => {
      for (const file of files) {
        await add({ bytes: new Uint8Array(await file.arrayBuffer()), name: file.name }, at);
      }
    })();
  };
  // What the editor last handed back (or made of the file on load): opening a note must never
  // write it, and a transaction that leaves the markdown as it was is not a change.
  const known = useRef<string | null>(null);
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ codeBlock: false }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Table,
      TableRow,
      TableHeader,
      TableCell,
      NoteImage.configure({ campaignSlug }),
      Markdown,
      SearchHighlight,
    ],
    content: markdown,
    contentType: 'markdown',
    autofocus: autoFocus ? 'end' : false,
    editorProps: {
      attributes: { class: 'note-body prose', 'aria-label': 'Body', role: 'textbox' },
      handlePaste: (_view, event) => {
        const files = pictureFiles(event.clipboardData?.files);
        if (files.length === 0 || !addPictureRef.current) return false;
        event.preventDefault();
        addFiles(files);
        return true;
      },
      handleDrop: (view, event, _slice, moved) => {
        const files = pictureFiles(event.dataTransfer?.files);
        if (moved || files.length === 0 || !addPictureRef.current) return false;
        event.preventDefault();
        addFiles(files, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos);
        return true;
      },
    },
    onCreate: ({ editor: ed }) => {
      known.current = ed.getMarkdown().replace(/\s+$/, '');
    },
    onUpdate: ({ editor: ed, transaction }) => {
      if (!transaction.docChanged || known.current === null) return;
      const next = ed.getMarkdown().replace(/\s+$/, '');
      if (next === known.current) return;
      known.current = next;
      onChange(next);
    },
  });

  const active = useEditorState({
    editor,
    selector: ({ editor: ed }) => ({
      bold: ed.isActive('bold'),
      italic: ed.isActive('italic'),
      strike: ed.isActive('strike'),
      h1: ed.isActive('heading', { level: 1 }),
      h2: ed.isActive('heading', { level: 2 }),
      h3: ed.isActive('heading', { level: 3 }),
      bulletList: ed.isActive('bulletList'),
      orderedList: ed.isActive('orderedList'),
      taskList: ed.isActive('taskList'),
      blockquote: ed.isActive('blockquote'),
    }),
  });

  useEffect(() => {
    if (!editor) return;
    editor.commands.setSearchHighlight(highlight?.phrase ?? '', highlight?.active ?? 0);
    if (highlight?.phrase) {
      editor.view.dom.querySelector('.search-hit.active')?.scrollIntoView({ block: 'center' });
    }
  }, [editor, highlight?.phrase, highlight?.active]);

  if (!editor) return null;
  const chain = () => editor.chain().focus();

  addPictureRef.current = campaignSlug
    ? async (input, at) => {
        setPictureBusy(true);
        setPictureError(null);
        try {
          const picture = await window.trifold.notes.addPicture(input);
          if (!picture) return;
          const image = { type: 'image', attrs: { src: picture.path, alt: picture.alt || null } };
          if (at === undefined) chain().insertContent(image).run();
          else chain().insertContentAt(at, image).run();
        } catch (err) {
          setPictureError(errorMessage(err));
        } finally {
          setPictureBusy(false);
        }
      }
    : null;

  const button = (
    label: string,
    on: boolean,
    run: () => void,
    icon: IconName | null,
    text?: string,
    shortcut?: string,
  ) => (
    <button
      type="button"
      className={`chrome-btn xs${on ? ' on' : ''}`}
      aria-label={label}
      aria-pressed={on}
      title={shortcut ? `${label} (${hk(shortcut)})` : label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={run}
    >
      {icon ? <Icon name={icon} /> : <span className="toolbar-text">{text}</span>}
    </button>
  );

  return (
    <div className="note-editor">
      <div className="note-toolbar" role="toolbar" aria-label="Formatting">
        {button('Bold', active.bold, () => chain().toggleBold().run(), 'bold', undefined, 'Ctrl+B')}
        {button(
          'Italic',
          active.italic,
          () => chain().toggleItalic().run(),
          'italic',
          undefined,
          'Ctrl+I',
        )}
        {button(
          'Strikethrough',
          active.strike,
          () => chain().toggleStrike().run(),
          'strike',
          undefined,
          'Ctrl+Shift+S',
        )}
        <span className="toolbar-gap" />
        {button(
          'Heading 1',
          active.h1,
          () => chain().toggleHeading({ level: 1 }).run(),
          null,
          'H1',
        )}
        {button(
          'Heading 2',
          active.h2,
          () => chain().toggleHeading({ level: 2 }).run(),
          null,
          'H2',
        )}
        {button(
          'Heading 3',
          active.h3,
          () => chain().toggleHeading({ level: 3 }).run(),
          null,
          'H3',
        )}
        <span className="toolbar-gap" />
        {button('Bulleted list', active.bulletList, () => chain().toggleBulletList().run(), 'list')}
        {button(
          'Numbered list',
          active.orderedList,
          () => chain().toggleOrderedList().run(),
          'listOrdered',
        )}
        {button('Checklist', active.taskList, () => chain().toggleTaskList().run(), 'checklist')}
        <span className="toolbar-gap" />
        {button('Quote', active.blockquote, () => chain().toggleBlockquote().run(), 'quote')}
        {button('Divider', false, () => chain().setHorizontalRule().run(), 'rule')}
        {campaignSlug && (
          <button
            type="button"
            className="chrome-btn xs"
            aria-label="Insert picture"
            title="Insert picture: or paste or drop one into the note"
            disabled={pictureBusy}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void addPictureRef.current?.()}
          >
            <Icon name="image" />
          </button>
        )}
      </div>
      {pictureError && (
        <div className="banner error" role="alert">
          <span>{pictureError}</span>
          <button type="button" className="btn small" onClick={() => setPictureError(null)}>
            Dismiss
          </button>
        </div>
      )}
      <EditorContent editor={editor} className="note-editor-body" />
    </div>
  );
}
