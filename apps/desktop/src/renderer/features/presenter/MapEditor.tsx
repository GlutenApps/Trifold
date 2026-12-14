import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { mediaUrl } from '@trifold/api';
import {
  DEFAULT_GRID,
  alignFromClicks,
  cameraRect,
  cellCentre,
  mapSize,
  pixelToGrid,
  rulerLabel,
  sceneInPlay,
  snap,
  squaresBetween,
  turnOrderByToken,
  unlinkedCombatants,
  type Point,
} from '@trifold/rules';
import { nowIso, type Combatant, type NPC, type Scene, type Token } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { useSceneStore } from '../../stores/sceneStore';
import { usePresenterStore } from '../../stores/presenterStore';
import { useIconStore } from '../../stores/iconStore';
import { useArtStore } from '../../stores/artStore';
import { Icon } from '../shell/icons';
import { AreaLayer, FogLayer, GridLines, RulerLayer } from '../../../playerUi/MapLayer';
import { comboOf, isTyping, registerHotkey } from '../../hotkeys';
import { hk } from '../../platform';
import { activeFog, tokensInView } from './fog';
import { MapActions } from './MapActions';
import type { SceneCommit, ScenePatch } from './sceneUpdate';
import { withPartyPlaced, withPendingPlaced, type Pending } from './mapPlacing';
import { useFogTool } from './useFogTool';
import { useRulerTool } from './useRulerTool';
import { useAreaTool } from './useAreaTool';
import { useTokenActions } from './useTokenActions';
import { FogDraft, FogTools } from './FogTools';
import { AreaTools } from './AreaTools';
import { AlignPreview, BackgroundsPop, CameraPop, GridPop } from './MapSetupPops';
import { cameraForView, sameView, viewCamera, type DmCamera } from './mirrorView';
import { CreaturePop, PartyPop } from './MapTokenPops';
import { TokenMenu } from './TokenMenu';
import { TokenInspector } from './TokenInspector';
import { MapTokenLayer } from './MapTokenLayer';
import { useParty } from '../campaign/party';

/**
 * The console side of a map or blank-grid scene (DESIGN.md §6.5), shown inside the TV tab
 * (ADR 0008): the DM camera, grid alignment, backgrounds, token placement and drag, the player
 * camera, and the links between tokens and a running fight (ADR 0012). The types and constants
 * here belong to the editor's modes and pop-ups; `MapEditor` further down has the detail.
 *
 * MapEditor keeps the layout, the camera, the modes and the pointer; the pieces live beside it:
 * the fog, ruler and area tools (useFogTool, useRulerTool, useAreaTool, with FogTools and
 * AreaTools under the map), the token actions (useTokenActions, shown by TokenMenu and
 * TokenInspector), the token discs (MapTokenLayer), placing tokens (mapPlacing), the tool
 * strip's pop-ups (MapSetupPops, MapTokenPops), and the action bar (MapActions) with the fight
 * it starts (mapFight).
 */

type Mode = 'select' | 'align' | 'party' | 'place' | 'fog' | 'ruler' | 'area';

/** The drawing tools: each a mode with its own key, opened and closed the same way. */
type ToolMode = 'fog' | 'ruler' | 'area';

/** The tool strip's and action bar's pop-ups; one open at a time. */
type Pop = 'grid' | 'backgrounds' | 'camera' | 'party' | 'creature' | 'encounter';

const ZOOM_MIN = 0.05;
const ZOOM_MAX = 8;
/** How often, at most, Mirror my view writes the GM's view while it moves. */
const MIRROR_MS = 120;
const NO_SCENES: Scene[] = [];
const NO_NPCS: NPC[] = [];
const NO_COMBATANTS: Combatant[] = [];

/**
 * Table-time hotkeys (CLAUDE.md): F opens and closes the fog tools on the map shown (Ctrl+Z then
 * undoes the last fog change, see useFogTool), S the area shapes and R the ruler.
 */
const TOOL_KEYS: { mode: ToolMode; id: string; combo: string; description: string }[] = [
  {
    mode: 'fog',
    id: 'map.fog',
    combo: comboOf('map.fog'),
    description: 'Fog of war tools on the map',
  },
  {
    mode: 'area',
    id: 'map.area',
    combo: comboOf('map.area'),
    description: 'Area shapes (cone, sphere, cube, line) on the map',
  },
  {
    mode: 'ruler',
    id: 'map.ruler',
    combo: comboOf('map.ruler'),
    description: 'Movement ruler on the map',
  },
];

/**
 * The console side of a map or blank-grid scene (DESIGN.md §6.5): DM camera, grid alignment,
 * tokens with snap-to-grid drag and party placement, the player camera and its
 * viewport rectangle, and "start combat" from the placed creatures.
 */
export function MapEditor({
  scene,
  slug,
  onChange,
}: {
  scene: Scene;
  slug: string;
  onChange(scene: Scene): void;
}) {
  const pcs = useParty();
  const npcs = useCampaignStore((s) => s.current?.npcs ?? NO_NPCS);
  const encounters = useCampaignStore((s) => s.current?.encounters ?? []);
  const moving = usePresenterStore((s) => s.moving);
  const combatState = useCombatStore((s) => s.state);
  const combatEncounterId = useCombatStore((s) => s.encounterId);
  const relinkTokens = useCombatStore((s) => s.relinkTokens);
  const scenes = useCampaignStore((s) => s.current?.scenes ?? NO_SCENES);
  const liveSceneId = usePresenterStore((s) => s.state.scene?.id ?? null);
  const glyphFor = useIconStore((s) => s.glyphForCreature);
  // Creature art set anywhere (the Images page, another map) redraws the tokens here (ADR 0033).
  useArtStore((s) => s.byKey);
  const loadIcons = useIconStore((s) => s.load);
  const aspect = usePresenterStore((s) => s.liveOptions.aspect);
  const aspectRef = useRef(aspect);
  aspectRef.current = aspect;
  const artStoreError = useArtStore((s) => s.error);
  const clearArtStoreError = useArtStore((s) => s.clearError);

  const containerRef = useRef<HTMLDivElement>(null);
  const [cam, setCam] = useState<DmCamera>({ x: 0, y: 0, zoom: 0.25 });
  const [mode, setMode] = useState<Mode>('select');
  const [pending, setPending] = useState<Pending | null>(null);
  const [alignFirst, setAlignFirst] = useState<Point | null>(null);
  const [alignHover, setAlignHover] = useState<Point | null>(null);
  const [alignCells, setAlignCells] = useState(1);
  const [pop, setPop] = useState<Pop | null>(null);
  const drag = useRef<{
    tokenId: string;
    dx: number;
    dy: number;
    start: { x: number; y: number };
  } | null>(null);
  const pan = useRef<{ startX: number; startY: number; camX: number; camY: number } | null>(null);

  const grid = scene.grid ?? DEFAULT_GRID;
  const size = mapSize(scene);
  const activeCombatant =
    combatState && combatState.turnIndex >= 0
      ? combatState.combatants[combatState.turnIndex]
      : null;
  const activeTokenId = activeCombatant?.tokenId ?? null;
  const deadTokens = new Set(
    combatState?.combatants.filter((c) => c.dead && c.tokenId).map((c) => c.tokenId) ?? [],
  );
  // The fight on this map (ADR 0012): only the map in play compares itself with the tracker.
  const fightEncounter = encounters.find((e) => e.id === combatEncounterId) ?? null;
  const fighters = combatState?.combatants ?? NO_COMBATANTS;
  const inPlay = !!combatState && sceneInPlay(scenes, liveSceneId, fightEncounter)?.id === scene.id;
  const turnOrder = inPlay ? turnOrderByToken(fighters) : new Map<string, number>();
  const fighterByToken = new Map(
    inPlay ? fighters.filter((c) => c.tokenId).map((c) => [c.tokenId!, c] as const) : [],
  );
  const tokensRef = useRef(scene.tokens);
  tokensRef.current = scene.tokens;
  const unlinkedKey = inPlay
    ? unlinkedCombatants(fighters, scene.tokens)
        .map((c) => c.id)
        .join(',')
    : '';
  const tokensKey = scene.tokens.map((t) => t.id).join(',');
  useEffect(() => {
    if (inPlay && unlinkedKey) relinkTokens(tokensRef.current);
  }, [inPlay, unlinkedKey, tokensKey, relinkTokens]);

  // Changes land on the scene as it is then, not as it was when an awaited action began.
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  // This render's `commit` belongs to this scene: an action that awaited (Place encounter, Start
  // combat, Set art) while the GM stepped to another map lands on the map it began on.
  const ownId = scene.id;
  const commit = (next: SceneCommit) => {
    const change = (latest: Scene): Scene => ({
      ...(typeof next === 'function' ? next(latest) : next),
      updatedAt: nowIso(),
    });
    if (sceneRef.current.id !== ownId) useSceneStore.getState().patchScene(ownId, change);
    else onChange(change(sceneRef.current));
  };
  const patch = (p: ScenePatch) =>
    commit((latest) => ({ ...latest, ...(typeof p === 'function' ? p(latest) : p) }));
  const patchGrid = (p: Partial<Scene['grid'] & object>) => patch({ grid: { ...grid, ...p } });

  const tokens = useTokenActions({ scene, patch, pcs, npcs, fighters, fighterByToken });
  const { selectedTokenId, selectedToken, selectToken, setSelection, setMenu } = tokens;
  // ---------- fog of war (ADR 0029), the ruler (DESIGN.md §6.5), area shapes (ADR 0050) ----------
  const fogT = useFogTool(scene, patch, mode === 'fog');
  const { fog } = fogT;
  const rulerT = useRulerTool(scene, grid, liveSceneId);
  const { ruler, measure } = rulerT;
  const areaT = useAreaTool(scene, grid, size, liveSceneId);
  const { area, areaDrawn } = areaT;

  // The dashed box shows what the TV frames: tokens the players can see (not hidden, not fogged).
  const playerTokens = tokensInView(
    scene.tokens.filter((t) => !t.hidden),
    activeFog(scene.fog),
    grid,
  );
  const viewportRect = cameraRect(
    scene.playerCamera,
    size,
    grid,
    playerTokens,
    aspect,
    playerTokens.some((t) => t.id === activeTokenId) ? activeTokenId : null,
  );
  const togglePop = (p: Pop) => setPop(pop === p ? null : p);
  const closePop = () => setPop(null);

  // Fit the DM camera to the container whenever the scene (or its size) changes.
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const fit = () => {
      const cw = el.clientWidth;
      const ch = el.clientHeight;
      if (!cw || !ch) return;
      // A scene the TV mirrors opens on the view the TV shows, so opening it does not move the TV.
      const camera = sceneRef.current.playerCamera;
      if (camera.mode === 'manual') {
        const placed = cameraForView(
          camera,
          { width: cw, height: ch },
          { width: size.width, height: size.height },
          aspectRef.current,
        );
        if (placed.zoom >= ZOOM_MIN && placed.zoom <= ZOOM_MAX) {
          setCam(placed);
          return;
        }
      }
      const zoom = Math.min(cw / size.width, ch / size.height) * 0.95;
      setCam({ x: (cw - size.width * zoom) / 2, y: (ch - size.height * zoom) / 2, zoom });
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [scene.id, size.width, size.height]);

  useEffect(() => {
    void loadIcons();
  }, [loadIcons]);

  const mapPoint = (e: { clientX: number; clientY: number }): Point => {
    const rect = containerRef.current?.getBoundingClientRect();
    return {
      x: (e.clientX - (rect?.left ?? 0) - cam.x) / cam.zoom,
      y: (e.clientY - (rect?.top ?? 0) - cam.y) / cam.zoom,
    };
  };

  /** Starts placing an NPC once its stat block's size and type are known. */
  const beginNpc = async (npc: NPC) => {
    let size: string | undefined;
    let type: string | undefined;
    let subtype: string | undefined;
    if (npc.recordRef) {
      const record = await window.trifold.compendium.get(npc.recordRef.recordId).catch(() => null);
      if (record?.kind === 'monster') {
        size = record.data.size ?? undefined;
        type = record.data.type || undefined;
        subtype = record.data.subtype || undefined;
      }
    }
    beginPlacing('place', {
      kind: 'npc',
      npc,
      ...(size ? { size } : {}),
      ...(type ? { type } : {}),
      ...(subtype ? { subtype } : {}),
    });
  };

  const placeParty = (at: Point) =>
    patch({ tokens: withPartyPlaced(scene.tokens, pcs, pixelToGrid(at.x, at.y, grid)) });

  const placePending = (at: Point) => {
    if (!pending) return;
    const cell = snap(pixelToGrid(at.x, at.y, grid));
    const { tokens: next, placed } = withPendingPlaced(scene.tokens, pending, cell, glyphFor);
    patch({ tokens: next });
    selectToken(placed.id);
  };

  /** A click on the map while a placing mode is on. */
  const placeAt = (at: Point, keepPlacing: boolean) => {
    if (mode === 'party') {
      placeParty(at);
      setMode('select');
      return;
    }
    placePending(at);
    if (!keepPlacing || pending?.kind === 'pc' || pending?.kind === 'npc') {
      setPending(null);
      setMode('select');
    }
  };

  /** Pans the DM camera from this press; the map keeps the pointer until it is let go. */
  const startPan = (e: ReactPointerEvent<HTMLDivElement>) => {
    pan.current = { startX: e.clientX, startY: e.clientY, camX: cam.x, camY: cam.y };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const onBackgroundDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (mode === 'fog' || mode === 'ruler' || mode === 'area') {
      onToolDown(e);
      return;
    }
    if (e.button === 2) return;
    setMenu(null);
    const at = mapPoint(e);
    if (mode === 'align') {
      if (!alignFirst) {
        setAlignFirst(at);
        return;
      }
      const derived = alignFromClicks(alignFirst, at, alignCells);
      if (derived) patchGrid(derived);
      setAlignFirst(null);
      setAlignHover(null);
      setMode('select');
      return;
    }
    if (mode === 'party' || mode === 'place') {
      placeAt(at, e.shiftKey);
      return;
    }
    setSelection(null);
    startPan(e);
  };

  /**
   * The drawing tools: the left button draws (fog: a rectangle by dragging, a polygon by
   * clicking its corners; the ruler: from square to square; an area shape (ADR 0050): its point
   * of origin, then the drag aims it); the right or middle button pans, so the map still moves
   * while drawing.
   */
  const onToolDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    setMenu(null);
    if (e.button !== 0) {
      startPan(e);
      return;
    }
    const at = mapPoint(e);
    if (mode === 'fog') {
      // A polygon's corner is a click; only a rectangle's drag keeps the pointer.
      if (!fogT.down(at, e.altKey, cam.zoom)) return;
    } else if (mode === 'ruler') rulerT.down(at);
    else areaT.down(at);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const onBackgroundMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pan.current) {
      if (mode === 'area' && areaT.move(mapPoint(e))) return;
      if (mode === 'ruler' && rulerT.move(mapPoint(e))) return;
      if (mode === 'fog') {
        fogT.move(mapPoint(e), e.altKey);
        return;
      }
    }
    if (mode === 'align' && alignFirst) setAlignHover(mapPoint(e));
    if (pan.current) {
      setCam({
        ...cam,
        x: pan.current.camX + (e.clientX - pan.current.startX),
        y: pan.current.camY + (e.clientY - pan.current.startY),
      });
    }
  };

  const onBackgroundUp = () => {
    pan.current = null;
    rulerT.up();
    areaT.up();
    fogT.up();
  };

  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    const mx = e.clientX - (rect?.left ?? 0);
    const my = e.clientY - (rect?.top ?? 0);
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, cam.zoom * factor));
    const ratio = zoom / cam.zoom;
    setCam({ zoom, x: mx - (mx - cam.x) * ratio, y: my - (my - cam.y) * ratio });
  };

  const onTokenDown = (e: ReactPointerEvent<HTMLDivElement>, token: Token) => {
    // Drawing tools work over tokens: the press goes on to the map. In area mode it remembers the
    // token, so the shape comes from that creature (ADR 0050).
    if (mode === 'area' || mode === 'ruler' || mode === 'fog') {
      areaT.areaToken.current = mode === 'area' && e.button === 0 ? token : null;
      return;
    }
    e.stopPropagation();
    if (e.button === 2) return;
    setMenu(null);
    selectToken(token.id);
    if (mode !== 'select') return;
    const at = mapPoint(e);
    const cell = pixelToGrid(at.x, at.y, grid);
    // A player dragging this token on their phone lets go: the DM never waits (ADR 0043).
    if (moving[token.id]) void window.trifold.table.dmGrab(token.id);
    drag.current = {
      tokenId: token.id,
      dx: cell.x - token.x,
      dy: cell.y - token.y,
      start: { x: token.x, y: token.y },
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const onTokenMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const at = mapPoint(e);
    const cell = pixelToGrid(at.x, at.y, grid);
    const raw = { x: cell.x - d.dx, y: cell.y - d.dy };
    const next = e.altKey
      ? { x: Math.round(raw.x * 4) / 4, y: Math.round(raw.y * 4) / 4 }
      : snap(raw);
    const token = scene.tokens.find((t) => t.id === d.tokenId);
    if (token && (token.x !== next.x || token.y !== next.y)) tokens.patchToken(d.tokenId, next);
    // The distance moved so far, from where the drag started (5 ft a square, diagonals too).
    if (token) {
      rulerT.setTokenMeasure({
        from: cellCentre(d.start, grid, token.footprint),
        to: cellCentre(next, grid, token.footprint),
        squares: squaresBetween(d.start, next),
        tokenId: token.id,
      });
    }
  };

  const onTokenUp = () => {
    drag.current = null;
    rulerT.setTokenMeasure(null);
  };

  const onTokenContext = (e: React.MouseEvent<HTMLDivElement>, token: Token) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = containerRef.current?.getBoundingClientRect();
    selectToken(token.id);
    setMenu({
      tokenId: token.id,
      x: e.clientX - (rect?.left ?? 0),
      y: e.clientY - (rect?.top ?? 0),
    });
  };

  /** The GM's view as the player camera stores it, while the map has a size on screen. */
  const viewOf = useCallback(
    (camera: DmCamera) => {
      const el = containerRef.current;
      if (!el?.clientWidth || !el.clientHeight) return null;
      return viewCamera(
        camera,
        { width: el.clientWidth, height: el.clientHeight },
        { width: size.width, height: size.height },
        aspect,
      );
    },
    [size.width, size.height, aspect],
  );
  const patchRef = useRef(patch);
  patchRef.current = patch;

  // Mirror my view (ADR 0097): the TV follows the GM's pans and zooms, a write at most every
  // 120 ms while the view moves. The stored view is where the TV stays when the map is closed.
  const mirroring = scene.playerCamera.mode === 'manual';
  const lastMirror = useRef(0);
  useEffect(() => {
    if (!mirroring) return;
    const view = viewOf(cam);
    if (!view || sameView(view, sceneRef.current.playerCamera)) return;
    const wait = Math.max(0, MIRROR_MS - (Date.now() - lastMirror.current));
    const timer = setTimeout(() => {
      lastMirror.current = Date.now();
      patchRef.current((latest) => ({ playerCamera: { ...latest.playerCamera, ...view } }));
    }, wait);
    return () => clearTimeout(timer);
  }, [mirroring, cam, viewOf]);

  const mirrorMyView = () => {
    const view = viewOf(cam);
    patch((latest) => ({
      playerCamera: { ...latest.playerCamera, ...(view ?? {}), mode: 'manual' },
    }));
  };

  /** The grid cell in the middle of the DM's view, where a placed encounter goes. */
  const viewCentre = () => {
    const el = containerRef.current;
    const rect = el?.getBoundingClientRect();
    const middle = mapPoint({
      clientX: (rect?.left ?? 0) + (el?.clientWidth ?? 0) / 2,
      clientY: (rect?.top ?? 0) + (el?.clientHeight ?? 0) / 2,
    });
    return pixelToGrid(middle.x, middle.y, grid);
  };

  const cursor =
    mode === 'select'
      ? pan.current
        ? 'grabbing'
        : 'grab'
      : mode === 'align' || mode === 'fog' || mode === 'ruler' || mode === 'area'
        ? 'crosshair'
        : 'copy';

  const block = alignCells > 1 ? `a block of ${alignCells}×${alignCells} cells` : 'a cell';
  const hint =
    mode === 'align'
      ? alignFirst
        ? `Now click the opposite corner of ${alignCells > 1 ? 'that block' : 'that cell'}`
        : `Click one corner of ${block}`
      : mode === 'ruler'
        ? ruler && ruler.squares > 0
          ? `${rulerLabel(ruler.squares)}. Drag again to measure from elsewhere; ${hk('Escape')} clears.`
          : 'Drag from one square to another to measure (5 ft a square, diagonals too). Right-drag pans.'
        : mode === 'party'
          ? 'Click the map to place the party'
          : mode === 'place'
            ? pending?.kind === 'pc'
              ? `Click to place ${pending.pc.name}`
              : pending?.kind === 'npc'
                ? `Click to place ${pending.npc.name}`
                : `Click to place ${pending?.kind === 'creature' ? pending.row.displayName : 'a marker'} (${hk('Shift')} keeps placing)`
            : null;

  const cancelMode = () => {
    setMode('select');
    setPending(null);
    setAlignFirst(null);
    setAlignHover(null);
    fogT.cancel();
    rulerT.cancel();
    areaT.cancel();
  };
  /** Opens a drawing tool, or closes it when it is the one open. */
  const toggleMode = (next: ToolMode) => {
    if (mode === next) {
      cancelMode();
      return;
    }
    cancelMode();
    closePop();
    setMode(next);
    containerRef.current?.focus();
  };
  const toggleModeRef = useRef(toggleMode);
  toggleModeRef.current = toggleMode;
  useEffect(() => {
    const off = TOOL_KEYS.map(({ mode: tool, ...key }) =>
      registerHotkey({
        ...key,
        // A parked (hidden) panel stays mounted; only the map on screen answers.
        run: () => {
          if (containerRef.current?.getClientRects().length) toggleModeRef.current(tool);
        },
      }),
    );
    return () => off.forEach((unregister) => unregister());
  }, []);
  /** Starts a placing mode from a pop-up and hands the keyboard to the map. */
  const beginPlacing = (next: Mode, p: Pending | null = null) => {
    setPending(p);
    setMode(next);
    closePop();
    containerRef.current?.focus();
  };

  return (
    <div className="map-editor">
      <div className="map-toolbar" role="toolbar" aria-label="Map tools">
        <button
          type="button"
          className={`chrome-btn${mode === 'select' ? ' on' : ''}`}
          aria-pressed={mode === 'select'}
          aria-label="Move"
          title="Move: drag tokens, drag the map to pan"
          onClick={() => {
            cancelMode();
            closePop();
          }}
        >
          <Icon name="hand" />
        </button>

        <button
          type="button"
          className={`chrome-btn${mode === 'ruler' ? ' on' : ''}`}
          aria-pressed={mode === 'ruler'}
          aria-label="Ruler"
          title={`Ruler: drag to measure in squares and feet; the TV shows it too (${hk(comboOf('map.ruler'))})`}
          onClick={() => toggleMode('ruler')}
        >
          <Icon name="ruler" />
        </button>
        <button
          type="button"
          className={`chrome-btn${mode === 'area' ? ' on' : ''}`}
          aria-pressed={mode === 'area'}
          aria-label="Area shapes"
          title={`Area shapes: a cone, sphere, cube or line to see what an effect covers; the TV and phones show it too (${hk(comboOf('map.area'))})`}
          onClick={() => toggleMode('area')}
        >
          <Icon name="area" />
        </button>

        {/* Map setup: grid and backgrounds */}
        <span className="tool-sep" aria-hidden="true" />

        <GridPop
          open={pop === 'grid'}
          onToggle={() => togglePop('grid')}
          onClose={closePop}
          scene={scene}
          grid={grid}
          aligning={mode === 'align'}
          alignCells={alignCells}
          setAlignCells={setAlignCells}
          onAlign={() => {
            setAlignFirst(null);
            setAlignHover(null);
            beginPlacing('align');
          }}
          patchGrid={patchGrid}
          patch={patch}
        />

        {scene.kind === 'map' && (
          <BackgroundsPop
            open={pop === 'backgrounds'}
            onToggle={() => togglePop('backgrounds')}
            onClose={closePop}
            scene={scene}
            slug={slug}
            commit={commit}
          />
        )}

        {/* What the players see: fog and the player camera */}
        <span className="tool-sep" aria-hidden="true" />

        <button
          type="button"
          className={`chrome-btn${mode === 'fog' ? ' on' : ''}`}
          aria-pressed={mode === 'fog'}
          aria-label="Fog of war"
          title={`Fog of war: reveal and hide parts of the map (${hk(comboOf('map.fog'))})`}
          onClick={() => toggleMode('fog')}
        >
          <Icon name="fog" />
        </button>

        <CameraPop
          open={pop === 'camera'}
          onToggle={() => togglePop('camera')}
          onClose={closePop}
          scene={scene}
          patch={patch}
          onMirror={mirrorMyView}
        />

        {/* Tokens: the party, NPCs, creatures and markers */}
        <span className="tool-sep" aria-hidden="true" />

        <PartyPop
          open={pop === 'party'}
          onToggle={() => togglePop('party')}
          onClose={closePop}
          on={pop === 'party' || mode === 'party' || pending?.kind === 'pc'}
          pcs={pcs}
          tokens={scene.tokens}
          onPlaceParty={() => beginPlacing('party')}
          onPlacePc={(pc) => beginPlacing('place', { kind: 'pc', pc })}
        />

        <CreaturePop
          open={pop === 'creature'}
          onToggle={() => togglePop('creature')}
          onClose={closePop}
          on={
            pop === 'creature' ||
            pending?.kind === 'creature' ||
            pending?.kind === 'npc' ||
            pending?.kind === 'marker'
          }
          npcs={npcs}
          tokens={scene.tokens}
          onPlaceNpc={(npc) => void beginNpc(npc)}
          onPlaceCreature={(row) => beginPlacing('place', { kind: 'creature', row })}
          onPlaceMarker={() => beginPlacing('place', { kind: 'marker' })}
          onError={tokens.setArtError}
        />
      </div>

      <div
        ref={containerRef}
        className={`map-canvas${mode === 'fog' || mode === 'ruler' ? ' draw-mode' : ''}`}
        data-testid="map-canvas"
        style={{ cursor }}
        tabIndex={0}
        onPointerDown={onBackgroundDown}
        onPointerMove={onBackgroundMove}
        onPointerUp={onBackgroundUp}
        onPointerCancel={onBackgroundUp}
        onWheel={onWheel}
        onContextMenu={(e) => e.preventDefault()}
        onDoubleClick={() => {
          if (mode === 'fog' && fogT.fogPoints.length >= 3) fogT.closeFogPolygon();
        }}
        onKeyDown={(e) => {
          if (mode === 'fog' && fogT.keyDown(e)) return;
          // A measurement clears first; a second Escape leaves the ruler.
          if (e.key === 'Escape' && mode === 'ruler' && ruler) {
            e.stopPropagation();
            rulerT.setRuler(null);
            return;
          }
          // The same for a shape: the first Escape clears it, the next leaves the tool.
          if (e.key === 'Escape' && mode === 'area' && area) {
            e.stopPropagation();
            areaT.setArea(null);
            return;
          }
          if (e.key === 'Escape') {
            cancelMode();
            setMenu(null);
          }
          // Delete, or Backspace (the Mac's delete key), removes the selected token; never while
          // typing, and Backspace not in fog mode, where it undoes a polygon's corner.
          const removes = e.key === 'Delete' || (e.key === 'Backspace' && mode !== 'fog');
          if (removes && selectedTokenId && !isTyping(e.target)) {
            tokens.removeToken(selectedTokenId);
          }
        }}
      >
        <div
          className="map-surface"
          style={{
            width: size.width,
            height: size.height,
            transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.zoom})`,
          }}
        >
          {scene.image ? (
            <img
              className="map-image"
              src={mediaUrl(slug, scene.image.displayPath)}
              alt=""
              width={size.width}
              height={size.height}
              draggable={false}
            />
          ) : (
            <div
              className={`map-blank backdrop-${scene.backdrop ?? 'parchment'}`}
              style={{ width: size.width, height: size.height }}
            />
          )}
          <GridLines width={size.width} height={size.height} grid={grid} />
          {areaDrawn && (
            <AreaLayer
              width={size.width}
              height={size.height}
              grid={grid}
              area={areaDrawn}
              zoom={cam.zoom}
            />
          )}
          {fog.enabled && (
            <FogLayer
              dm
              zoom={cam.zoom}
              width={size.width}
              height={size.height}
              shapes={fog.shapes}
            />
          )}
          <FogDraft fog={fogT} width={size.width} height={size.height} zoom={cam.zoom} />
          {alignFirst && (
            <div className="align-dot" style={{ left: alignFirst.x, top: alignFirst.y }} />
          )}
          {alignFirst && alignHover && (
            <AlignPreview a={alignFirst} b={alignHover} cells={alignCells} />
          )}
          <div
            className="player-viewport"
            data-testid="player-viewport"
            style={{
              left: viewportRect.x,
              top: viewportRect.y,
              width: viewportRect.width,
              height: viewportRect.height,
              borderWidth: Math.max(2, 3 / cam.zoom),
            }}
          />
          <MapTokenLayer
            tokens={scene.tokens}
            grid={grid}
            size={size}
            zoom={cam.zoom}
            slug={slug}
            activeTokenId={activeTokenId}
            selectedTokenId={selectedTokenId}
            deadTokens={deadTokens}
            turnOrder={turnOrder}
            inPlay={inPlay}
            onTokenDown={onTokenDown}
            onTokenMove={onTokenMove}
            onTokenUp={onTokenUp}
            onTokenContext={onTokenContext}
          />
          {measure && (
            <RulerLayer
              width={size.width}
              height={size.height}
              from={measure.from}
              to={measure.to}
              squares={measure.squares}
              zoom={cam.zoom}
            />
          )}
        </div>

        <TokenMenu
          actions={tokens}
          tokens={scene.tokens}
          slug={slug}
          inPlay={inPlay}
          fighters={fighters}
          fighterByToken={fighterByToken}
        />
      </div>

      <MapActions
        scene={scene}
        patch={patch}
        fighterByToken={fighterByToken}
        selectedToken={selectedToken}
        onDeselect={() => setSelection(null)}
        encounterPopOpen={pop === 'encounter'}
        onToggleEncounterPop={() => togglePop('encounter')}
        onCloseEncounterPop={closePop}
        viewCentre={viewCentre}
        error={tokens.artError ?? artStoreError}
        onDismissError={() => {
          tokens.setArtError(null);
          clearArtStoreError();
        }}
        onFailed={tokens.failed}
      />

      <div className={`map-context${mode === 'fog' || mode === 'area' ? ' fog-context' : ''}`}>
        {mode === 'area' ? (
          <AreaTools area={areaT} onDone={cancelMode} />
        ) : mode === 'fog' ? (
          <FogTools fog={fogT} onDone={cancelMode} />
        ) : hint ? (
          <>
            <p className="muted small" role="status">
              {hint}
            </p>
            <button type="button" className="btn small" onClick={cancelMode}>
              Cancel
            </button>
          </>
        ) : selectedToken ? (
          <TokenInspector
            token={selectedToken}
            actions={tokens}
            slug={slug}
            pcs={pcs}
            npcs={npcs}
            inPlay={inPlay}
            fighterByToken={fighterByToken}
          />
        ) : (
          <p className="muted small">
            Select a token to edit it. Drag tokens ({hk('Alt')} for free placement), drag the map to
            pan, wheel to zoom.
          </p>
        )}
      </div>
    </div>
  );
}
