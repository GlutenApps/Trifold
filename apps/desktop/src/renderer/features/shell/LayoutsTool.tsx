import { InlineConfirm } from './InlineConfirm';
import { useMemo, useState } from 'react';
import { describeLayout, matchesPreset, ROLE_TOOLS } from '../../stores/shellLayout';
import { presetsFor, useShellStore } from '../../stores/shellStore';
import { Icon } from './icons';
import { layoutCombo } from '../../hotkeys';
import { hk } from '../../platform';

/**
 * Named layouts (ADR 0004, layouts are app-wide; a pop-up since ADR 0009): apply, overwrite
 * with the screen as it is now, rename, reorder, delete, save the current arrangement as a new
 * one. Nothing is locked. The list is the loaded console's role's: the GM's layouts in a GM
 * console, the player's in a joined campaign, each shared by every campaign of that role.
 */
export function LayoutsTool() {
  const layout = useShellStore((s) => s.layout);
  const role = useShellStore((s) => s.role);
  const gmPresets = useShellStore((s) => s.presets);
  const playerPresets = useShellStore((s) => s.playerPresets);
  const presets = useMemo(
    () => presetsFor(role, gmPresets, playerPresets),
    [role, gmPresets, playerPresets],
  );
  const webTabs = useShellStore((s) => s.webTabs);
  const applyLayout = useShellStore((s) => s.applyLayout);
  const savePreset = useShellStore((s) => s.savePreset);
  const updatePreset = useShellStore((s) => s.updatePreset);
  const renamePreset = useShellStore((s) => s.renamePreset);
  const movePreset = useShellStore((s) => s.movePreset);
  const deletePreset = useShellStore((s) => s.deletePreset);
  const restore = useShellStore((s) => s.restoreStarterLayouts);
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<{ index: number; value: string } | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);

  return (
    <div className="layouts">
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          savePreset(name);
          setName('');
        }}
      >
        <input
          type="text"
          aria-label="New layout name"
          placeholder="Name the screen as it is now…"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className="btn primary" disabled={!name.trim()}>
          Save current as new
        </button>
      </form>
      <p className="muted small">
        A layout keeps which tabs are open, where, and the dock. {hk('Ctrl+1')} to {hk('Ctrl+9')}{' '}
        apply the first nine.
      </p>

      {presets.length === 0 && <p className="muted">No layouts yet. Save the screen above.</p>}
      <ol className="layout-list" aria-label="Layouts">
        {presets.map((preset, index) => {
          const current = matchesPreset(layout, preset.layout, ROLE_TOOLS[role]);
          return (
            <li key={index} className={`layout-row${current ? ' current' : ''}`}>
              <span className="layout-hotkey kbd">{index < 9 ? hk(layoutCombo(index)) : ''}</span>
              {renaming?.index === index ? (
                <form
                  className="layout-rename"
                  onSubmit={(e) => {
                    e.preventDefault();
                    renamePreset(index, renaming.value);
                    setRenaming(null);
                  }}
                >
                  <input
                    type="text"
                    aria-label="Layout name"
                    value={renaming.value}
                    autoFocus
                    onChange={(e) => setRenaming({ index, value: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setRenaming(null);
                    }}
                  />
                  <button type="submit" className="btn">
                    Rename
                  </button>
                  <button type="button" className="btn" onClick={() => setRenaming(null)}>
                    Cancel
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  className="layout-apply"
                  aria-label={`Apply layout ${preset.name}`}
                  aria-current={current ? 'true' : undefined}
                  onClick={() => applyLayout(index)}
                >
                  <strong>
                    {preset.name}
                    {current && <span className="badge roll">current</span>}
                  </strong>
                  <span className="muted small">{describeLayout(preset.layout, webTabs)}</span>
                </button>
              )}
              {deleting === index ? (
                <InlineConfirm
                  name={preset.name}
                  onConfirm={() => {
                    deletePreset(index);
                    setDeleting(null);
                  }}
                  onKeep={() => setDeleting(null)}
                />
              ) : (
                <span className="row-actions">
                  <button
                    type="button"
                    className="chrome-btn xs"
                    title="Overwrite with the screen as it is now"
                    aria-label={`Overwrite layout ${preset.name}`}
                    disabled={current}
                    onClick={() => updatePreset(index)}
                  >
                    <Icon name="refresh" />
                  </button>
                  <button
                    type="button"
                    className="chrome-btn xs"
                    title="Rename"
                    aria-label={`Rename layout ${preset.name}`}
                    onClick={() => setRenaming({ index, value: preset.name })}
                  >
                    <Icon name="pencil" />
                  </button>
                  <button
                    type="button"
                    className="chrome-btn xs"
                    title="Move up"
                    aria-label={`Move layout ${preset.name} up`}
                    disabled={index === 0}
                    onClick={() => movePreset(index, -1)}
                  >
                    <Icon name="up" />
                  </button>
                  <button
                    type="button"
                    className="chrome-btn xs"
                    title="Move down"
                    aria-label={`Move layout ${preset.name} down`}
                    disabled={index === presets.length - 1}
                    onClick={() => movePreset(index, 1)}
                  >
                    <Icon name="down" />
                  </button>
                  <button
                    type="button"
                    className="chrome-btn xs danger"
                    title="Delete"
                    aria-label={`Delete layout ${preset.name}`}
                    onClick={() => setDeleting(index)}
                  >
                    <Icon name="trash" />
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {role === 'gm' && (
        <div className="row">
          <button type="button" className="btn" onClick={restore}>
            Bring back the starter layouts
          </button>
          <span className="muted small">
            Adds Prep, Table and Combat again if you deleted them.
          </span>
        </div>
      )}
    </div>
  );
}
