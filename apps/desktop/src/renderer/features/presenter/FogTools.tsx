import { hk } from '../../platform';
import { Icon } from '../shell/icons';
import { allShape, dragRect, svgPoints } from './fog';
import type { FogToolState } from './useFogTool';
import { comboOf } from '../../hotkeys';

/** The fog tools under the map while fog mode is on (ADR 0029): brush, shape, undo and hint. */
export function FogTools({ fog: f, onDone }: { fog: FogToolState; onDone(): void }) {
  const { fog, fogTool, setFogTool, fogGrid, fogPoints } = f;
  return (
    <div className="fog-tools" role="toolbar" aria-label="Fog tools">
      <label className="check" title="Off shows the players the whole map; your shapes stay">
        <input
          type="checkbox"
          checked={fog.enabled}
          onChange={(e) => f.setFog({ ...fog, enabled: e.target.checked })}
        />
        Fog on
      </label>
      <span className="seg" role="group" aria-label="Fog brush">
        {(['reveal', 'hide'] as const).map((m) => (
          <button
            key={m}
            type="button"
            className="btn small"
            aria-pressed={fogTool.mode === m}
            onClick={() => setFogTool({ ...fogTool, mode: m })}
          >
            {m === 'reveal' ? 'Reveal' : 'Hide'}
          </button>
        ))}
      </span>
      <span className="icon-toolbar" role="group" aria-label="Fog shape">
        <button
          type="button"
          className={`chrome-btn${fogTool.shape === 'rect' ? ' on' : ''}`}
          aria-pressed={fogTool.shape === 'rect'}
          aria-label="Rectangle"
          title="Rectangle: drag across the map"
          onClick={() => {
            f.setFogPoints([]);
            setFogTool({ ...fogTool, shape: 'rect' });
          }}
        >
          <Icon name="square" />
        </button>
        <button
          type="button"
          className={`chrome-btn${fogTool.shape === 'poly' ? ' on' : ''}`}
          aria-pressed={fogTool.shape === 'poly'}
          aria-label="Polygon"
          title="Polygon: click its corners"
          onClick={() => setFogTool({ ...fogTool, shape: 'poly' })}
        >
          <Icon name="polygon" />
        </button>
      </span>
      <button type="button" className="btn small" onClick={() => f.addFog(allShape('reveal'))}>
        Reveal all
      </button>
      <button type="button" className="btn small" onClick={() => f.addFog(allShape('hide'))}>
        Hide all
      </button>
      <button
        type="button"
        className="chrome-btn"
        aria-label="Undo fog"
        title={`Undo the last fog change (${hk(comboOf('map.fog.undo'))})`}
        disabled={f.fogUndo.length === 0}
        onClick={f.undoFog}
      >
        <Icon name="undo" />
      </button>
      <p className="muted small fog-hint" role="status">
        {fogTool.shape === 'rect'
          ? `Drag to ${fogTool.mode}${fogGrid ? ` whole cells (${hk('Alt')} draws freely)` : ''}. Right-drag pans.`
          : fogPoints.length
            ? `Click the first corner, double-click or press ${hk('Enter')} to finish; ${hk('Backspace')} undoes a corner.`
            : `Click the corners of the area to ${fogTool.mode}. Right-drag pans.`}
      </p>
      <button type="button" className="btn small" onClick={onDone}>
        Done
      </button>
    </div>
  );
}

/** The fog shape being drawn, over the map in map pixels. */
export function FogDraft({
  fog: f,
  width,
  height,
  zoom,
}: {
  fog: FogToolState;
  width: number;
  height: number;
  zoom: number;
}) {
  const { fogDrag, fogPoints, fogHover, fogGrid } = f;
  if (!fogDrag && fogPoints.length === 0) return null;
  return (
    <svg
      className={`fog-draft ${f.fogTool.mode}`}
      data-testid="fog-draft"
      width={width}
      height={height}
      aria-hidden="true"
    >
      {fogDrag &&
        (() => {
          const r = dragRect(fogDrag.a, fogDrag.b, fogDrag.free ? null : fogGrid);
          return <rect x={r.x} y={r.y} width={r.w} height={r.h} />;
        })()}
      {fogPoints.length > 0 && (
        <polyline
          points={svgPoints(
            [...fogPoints, ...(fogHover ? [fogHover] : [])].flatMap((p) => [p.x, p.y]),
          )}
        />
      )}
      {fogPoints.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r={Math.max(3, 5 / zoom)} />
      ))}
    </svg>
  );
}
