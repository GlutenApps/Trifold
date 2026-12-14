import { useEffect, useRef, useState } from 'react';
import type { NoteTemplate } from '@trifold/schema';
import { blankTemplate, useNoteTemplateStore } from '../../stores/noteTemplateStore';
import { Icon } from '../shell/icons';
import { useAutosavedDraft } from './autosave';
import { SaveStatus } from './SaveStatus';
import { InlineConfirm } from '../shell/InlineConfirm';
import { NoteEditor } from './NoteEditor';

/**
 * The templates editor that the notes panel opens in its right pane (ADR 0010). Templates are
 * Library-level files shared by every campaign, each a name and a markdown body edited with
 * the same NoteEditor as a note and saved on the same timer through the pending-save registry.
 */

/** Whether the template is in the Library's list now, read from the store and not from a render. */
const templateExists = (id: string) =>
  useNoteTemplateStore.getState().templates.some((t) => t.id === id);

/**
 * A template's name and body, saved shortly after the last change and on close. A template that
 * is gone (deleted, or left behind by another Library opening) is never written: main writes
 * any template that has an id, so a late save would bring it back.
 */
function TemplateEditor({ template }: { template: NoteTemplate }) {
  const save = useNoteTemplateStore((s) => s.save);
  const remove = useNoteTemplateStore((s) => s.remove);
  const [name, setName] = useState(template.name);
  const [confirm, setConfirm] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const { dirty, failed, update, flush, removeWith } = useAutosavedDraft<
    NoteTemplate,
    Partial<Pick<NoteTemplate, 'name' | 'body'>>
  >({
    item: template,
    exists: templateExists,
    save,
    merge: (latest, patch) => ({
      ...latest,
      ...patch,
      name: (patch.name ?? latest.name).trim() || latest.name,
    }),
  });

  /** Deletes the template with its waiting save held back, then dropped with the template. */
  const removeTemplate = () => removeWith(() => remove(template.id));

  // A template made a moment ago has a placeholder name: select it so typing replaces it.
  const fresh = Date.now() - Date.parse(template.createdAt) < 5000;
  useEffect(() => {
    if (fresh) nameRef.current?.select();
  }, [fresh]);

  return (
    <>
      <div className="row note-head">
        <input
          ref={nameRef}
          className="note-title"
          aria-label="Template name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            update({ name: e.target.value });
          }}
          onBlur={() => void flush()}
        />
        <SaveStatus dirty={dirty} failed={failed} />
        {confirm ? (
          <InlineConfirm
            name={template.name}
            onConfirm={() => void removeTemplate()}
            onKeep={() => setConfirm(false)}
          />
        ) : (
          <button
            type="button"
            className="chrome-btn danger"
            aria-label={`Delete template ${template.name}`}
            title="Delete template"
            onClick={() => setConfirm(true)}
          >
            <Icon name="trash" />
          </button>
        )}
      </div>
      <NoteEditor
        key={template.id}
        markdown={template.body}
        onChange={(markdown) => update({ body: markdown })}
      />
    </>
  );
}

/**
 * A template that failed to load, save or delete (a full disk, a synced folder holding the file,
 * a template from a newer Trifold), shown where templates are used until dismissed.
 */
export function TemplateErrorBanner() {
  const error = useNoteTemplateStore((s) => s.error);
  const clearError = useNoteTemplateStore((s) => s.clearError);
  if (!error) return null;
  return (
    <div className="banner error wraps" role="alert" data-testid="template-error">
      <span>Templates: {error}</span>
      <button type="button" className="btn small" onClick={clearError}>
        Dismiss
      </button>
    </div>
  );
}

/**
 * Where templates are made and edited (ADR 0010): pick one from the row of names, change its
 * name and body, add or delete. Templates belong to the Library, not the campaign.
 */
export function TemplatesPane({
  initialId = null,
  notice = null,
  onDone,
}: {
  initialId?: string | null;
  /** What saving a note as a template left out, said once. */
  notice?: string | null;
  onDone(): void;
}) {
  const templates = useNoteTemplateStore((s) => s.templates);
  const save = useNoteTemplateStore((s) => s.save);
  const [selectedId, setSelectedId] = useState<string | null>(initialId);
  const selected = templates.find((t) => t.id === selectedId) ?? templates[0] ?? null;

  const add = async () => {
    const saved = await save(blankTemplate());
    if (saved) setSelectedId(saved.id);
  };

  return (
    <div className="notes-pane templates-pane" data-testid="templates-pane">
      <div className="row templates-head">
        <button
          type="button"
          className="chrome-btn"
          aria-label="Back to notes"
          title="Back to notes"
          onClick={onDone}
        >
          <Icon name="left" />
        </button>
        <h2>Templates</h2>
        <span className="muted small">Starting points for new notes, in every campaign.</span>
        <span className="spacer" />
        <button
          type="button"
          className="chrome-btn primary"
          aria-label="New template"
          title="New template"
          onClick={() => void add()}
        >
          <Icon name="plus" />
        </button>
      </div>
      <TemplateErrorBanner />
      {notice && (
        <p className="muted small" role="status" data-testid="template-notice">
          {notice}
        </p>
      )}
      {templates.length === 0 ? (
        <p className="muted">No templates. Add one, or save an open note as a template.</p>
      ) : (
        <div className="template-chips" role="tablist" aria-label="Templates">
          {templates.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              className={`subtab${t.id === selected?.id ? ' active' : ''}`}
              aria-selected={t.id === selected?.id}
              onClick={() => setSelectedId(t.id)}
            >
              {t.name}
            </button>
          ))}
        </div>
      )}
      {selected && <TemplateEditor key={selected.id} template={selected} />}
    </div>
  );
}
