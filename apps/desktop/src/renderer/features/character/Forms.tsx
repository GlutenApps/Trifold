import { useState, type ReactNode } from 'react';
import type { CompendiumRow } from '@trifold/api';
import type { Character, CompendiumRecord, SheetRef } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { useJoinedStore } from '../../stores/joinedStore';
import { creatureKey } from '../../../playerUi/creatures';
import { usePlayerTableIfAny } from '../joined/PlayerTable';
import { useCompendiumSearch } from '../compendium/useCompendiumSearch';
import { Icon } from '../shell/icons';
import { Chip } from './editorParts';
import { LinkedText } from './LinkedRow';

/**
 * Forms (docs/PLAYER-MODE.md, "My characters and Sheets"): creature stat blocks a player pins for
 * a wild shape or any other transformation, kept on the character and shown as tabs on the
 * player console's Sheets tab. Reference only: the character's HP and token are untouched, as in
 * the 2024 rules, where a druid keeps their own hit points.
 */

const formRef = (r: Pick<CompendiumRecord | CompendiumRow, 'key' | 'displayName'>): SheetRef => ({
  kind: 'monster',
  key: r.key,
  name: r.displayName,
});

const FORMS_HINT =
  'Stat blocks for a wild shape or another transformation, to read at the table. Your hit points and token stay your own.';

/**
 * The character's forms, with a search to add one: in the character's editor. A pinned form is a
 * chip, taken off with its close button (UI guidelines §9, Remove): the creature stays in the
 * compendium. `inSheet` gives it the heading of the sheet's editing state, whose sections it
 * sits among; without it, the heading of an External character's sections.
 */
export function FormsSection({
  character,
  inSheet = false,
  onChange,
}: {
  character: Character;
  inSheet?: boolean;
  /**
   * Takes the new list in place of the store, with what changed in words: the sheet's editing
   * state passes its own, so a form added or removed is a step Undo knows.
   */
  onChange?: (forms: SheetRef[], label: string) => void;
}) {
  const store = useCharacterStore((s) => s.change);
  const change = (id: string, patch: { forms: SheetRef[] }, label: string): void => {
    if (onChange) onChange(patch.forms, label);
    else store(id, patch);
  };
  const forms = character.forms ?? [];
  const [text, setText] = useState('');
  const found = useCompendiumSearch('monster', text, { limit: 8 });

  const add = (row: CompendiumRow) => {
    if (!forms.some((f) => f.key === row.key)) {
      change(
        character.id,
        { forms: [...forms, formRef(row)] },
        `added the form ${row.displayName}`,
      );
    }
    setText('');
  };

  return (
    <section
      className={inSheet ? 'sh-sec' : 'sheet-section'}
      aria-label="Forms"
      data-testid="forms-section"
    >
      {inSheet ? (
        <>
          <div className="sh-sec-head">
            <h3>Forms</h3>
          </div>
          <p className="ed-hint">{FORMS_HINT}</p>
        </>
      ) : (
        <>
          <h2>Forms</h2>
          <p className="muted small">{FORMS_HINT}</p>
        </>
      )}
      <div className="forms-body">
        {forms.length > 0 && (
          <div className="ed-chips">
            {forms.map((f) => (
              <Chip
                key={f.key}
                value={f.name}
                onRemove={() =>
                  change(
                    character.id,
                    { forms: forms.filter((x) => x.key !== f.key) },
                    `removed the form ${f.name}`,
                  )
                }
              />
            ))}
          </div>
        )}
        <input
          type="search"
          aria-label="Add a form"
          placeholder="Add a form: search creatures"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {found.length > 0 && (
          <ul className="sheet-rows" aria-label="Creatures found">
            {found.map((r) => (
              <li key={r.id} className="sheet-row">
                <button type="button" className="btn" onClick={() => add(r)}>
                  <Icon name="plus" />
                  {r.displayName}
                </button>
                <span className="muted small">
                  {r.cr ? `CR ${r.cr}` : ''} {r.sourceName}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/**
 * Pin as a form, on a creature's compendium page in the player console: for the character paired
 * with the PC picked in My characters, else the first PC held (ADR 0091). Nowhere else: in the
 * Library there is no one character to pin to.
 */
export function FormToggle({ record }: { record: CompendiumRecord }) {
  const table = usePlayerTableIfAny();
  const mine =
    (table?.conn.link === 'open' ? table.conn.view?.mine : undefined) ??
    table?.last?.view.mine ??
    [];
  const picked = mine.find((c) => creatureKey(c) === table?.selected);
  const pcId = (picked?.kind === 'pc' ? picked : mine.find((c) => c.kind === 'pc'))?.id ?? null;
  const characterId = useJoinedStore(
    (s) => s.current?.sheets.find((p) => p.pcId === pcId)?.characterId ?? null,
  );
  const character = useCharacterStore((s) => s.characters.find((c) => c.id === characterId));
  const change = useCharacterStore((s) => s.change);
  if (record.kind !== 'monster' || !character) return null;
  const forms = character.forms ?? [];
  const on = forms.some((f) => f.key === record.key);
  return (
    <button
      type="button"
      className={`chrome-btn${on ? ' on' : ''}`}
      aria-label="Pin as a form"
      aria-pressed={on}
      title={
        on
          ? `${record.displayName} is one of ${character.name}’s forms. Click to unpin it`
          : `Pin ${record.displayName} as a form of ${character.name}, to read on the Sheets tab`
      }
      onClick={() =>
        change(character.id, {
          forms: on ? forms.filter((f) => f.key !== record.key) : [...forms, formRef(record)],
        })
      }
    >
      <Icon name="paw" />
    </button>
  );
}

/** A form on the Sheets tab: its stat block, under the character's own live HP and conditions. */
export function FormSheet({
  form,
  character,
  live,
}: {
  form: SheetRef;
  character: Character;
  /** The character's live HP and conditions, while at the table. */
  live?: ReactNode;
}) {
  return (
    <div className="sheet-view" data-testid="form-sheet">
      <div className="sheet-view-head">
        <h2 className="sheet-view-name">{form.name}</h2>
        <span className="muted small">
          A form of {character.name}. Hit points, conditions and the token stay {character.name}’s.
        </span>
      </div>
      {live}
      <LinkedText sheetRef={form} />
    </div>
  );
}
