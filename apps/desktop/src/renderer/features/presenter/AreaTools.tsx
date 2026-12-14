import { AREA_DEFAULT_FT, AREA_KINDS, clamp } from '@trifold/rules';
import { useState } from 'react';
import { hk } from '../../platform';
import { capitalize } from '../compendium/formatting';
import type { AreaToolState } from './useAreaTool';
import { plural } from '../../format';

/** The area tools under the map while area mode is on (ADR 0050): shape, size, hint. */
export function AreaTools({ area: a, onDone }: { area: AreaToolState; onDone(): void }) {
  const { areaTool, areaDrawn, pickArea } = a;
  // The box keeps what is typed, so "20" can be typed through "2". A whole number from 5 to 500
  // reshapes at once; anything else waits for Enter or leaving the box, which clamp it.
  const [typed, setTyped] = useState<string | null>(null);
  const commit = () => {
    if (typed === null) return;
    setTyped(null);
    const n = Math.round(Number(typed));
    const sizeFt = typed.trim() === '' || !Number.isFinite(n) ? 5 : clamp(n, 5, 500);
    if (sizeFt !== areaTool.sizeFt) pickArea({ ...areaTool, sizeFt });
  };
  return (
    <div className="fog-tools" role="toolbar" aria-label="Area tools">
      <span className="seg" role="group" aria-label="Area shape">
        {AREA_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            className="btn small"
            aria-pressed={areaTool.kind === k}
            onClick={() => pickArea({ kind: k, sizeFt: AREA_DEFAULT_FT[k] })}
          >
            {capitalize(k)}
          </button>
        ))}
      </span>
      <label className="field inline">
        {areaTool.kind === 'sphere' ? 'Radius' : areaTool.kind === 'cube' ? 'Side' : 'Length'}
        <input
          type="number"
          className="narrow"
          aria-label="Size in feet"
          min={5}
          max={500}
          step={5}
          value={typed ?? areaTool.sizeFt}
          onChange={(e) => {
            const text = e.target.value;
            setTyped(text);
            const n = Number(text);
            if (text.trim() !== '' && Number.isInteger(n) && n >= 5 && n <= 500)
              pickArea({ ...areaTool, sizeFt: n });
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
          }}
        />
        ft
      </label>
      <p className="muted small fog-hint" role="status" data-testid="area-hint">
        {areaDrawn
          ? `${areaDrawn.label}: ${plural(areaDrawn.squares.length, 'square')}. Drag again to move it; ${hk('Escape')} clears.`
          : areaTool.kind === 'sphere'
            ? 'Click where it centres (it snaps to a grid corner). Right-drag pans.'
            : 'Drag from the point of origin to aim it. Right-drag pans.'}
      </p>
      <button
        type="button"
        className="btn small"
        disabled={!a.area}
        onClick={() => a.setArea(null)}
      >
        Clear
      </button>
      <button type="button" className="btn small" onClick={onDone}>
        Done
      </button>
    </div>
  );
}
