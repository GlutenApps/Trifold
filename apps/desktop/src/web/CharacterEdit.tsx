import { useEffect, useState } from 'react';
import type { CreatureView } from '@trifold/api';
import type { TablePicture } from '@trifold/rules';
import { INTENT_LIMITS } from '@trifold/rules';
import { sendId, sendIntent, type Connection } from '../playerUi/connection';
import { fitTablePicture } from '../playerUi/picture';
import { Portrait } from '../playerUi/Portrait';

/** How long a saved change may take to come back from the table before the page says it didn't. */
export const SAVE_WAIT_MS = 15_000;
/** How long "Saved" stays once the table shows the change. */
export const SAVED_SHOWN_MS = 4_000;

/** What was sent with Save, until the table's view shows it. */
interface Saving {
  /** This Save's name, which a refusal of it names (`confirmsEdits`). */
  clientId: string;
  name?: string;
  picture?: TablePicture;
  /** The picture the table showed before, so a new one can be told apart. */
  portraitBefore?: string;
}

const pictureSrc = (p: TablePicture) => `data:${p.type};base64,${p.data}`;

/**
 * The character's name and picture, changed from the phone (DESIGN §10 item 26, ADR 0102): a row
 * with **Edit**, which opens a form, so nothing changes by a stray tap in play. The picture is
 * fitted here and shown before it goes; **Save** sends the new name as a `rename` intent and the
 * picture as a `picture` message (ADR 0101). The GM's Trifold puts both on the PC card and tells
 * the GM. Until the table's view shows them, the row shows them as saving; then "Saved", or why
 * not. Save waits for a live link, since a message sent while it is down is lost. Only for a PC
 * this device holds; companions keep the GM's names and pictures.
 */
export function CharacterEdit({ creature, conn }: { creature: CreatureView; conn: Connection }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(creature.name);
  const [picture, setPicture] = useState<TablePicture | null>(null);
  const [fitting, setFitting] = useState(false);
  const [unusable, setUnusable] = useState(false);
  const [saving, setSaving] = useState<Saving | null>(null);
  /** "saved", or why the last Save did not take. */
  const [outcome, setOutcome] = useState<'saved' | { failed: string } | null>(null);

  // Saved once the table's view shows every part of it.
  useEffect(() => {
    if (!saving) return;
    const named = saving.name === undefined || creature.name === saving.name;
    const pictured = !saving.picture || creature.portraitUrl !== saving.portraitBefore;
    if (named && pictured) {
      setSaving(null);
      setOutcome('saved');
    }
  }, [saving, creature.name, creature.portraitUrl]);

  // Or not, if the table refuses it or does not answer. A table that names the Save in its
  // refusal (`confirmsEdits`) is believed only of this Save; an older one, of any refusal.
  const refusal = conn.confirmsEdits
    ? conn.refused?.clientId === saving?.clientId
      ? conn.refused?.message
      : undefined
    : conn.error;
  useEffect(() => {
    if (!saving || !refusal) return;
    setSaving(null);
    setOutcome({ failed: `Not saved: ${refusal}` });
  }, [saving, refusal]);
  useEffect(() => {
    if (!saving) return;
    const t = setTimeout(() => {
      setSaving(null);
      setOutcome({ failed: 'Not saved: your GM’s table didn’t take it. Try again.' });
    }, SAVE_WAIT_MS);
    return () => clearTimeout(t);
  }, [saving]);
  useEffect(() => {
    if (outcome !== 'saved') return;
    const t = setTimeout(() => setOutcome(null), SAVED_SHOWN_MS);
    return () => clearTimeout(t);
  }, [outcome]);

  const open = () => {
    setName(creature.name);
    setPicture(null);
    setUnusable(false);
    setOutcome(null);
    setEditing(true);
  };

  if (!editing) {
    const shownName = saving?.name ?? creature.name;
    const shownPicture = saving?.picture ? pictureSrc(saving.picture) : creature.portraitUrl;
    return (
      <div className="pc-edit-wrap">
        <div className={`pc-edit-row${saving ? ' saving' : ''}`}>
          <Portrait url={shownPicture} name={shownName} size={48} />
          <span className="pc-edit-name">{shownName}</span>
          <button
            type="button"
            className="pc-btn ghost"
            aria-label={`Edit ${creature.name}’s name and picture`}
            disabled={!!saving}
            onClick={open}
          >
            Edit
          </button>
        </div>
        {saving ? (
          <p className="pc-hint small" role="status" data-testid="pc-edit-status">
            Saving… your GM’s table shows it in a moment.
          </p>
        ) : outcome === 'saved' ? (
          <p className="pc-hint small" role="status" data-testid="pc-edit-status">
            Saved.
          </p>
        ) : outcome ? (
          <p className="pc-hint small pc-edit-failed" role="alert">
            {outcome.failed}
          </p>
        ) : null}
      </div>
    );
  }

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setFitting(true);
    setUnusable(false);
    const fitted = await fitTablePicture(file).catch(() => null);
    setFitting(false);
    if (fitted) setPicture(fitted);
    else setUnusable(true);
  };

  const trimmed = name.trim();
  const renamed = trimmed !== creature.name;
  const online = conn.link === 'open';
  const canSave = online && !!trimmed && !fitting && (renamed || !!picture);
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    // An earlier error is not this Save's answer.
    conn.clearError();
    const clientId = sendId();
    if (renamed) sendIntent(conn, creature, { kind: 'rename', name: trimmed }, clientId);
    if (picture) conn.send({ type: 'picture', creatureId: creature.id, picture, clientId });
    setSaving({
      clientId,
      ...(renamed ? { name: trimmed } : {}),
      ...(picture
        ? {
            picture,
            ...(creature.portraitUrl !== undefined ? { portraitBefore: creature.portraitUrl } : {}),
          }
        : {}),
    });
    setOutcome(null);
    setEditing(false);
  };
  const preview = picture ? pictureSrc(picture) : creature.portraitUrl;

  return (
    <form className="pc-edit" aria-label={`Edit ${creature.name}`} onSubmit={save}>
      <label className="pc-field">
        Name
        <input
          value={name}
          maxLength={INTENT_LIMITS.name}
          autoComplete="off"
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <div className="pc-edit-picture">
        <Portrait url={preview} name={trimmed || creature.name} size={64} />
        <label className="pc-btn ghost pc-file">
          {fitting ? 'Getting it ready…' : preview ? 'Change picture' : 'Add a picture'}
          <input
            type="file"
            accept="image/*"
            disabled={fitting}
            onChange={(e) => {
              void choose(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
      </div>
      {unusable && (
        <p className="pc-hint small" role="alert">
          That picture can’t be used. Try another.
        </p>
      )}
      {!online && (
        <p className="pc-hint small" role="status">
          Not connected to your GM’s table. Save when it’s back.
        </p>
      )}
      <div className="pc-row pc-edit-actions">
        <button type="button" className="pc-btn ghost" onClick={() => setEditing(false)}>
          Cancel
        </button>
        <button type="submit" className="pc-btn primary" disabled={!canSave}>
          Save
        </button>
      </div>
    </form>
  );
}
