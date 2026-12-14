import { useState } from 'react';
import type { PdfSheetPreview } from '@trifold/api';
import { levelsReplaced, withShortRestSlots } from '@trifold/rules';
import {
  errorMessage,
  type Character,
  type CharacterBuild,
  type CharacterEdition,
  type Sheet,
} from '@trifold/schema';
import { useClassDefinitions } from './classDefinitions';
import { previewCharacter } from './previewCharacter';
import { SheetView } from './SheetView';

/**
 * Import from PDF (ADR 0073; docs/PLAYER-MODE.md, Way 2): a character sheet PDF another app
 * exported, read on this computer into a sheet to look over. Nothing is written until Create
 * character (a new one) or Replace sheet (Update from PDF on a Trifold character).
 */
/** "Fighter 4 and 5", "Wizard 3, 4 and 5". */
function levelList(name: string, levels: readonly number[]): string {
  const nums = levels.map(String);
  const last = nums.pop();
  return `${name} ${nums.length ? `${nums.join(', ')} and ${last}` : last}`;
}

export function PdfImport({
  name,
  mode = 'create',
  replacing,
  initial,
  campaign = null,
  onDone,
  onCancel,
}: {
  /** The name typed for a new character; empty takes the sheet's. */
  name: string;
  mode?: 'create' | 'replace';
  /** The sheet and log Replace sheet replaces, to name the levels added here it would undo. */
  replacing?: { sheet: Sheet; build?: CharacterBuild | undefined };
  /** A sheet already read (New character asks for the PDF itself): shown straight away. */
  initial?: PdfSheetPreview | undefined;
  /** The campaign the character is made for, which the preview's rules check then reads. */
  campaign?: Character['campaign'] | null | undefined;
  onDone(preview: PdfSheetPreview, name: string, edition: CharacterEdition): void;
  onCancel(): void;
}) {
  const [read, setPreview] = useState<PdfSheetPreview | null>(initial ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [chosenName, setChosenName] = useState(name.trim() ? name : (initial?.name ?? ''));
  const [edition, setEdition] = useState<CharacterEdition>(initial?.edition ?? '2024');
  // What a short rest gives back follows the sheet's classes, as after Level up (ADR 0085).
  const definitions = useClassDefinitions(edition, campaign?.campaignId ?? null);
  const preview =
    read && definitions
      ? { ...read, sheet: withShortRestSlots(read.sheet, definitions, edition) }
      : read;

  const choose = async () => {
    setBusy(true);
    setError(null);
    try {
      const read = await window.trifold.characters.readPdf();
      if (read) {
        setPreview(read);
        setEdition(read.edition);
        if (!name.trim()) setChosenName(read.name);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const finalName = chosenName.trim() || preview?.name || 'Unnamed character';
  const overridden = preview ? Object.keys(preview.sheet.overrides).length : 0;
  // Levels Level up added here that the PDF does not have (ADR 0085 §4).
  const lost =
    preview && replacing ? levelsReplaced(replacing.sheet, replacing.build, preview.sheet) : [];
  const lostCount = lost.reduce((n, l) => n + l.levels.length, 0);
  const shown: Character | null = preview
    ? previewCharacter(finalName, preview.sheet, edition, {
        notes: preview.notes,
        at: '1970-01-01T00:00:00.000Z',
        campaign,
      })
    : null;

  return (
    <section className="pdf-import" aria-label="Import from PDF" data-testid="pdf-import">
      <div className="panel-head">
        <strong>{mode === 'create' ? 'Import from PDF' : 'Update from PDF'}</strong>
      </div>
      {!preview && (
        <p className="muted small">
          Pick a character sheet PDF exported from another app. Trifold reads its fields on this
          computer and shows you the sheet; nothing is saved until you{' '}
          {mode === 'create' ? 'create the character' : 'replace the sheet'}.
        </p>
      )}
      {error && (
        <div className="banner error" role="alert">
          <span>{error}</span>
        </div>
      )}
      <div className="row">
        <button type="button" className="btn" disabled={busy} onClick={() => void choose()}>
          {busy ? 'Reading…' : preview ? 'Choose another PDF…' : 'Choose PDF…'}
        </button>
        {preview && <span className="muted small">{preview.fileName}</span>}
      </div>

      {preview && shown && (
        <>
          <div className="row">
            {mode === 'create' && (
              <label className="field grow">
                Name
                <input
                  type="text"
                  aria-label="Name"
                  maxLength={80}
                  value={chosenName}
                  placeholder={preview.name || 'Name'}
                  onChange={(e) => setChosenName(e.target.value)}
                />
              </label>
            )}
            <label className="field">
              Rules
              <select
                aria-label="Rules"
                value={edition}
                onChange={(e) => setEdition(e.target.value as CharacterEdition)}
              >
                <option value="2024">2024 rules</option>
                <option value="2014">Legacy rules</option>
              </select>
            </label>
          </div>
          {lostCount > 0 && (
            <div className="banner warn" role="status" data-testid="pdf-levels-replaced">
              <span>
                Replaces {lostCount} level{lostCount === 1 ? '' : 's'} added in Trifold:{' '}
                {lost.map((l) => levelList(l.name, l.levels)).join(', ')}.
              </span>
            </div>
          )}
          {preview.warnings.length > 0 && (
            <div className="banner warn" role="status" data-testid="pdf-warnings">
              <ul>
                {preview.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </div>
          )}
          <p className="muted small">
            {preview.sheet.features.length} features, {preview.sheet.spells.length} spells,{' '}
            {preview.sheet.equipment.length} items
            {overridden > 0 &&
              `; ${overridden} number${overridden === 1 ? '' : 's'} kept as the PDF gives ${overridden === 1 ? 'it' : 'them'}, marked as overridden`}
            .
            {mode === 'replace' &&
              ' Replacing the sheet loses changes made to it here. HP, conditions, spent slots and hit dice, inspiration and concentration stay; feature uses and item charges start full.'}
          </p>
          <div className="row">
            <button
              type="button"
              className="btn primary"
              onClick={() => onDone(preview, finalName, edition)}
            >
              {mode === 'create' ? 'Create character' : 'Replace sheet'}
            </button>
            <button type="button" className="btn" onClick={onCancel}>
              Cancel
            </button>
          </div>
          <SheetView character={shown} />
        </>
      )}
      {!preview && (
        <div className="row">
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
        </div>
      )}
    </section>
  );
}
