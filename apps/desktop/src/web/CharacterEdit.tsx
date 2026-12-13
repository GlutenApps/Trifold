import { useState } from 'react';
import type { CreatureView } from '@trifold/api';
import type { TablePicture } from '@trifold/rules';
import { INTENT_LIMITS } from '@trifold/rules';
import { sendIntent, type Connection } from '../playerUi/connection';
import { fitTablePicture } from '../playerUi/picture';
import { Portrait } from '../playerUi/Portrait';

/**
 * The character's name and picture, changed from the phone (DESIGN §10 item 26, ADR 0102): a row
 * with **Edit**, which opens a form, so nothing changes by a stray tap in play. The picture is
 * fitted here and shown before it goes; **Save** sends the new name as a `rename` intent and the
 * picture as a `picture` message (ADR 0101). The GM's Trifold puts both on the PC card and tells
 * the GM. Only for a PC this device holds; companions keep the GM's names and pictures.
 */
export function CharacterEdit({ creature, conn }: { creature: CreatureView; conn: Connection }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(creature.name);
  const [picture, setPicture] = useState<TablePicture | null>(null);
  const [fitting, setFitting] = useState(false);
  const [unusable, setUnusable] = useState(false);

  const open = () => {
    setName(creature.name);
    setPicture(null);
    setUnusable(false);
    setEditing(true);
  };

  if (!editing) {
    return (
      <div className="pc-edit-row">
        <Portrait url={creature.portraitUrl} name={creature.name} size={48} />
        <span className="pc-edit-name">{creature.name}</span>
        <button
          type="button"
          className="pc-btn ghost"
          aria-label={`Edit ${creature.name}’s name and picture`}
          onClick={open}
        >
          Edit
        </button>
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
  const canSave = !!trimmed && !fitting && (renamed || !!picture);
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    if (renamed) sendIntent(conn, creature, { kind: 'rename', name: trimmed });
    if (picture) conn.send({ type: 'picture', creatureId: creature.id, picture });
    setEditing(false);
  };
  const preview = picture ? `data:${picture.type};base64,${picture.data}` : creature.portraitUrl;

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
