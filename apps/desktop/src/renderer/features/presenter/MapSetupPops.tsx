import { useState } from 'react';
import { ulid } from 'ulid';
import { mediaUrl } from '@trifold/api';
import {
  DEFAULT_BLANK,
  addBackground,
  activeBackgroundOf,
  backgroundsOf,
  removeBackground,
  renameBackground,
  replaceBackgroundImage,
  sameShape,
  showBackground,
  type Point,
  stepCameraZoom,
} from '@trifold/rules';
import type { Scene } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { InlineConfirm } from '../shell/InlineConfirm';
import { Icon } from '../shell/icons';
import { MapPop } from './MapPop';
import type { SceneCommit, ScenePatch } from './sceneUpdate';

/**
 * The map tool strip's setup pop-ups (DESIGN.md §6.5): the grid and its alignment, the map's
 * backgrounds, and the player camera. Each is its button and its pop-up; MapEditor says which
 * one is open. AlignPreview, drawn on the map while aligning, is here with the grid.
 */

type Grid = NonNullable<Scene['grid']>;

/** What every pop-up here is told by the tool strip. */
interface PopProps {
  open: boolean;
  onToggle(): void;
  onClose(): void;
}

export function GridPop({
  open,
  onToggle,
  onClose,
  scene,
  grid,
  aligning,
  alignCells,
  setAlignCells,
  onAlign,
  patchGrid,
  patch,
}: PopProps & {
  scene: Scene;
  grid: Grid;
  /** True while the map waits for the alignment clicks. */
  aligning: boolean;
  alignCells: number;
  setAlignCells(cells: number): void;
  /** Starts aligning: the map waits for two corners. */
  onAlign(): void;
  patchGrid(p: Partial<Grid>): void;
  patch(p: ScenePatch): void;
}) {
  return (
    <MapPop
      open={open}
      onClose={onClose}
      label="Grid settings"
      side="right"
      trigger={
        <button
          type="button"
          className={`chrome-btn${open || aligning ? ' on' : ''}`}
          aria-label="Grid"
          aria-haspopup="dialog"
          aria-expanded={open}
          title="Grid: align it to the map, cell size, colour"
          onClick={onToggle}
        >
          <Icon name="grid" />
        </button>
      }
    >
      <h3>Grid</h3>
      <div className="map-align-row">
        <button
          type="button"
          className="btn"
          title="Click two opposite corners of a square block of cells on the map. A bigger block (10×10 or more) aligns a printed grid far more accurately than one cell."
          onClick={onAlign}
        >
          Align grid to map
        </button>
        <label className="field">
          Cells across
          <input
            type="number"
            className="narrow"
            min={1}
            max={200}
            step={1}
            value={alignCells}
            title="How many cells wide (and tall) the block you click is. 1 is one cell; 10 means click opposite corners of a 10×10 block."
            onChange={(e) =>
              setAlignCells(Math.min(200, Math.max(1, Math.floor(Number(e.target.value) || 1))))
            }
          />
        </label>
      </div>
      <div className="map-pop-fields">
        <label className="field">
          Cell px
          <input
            type="number"
            className="narrow"
            min={4}
            step={0.5}
            value={grid.cellPx}
            onChange={(e) => patchGrid({ cellPx: Math.max(4, Number(e.target.value) || 70) })}
          />
        </label>
        <label className="field">
          Offset x
          <input
            type="number"
            className="narrow"
            value={grid.offsetX}
            onChange={(e) => patchGrid({ offsetX: Number(e.target.value) || 0 })}
          />
        </label>
        <label className="field">
          Offset y
          <input
            type="number"
            className="narrow"
            value={grid.offsetY}
            onChange={(e) => patchGrid({ offsetY: Number(e.target.value) || 0 })}
          />
        </label>
        <label className="field">
          Colour
          <input
            type="color"
            value={grid.color}
            onChange={(e) => patchGrid({ color: e.target.value })}
          />
        </label>
        <label className="field">
          Opacity
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={grid.opacity}
            onChange={(e) => patchGrid({ opacity: Number(e.target.value) })}
          />
        </label>
        <label className="field inline">
          <input
            type="checkbox"
            checked={grid.showToPlayers}
            onChange={(e) => patchGrid({ showToPlayers: e.target.checked })}
          />
          Show to players
        </label>
      </div>
      {scene.kind === 'blankGrid' && (
        <div className="map-pop-fields">
          <label className="field">
            Columns
            <input
              type="number"
              className="narrow"
              min={1}
              max={200}
              value={(scene.blank ?? DEFAULT_BLANK).cols}
              onChange={(e) =>
                patch({
                  blank: {
                    ...(scene.blank ?? DEFAULT_BLANK),
                    cols: Math.max(1, Number(e.target.value) || 1),
                  },
                })
              }
            />
          </label>
          <label className="field">
            Rows
            <input
              type="number"
              className="narrow"
              min={1}
              max={200}
              value={(scene.blank ?? DEFAULT_BLANK).rows}
              onChange={(e) =>
                patch({
                  blank: {
                    ...(scene.blank ?? DEFAULT_BLANK),
                    rows: Math.max(1, Number(e.target.value) || 1),
                  },
                })
              }
            />
          </label>
          <label className="field">
            Backdrop
            <select
              value={scene.backdrop ?? 'parchment'}
              onChange={(e) => patch({ backdrop: e.target.value as Scene['backdrop'] })}
            >
              <option value="parchment">Parchment</option>
              <option value="stone">Stone</option>
              <option value="dark">Dark</option>
            </select>
          </label>
        </div>
      )}
    </MapPop>
  );
}

/** A map scene's backgrounds: switch the art (day, night…) and keep tokens and grid. */
export function BackgroundsPop({
  open,
  onToggle,
  onClose,
  scene,
  slug,
  commit,
}: PopProps & { scene: Scene; slug: string; commit(next: SceneCommit): void }) {
  const importSceneImage = useCampaignStore((s) => s.importSceneImage);
  /** The background whose delete waits on the inline confirm. */
  const [confirmBg, setConfirmBg] = useState<string | null>(null);
  const backgrounds = backgroundsOf(scene);
  const activeBackground = activeBackgroundOf(scene);
  const addBackgroundFile = async () => {
    const image = await importSceneImage();
    if (!image) return;
    // The scene as it is after the file dialog, which a player's phone may have changed.
    commit((latest) =>
      addBackground(latest, {
        id: ulid(),
        name: `Background ${backgroundsOf(latest).length + 1}`,
        image,
      }),
    );
  };
  const replaceBackgroundFile = async (id: string) => {
    const image = await importSceneImage();
    if (image) commit((latest) => replaceBackgroundImage(latest, id, image));
  };
  return (
    <MapPop
      open={open}
      onClose={onClose}
      label="Backgrounds"
      side="right"
      trigger={
        <button
          type="button"
          className={`chrome-btn${open ? ' on' : ''}`}
          aria-label="Backgrounds"
          aria-haspopup="dialog"
          aria-expanded={open}
          title="Backgrounds: switch the map's art (day, night…) and keep tokens and grid"
          onClick={onToggle}
        >
          <Icon name="image" />
        </button>
      }
    >
      <h3>Backgrounds</h3>
      <ul className="picker-list bg-list">
        {backgrounds.map((b, i) => {
          const showing = b.id === activeBackground?.id;
          return (
            <li key={b.id} className={showing ? 'showing' : undefined}>
              <img
                className="bg-thumb"
                src={mediaUrl(slug, b.image.displayPath)}
                alt=""
                draggable={false}
              />
              <input
                type="text"
                aria-label={`Background ${i + 1} name`}
                value={b.name}
                onChange={(e) => commit(renameBackground(scene, b.id, e.target.value))}
              />
              {confirmBg === b.id ? (
                <InlineConfirm
                  name={b.name}
                  onConfirm={() => {
                    setConfirmBg(null);
                    commit(removeBackground(scene, b.id));
                  }}
                  onKeep={() => setConfirmBg(null)}
                />
              ) : (
                <>
                  <button
                    type="button"
                    className={`chrome-btn xs${showing ? ' on' : ''}`}
                    disabled={showing}
                    aria-pressed={showing}
                    aria-label={`${showing ? 'Showing' : 'Show'} ${b.name}`}
                    title={showing ? 'Showing on the map' : 'Show this background'}
                    onClick={() => commit(showBackground(scene, b.id))}
                  >
                    <Icon name="eye" />
                  </button>
                  <button
                    type="button"
                    className="chrome-btn xs"
                    aria-label={`Replace ${b.name} image`}
                    title="Replace image…: pick a new file, keep the name"
                    onClick={() => void replaceBackgroundFile(b.id)}
                  >
                    <Icon name="folder" />
                  </button>
                  <button
                    type="button"
                    className="chrome-btn xs danger"
                    aria-label={`Delete ${b.name}`}
                    title="Delete this background (the image file stays in the campaign folder)"
                    disabled={backgrounds.length < 2}
                    onClick={() => setConfirmBg(b.id)}
                  >
                    <Icon name="trash" />
                  </button>
                </>
              )}
            </li>
          );
        })}
      </ul>
      {activeBackground && backgrounds.some((b) => !sameShape(b.image, activeBackground.image)) && (
        <p className="muted small">
          Some art has a different shape; check the grid after switching.
        </p>
      )}
      <button type="button" className="btn" onClick={() => void addBackgroundFile()}>
        Add background…
      </button>
      <p className="muted small">Tokens and grid stay put; the TV crossfades.</p>
    </MapPop>
  );
}

/** The player camera: what the TV shows (the dashed box). */
export function CameraPop({
  open,
  onToggle,
  onClose,
  scene,
  patch,
  onMirror,
}: PopProps & {
  scene: Scene;
  patch(p: ScenePatch): void;
  /** Has the TV follow the GM's view of the map (ADR 0097). */
  onMirror(): void;
}) {
  const camera = scene.playerCamera;
  const fitZoom = camera.fitZoom ?? 1;
  const setFitZoom = (z: number) =>
    patch((latest) => ({ playerCamera: { ...latest.playerCamera, fitZoom: z } }));
  return (
    <MapPop
      open={open}
      onClose={onClose}
      label="Player camera"
      side="right"
      trigger={
        <button
          type="button"
          className={`chrome-btn${open ? ' on' : ''}`}
          aria-label="Camera"
          aria-haspopup="dialog"
          aria-expanded={open}
          title="Player camera: what the TV shows (the dashed box)"
          onClick={onToggle}
        >
          <Icon name="camera" />
        </button>
      }
    >
      <h3>Player camera</h3>
      <div className="seg" role="group" aria-label="Camera mode">
        {(
          [
            ['fitMap', 'Fit map'],
            ['fitTokens', 'Fit tokens'],
            ['follow', 'Follow active'],
          ] as const
        ).map(([m, label]) => (
          <button
            key={m}
            type="button"
            className="btn small"
            aria-pressed={camera.mode === m}
            onClick={() =>
              patch((latest) => ({ playerCamera: { ...latest.playerCamera, mode: m } }))
            }
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          className="btn small"
          aria-pressed={camera.mode === 'manual'}
          onClick={onMirror}
          title="The TV moves with your view as you pan and zoom the map"
        >
          Mirror my view
        </button>
      </div>
      {(camera.mode === 'fitTokens' || camera.mode === 'follow') && (
        <div className="row camera-zoom" role="group" aria-label="Camera zoom">
          <span className="muted small">Zoom</span>
          <button
            type="button"
            className="chrome-btn"
            aria-label="Zoom out"
            title="Zoom out: the TV shows more around the tokens"
            disabled={fitZoom <= stepCameraZoom(fitZoom, -1)}
            onClick={() => setFitZoom(stepCameraZoom(fitZoom, -1))}
          >
            <Icon name="minus" />
          </button>
          <button
            type="button"
            className="btn small"
            aria-label={`Zoom ${Math.round(fitZoom * 100)}%, reset`}
            title="Reset the zoom"
            disabled={fitZoom === 1}
            onClick={() => setFitZoom(1)}
          >
            {Math.round(fitZoom * 100)}%
          </button>
          <button
            type="button"
            className="chrome-btn"
            aria-label="Zoom in"
            title="Zoom in: the TV shows the tokens closer"
            disabled={fitZoom >= stepCameraZoom(fitZoom, 1)}
            onClick={() => setFitZoom(stepCameraZoom(fitZoom, 1))}
          >
            <Icon name="plus" />
          </button>
        </div>
      )}
      {camera.mode === 'manual' && (
        <p className="muted small">The TV moves with your view while this map is open.</p>
      )}
    </MapPop>
  );
}

/**
 * Rubber-band preview while aligning: the block of cells the two clicks would span, drawn as a
 * grid so the DM can see its lines land on the map's own grid before committing.
 */
export function AlignPreview({ a, b, cells }: { a: Point; b: Point; cells: number }) {
  const left = Math.min(a.x, b.x);
  const top = Math.min(a.y, b.y);
  const w = Math.abs(b.x - a.x);
  const h = Math.abs(b.y - a.y);
  if (w < 1 || h < 1) return null;
  const n = Math.max(1, Math.floor(cells));
  const lines: string[] = [];
  for (let i = 0; i <= n; i++) {
    const x = (w * i) / n;
    const y = (h * i) / n;
    lines.push(`M ${x} 0 L ${x} ${h}`, `M 0 ${y} L ${w} ${y}`);
  }
  return (
    <svg
      className="align-preview"
      style={{ left, top }}
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      aria-hidden="true"
    >
      <path d={lines.join(' ')} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
