import { useMemo } from 'react';
import { create } from 'zustand';
import { ulid } from 'ulid';
import {
  webTabKey,
  type DockMode,
  type PlayerShellLayout,
  type PlayerWorkspacePreset,
  type ShellLayout,
  type TrayItem,
  type WebTab,
  type WebTabIcon,
  type WorkspacePreset,
  type WorkspaceSettings,
} from '@trifold/schema';
import { cancelSave, scheduleSave } from './pendingSaves';
import { useAppStore } from './appStore';
import {
  applyPreset,
  closeTab,
  cloneLayout,
  defaultLayout,
  defaultPlayerLayout,
  fitLayout,
  fromPlayerLayout,
  groupOf,
  matchesPreset,
  moveTab,
  normalize,
  openMajor,
  pruneTabs,
  pruneTray,
  reorderTab,
  expandDockFromIcons,
  setDockMode,
  setDockWidth,
  setSection,
  setSplit,
  setTrayItem,
  splitRight,
  STARTER_PRESETS,
  toggleMaximize,
  toggleSection,
  toPlayerLayout,
  ROLE_TOOLS,
  type Fit,
  type Layout,
  type ShellRole,
  type StageKey,
  type ToolKind,
} from './shellLayout';

/**
 * The console shell (ADR 0004): which space is showing, the campaign whose console is loaded,
 * its stage and dock layout, the DM's saved layouts, the Library's web tabs (ADR 0011), and the
 * transient chrome (flyout, pop-up, tab drag, close prompt, window fit). Layouts, each
 * campaign's console and the web tabs persist as `settings.workspace` in the Library's
 * `library.json` through `persist`, one write per settle; the store is hydrated once per
 * Library path. The layout math itself lives in shellLayout.ts; this store only applies it,
 * keeps the result and saves it. Features change the shell through these actions only.
 *
 * One console is loaded at a time, in one of two roles (docs/PLAYER-MODE.md): the GM's, for a
 * campaign this Library runs, or the player's, for one it joined. The role decides which tabs and
 * tools the layout may hold and where it is saved (`consoles` by slug, `playerConsoles` by the
 * joined campaign's id). Named layouts are kept per role too: the GM's `presets` and the
 * player's `playerPresets`, one list each for every campaign of that role.
 */
export type Space = 'library' | 'console';
/** Tools that pop up from their own button rather than living in the dock (ADR 0009), plus the
 *  global search's results under its field in the top bar (ADR 0017). */
export type PopKind = 'dice' | 'hotkeys' | 'layouts' | 'search' | 'tray';
export type LibraryPage =
  'campaigns' | 'characters' | 'compendium' | 'images' | 'music' | 'settings';

/** A way into Create campaign that the campaign menu can ask for: blank, or a Game Master file. */
export type CreateWay = 'blank' | 'gm';

interface ShellState {
  space: Space;
  libraryPage: LibraryPage;
  /** Set by the campaign menu: Campaigns opens Create campaign on this way, then clears it. */
  wantsCreate: CreateWay | null;
  /** Slug of the campaign whose console is loaded; null in the Library with nothing open. */
  campaignSlug: string | null;
  /** Whose console is loaded. `gm` in the Library too, where no console is. */
  role: ShellRole;
  /** The joined campaign whose player console is loaded, by the GM's campaign id; else null. */
  joinedId: string | null;
  layout: Layout;
  /** Which stage group has keyboard focus (N/P, Ctrl+K act on it where it matters). */
  focusedGroup: 0 | 1;
  presets: WorkspacePreset[];
  /** The player's named layouts, shared by every joined campaign; never the GM's. */
  playerPresets: PlayerWorkspacePreset[];
  consoles: Record<string, ShellLayout>;
  /** Each joined campaign's player console as it was left, by the GM's campaign id. */
  playerConsoles: Record<string, PlayerShellLayout>;
  /** The Library's saved web tabs (ADR 0011); a layout names them by `web:<id>`. */
  webTabs: WebTab[];
  /** A minor shown as a flyout while the dock shows icons only (ADR 0009). One at a time. */
  flyout: ToolKind | null;
  /** A tool popped up from its own button (ADR 0009): Dice from the strip, Hotkeys and Layouts
   *  from the top bar. One at a time; not part of a layout. */
  pop: PopKind | null;
  /** A tab being dragged across the stage. */
  draggingTab: StageKey | null;
  /** Set when closing a campaign needs the stop-sharing warning. */
  closePrompt: boolean;
  /** Window width: what fits side by side is worked out from it (fitLayout, ADR 0014). */
  viewportWidth: number;
  /** The DM expanded a trimmed dock, folding the groups instead; cleared on the next resize. */
  dockExpanded: boolean;
  hydratedFor: string | null;

  setViewportWidth(width: number): void;
  expandDock(): void;
  /** The dock as drawn: the layout's mode, or icons when trimmed for a narrow window. */
  effectiveDock(): DockMode;
  /** What the window can show of the layout right now. */
  fit(): Fit;

  hydrate(libraryPath: string, settings: WorkspaceSettings | undefined): void;
  /**
   * Starts over for a Library that was switched to or restored from a backup: no console
   * loaded, nothing waiting to save, and the layouts read again. Null when none could be opened.
   */
  rehydrate(libraryPath: string | null, settings: WorkspaceSettings | undefined): void;
  enterConsole(slug: string): void;
  /** Loads the player console of a joined campaign. No GM campaign is open beside it. */
  enterPlayerConsole(joinedId: string): void;
  enterLibrary(page?: LibraryPage): void;
  /** Goes to Library › Campaigns with Create campaign open on `way`. */
  createCampaign(way: CreateWay): void;
  setLibraryPage(page: LibraryPage): void;
  leaveCampaign(): void;
  /** Drops the saved console layout of a deleted campaign. */
  forgetConsole(slug: string): void;
  /** Drops the saved player console of a campaign the player left. */
  forgetPlayerConsole(joinedId: string): void;
  setClosePrompt(open: boolean): void;

  openMajor(kind: StageKey, opts?: { group?: 0 | 1; avoid?: StageKey }): void;
  closeTab(kind: StageKey): void;
  moveTab(kind: StageKey, group: 0 | 1, index?: number): void;
  reorderTab(kind: StageKey, index: number): void;
  splitRight(kind: StageKey): void;
  setSplit(split: number): void;
  toggleMaximize(group?: number): void;
  focusGroup(group: 0 | 1): void;
  setDraggingTab(kind: StageKey | null): void;

  /** Saves a web tab and opens it in `group` (default the focused one). Returns its key.
   *  A blank title means "follow the page title". */
  addWebTab(tab: { url: string; title?: string; icon?: WebTabIcon }, group?: 0 | 1): StageKey;
  updateWebTab(id: string, patch: Partial<Omit<WebTab, 'id'>>): void;
  /** Forgets a web tab: closes it here and drops it from every saved layout. */
  removeWebTab(id: string): void;

  setDockMode(mode: DockMode): void;
  /** Opens a dock the DM collapsed to icons, at the width it had before. */
  openDock(): void;
  setDockWidth(px: number): void;
  toggleSection(tool: ToolKind): void;
  /** Brings a tool forward: a section when the dock shows them, otherwise a flyout. */
  openTool(tool: ToolKind): void;
  /** Like openTool, but never closes a flyout that is already showing the tool. */
  showTool(tool: ToolKind): void;
  closeFlyout(): void;
  /** Opens a pop-up from its button, or closes it when it is the one showing. */
  togglePop(kind: PopKind): void;
  openPop(kind: PopKind): void;
  closePop(): void;

  /** Puts a section on the tray or takes it off (ADR 0023); a full tray takes nothing more. */
  setTrayItem(item: TrayItem, on: boolean): void;
  /** Drops the open campaign's missing timers and counters from the tray as it is now. */
  pruneTray(keep: (item: TrayItem) => boolean): void;
  /** A timer or counter was deleted: off the tray here, in every campaign's console and layout. */
  forgetTrayItem(item: TrayItem): void;

  applyLayout(index: number): void;
  savePreset(name: string): void;
  updatePreset(index: number): void;
  renamePreset(index: number, name: string): void;
  movePreset(index: number, direction: -1 | 1): void;
  deletePreset(index: number): void;
  restoreStarterLayouts(): void;
  currentPresetIndex(): number;
}

/** The slot the workspace's save waits in. */
export const SHELL_SLOT = 'shell';

/** Chrome edits are frequent while dragging; the Library sees one write per settle. */
function persist(get: () => ShellState): void {
  scheduleSave(
    SHELL_SLOT,
    () => {
      const { presets, playerPresets, webTabs } = get();
      const { consoles, playerConsoles } = withLoaded(get());
      return useAppStore.getState().updateSettings({
        workspace: { presets, seeded: true, consoles, webTabs, playerConsoles, playerPresets },
      });
    },
    500,
  );
}

/**
 * The saved consoles with the loaded one's layout written into its own map: the GM's by campaign
 * slug, the player's by joined campaign id (without a tray, which a player console has none of).
 */
function withLoaded(
  state: Pick<
    ShellState,
    'role' | 'campaignSlug' | 'joinedId' | 'layout' | 'consoles' | 'playerConsoles'
  >,
): Pick<ShellState, 'consoles' | 'playerConsoles'> {
  const { role, campaignSlug, joinedId, layout, consoles, playerConsoles } = state;
  if (role === 'player') {
    return {
      consoles,
      playerConsoles: joinedId
        ? { ...playerConsoles, [joinedId]: toPlayerLayout(layout) }
        : playerConsoles,
    };
  }
  return {
    // A GM console's layout holds GM kinds only: it came from `consoles`, a preset or the default.
    consoles: campaignSlug ? { ...consoles, [campaignSlug]: layout as ShellLayout } : consoles,
    playerConsoles,
  };
}

/** A named layout as the shell works on it, whichever role's list it came from. */
export interface RolePreset {
  name: string;
  layout: Layout;
}

/** The named layouts a console of `role` offers: the GM's, or the player's without a tray. */
export function presetsFor(
  role: ShellRole,
  presets: readonly WorkspacePreset[],
  playerPresets: readonly PlayerWorkspacePreset[],
): RolePreset[] {
  return role === 'player'
    ? playerPresets.map((p) => ({ name: p.name, layout: fromPlayerLayout(p.layout) }))
    : [...presets];
}

/**
 * The index of the loaded console's named layout the screen matches, or -1. A selector, so a
 * component that shows it re-renders when it changes.
 */
export function selectPresetIndex(
  s: Pick<ShellState, 'role' | 'layout' | 'presets' | 'playerPresets'>,
): number {
  return presetsFor(s.role, s.presets, s.playerPresets).findIndex((p) =>
    matchesPreset(s.layout, p.layout, ROLE_TOOLS[s.role]),
  );
}

/**
 * A new web tab's first title: the site's host without a leading `www.`, until the page reports
 * its own. An address that does not parse gets the generic label rather than an error.
 */
function hostOf(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    return host || 'Web tab';
  } catch {
    return 'Web tab';
  }
}

/**
 * A layout name no other preset uses: the trimmed name (or "Layout"), with " 2", " 3" and so on
 * appended while it clashes. `skip` is the preset being renamed, so keeping its own name is
 * never a clash.
 */
function uniqueName(name: string, presets: readonly { name: string }[], skip = -1): string {
  const base = name.trim() || 'Layout';
  let candidate = base;
  for (let n = 2; presets.some((p, i) => i !== skip && p.name === candidate); n++) {
    candidate = `${base} ${n}`;
  }
  return candidate;
}

export const useShellStore = create<ShellState>((set, get) => {
  const change = (layout: Layout) => {
    if (layout === get().layout) return;
    set({ layout });
    persist(get);
  };
  /** The loaded console's dock tools, in the dock's order. */
  const tools = () => ROLE_TOOLS[get().role];
  /** The loaded console's named layouts. */
  const rolePresets = () => presetsFor(get().role, get().presets, get().playerPresets);
  /** The screen as a named layout of the loaded role saves it. */
  const snapshot = () => cloneLayout(get().layout);
  /** Edits the loaded role's list of named layouts (names and order only), then saves. */
  const editPresets = (edit: <P extends { name: string }>(list: P[]) => P[]) => {
    if (get().role === 'player') set({ playerPresets: edit(get().playerPresets) });
    else set({ presets: edit(get().presets) });
    persist(get);
  };
  /**
   * Edits the loaded role's list of named layouts with the screen as that role saves it (a
   * player's without a tray), then saves.
   */
  const editWithScreen = (
    edit: <L>(list: { name: string; layout: L }[], layout: L) => { name: string; layout: L }[],
  ) => {
    const layout = snapshot();
    if (get().role === 'player') {
      set({ playerPresets: edit(get().playerPresets, toPlayerLayout(layout)) });
    } else set({ presets: edit(get().presets, layout as ShellLayout) });
    persist(get);
  };
  const dockShowsSections = () => {
    const s = get().effectiveDock();
    return s === 'wide' || s === 'narrow';
  };

  return {
    space: 'library',
    libraryPage: 'campaigns',
    wantsCreate: null,
    campaignSlug: null,
    role: 'gm',
    joinedId: null,
    layout: defaultLayout(),
    focusedGroup: 0,
    presets: [],
    playerPresets: [],
    consoles: {},
    playerConsoles: {},
    webTabs: [],
    flyout: null,
    pop: null,
    draggingTab: null,
    closePrompt: false,
    viewportWidth: typeof window === 'undefined' ? 1600 : window.innerWidth,
    dockExpanded: false,
    hydratedFor: null,

    setViewportWidth(width) {
      if (get().viewportWidth === width) return;
      set({ viewportWidth: width, dockExpanded: false });
    },

    expandDock() {
      set({ dockExpanded: true });
    },

    effectiveDock() {
      return get().fit().dock;
    },

    fit() {
      const { layout, viewportWidth, dockExpanded } = get();
      return fitLayout(layout, viewportWidth, dockExpanded);
    },

    hydrate(libraryPath, settings) {
      if (get().hydratedFor === libraryPath) return;
      const seeded = settings?.seeded ?? false;
      const webTabs = settings?.webTabs ?? [];
      // A console entered before the layouts were read (the window reloaded with a campaign
      // open, and main's answer came first) has the default layout: load its saved one now, or
      // the next change would write the default over it.
      const { space, role, campaignSlug, joinedId } = get();
      const firstRead = get().hydratedFor === null && space === 'console';
      const savedGm =
        role === 'gm' && campaignSlug ? settings?.consoles?.[campaignSlug] : undefined;
      const savedPlayer =
        role === 'player' && joinedId ? settings?.playerConsoles?.[joinedId] : undefined;
      const playerTools = ROLE_TOOLS.player;
      const entered =
        firstRead && savedGm
          ? { layout: pruneTabs(normalize(cloneLayout(savedGm)), webTabs) }
          : firstRead && savedPlayer
            ? {
                layout: pruneTabs(
                  normalize(fromPlayerLayout(savedPlayer), playerTools),
                  webTabs,
                  playerTools,
                ),
              }
            : {};
      set({
        ...entered,
        hydratedFor: libraryPath,
        presets: seeded
          ? (settings?.presets ?? [])
          : STARTER_PRESETS.map((p) => ({ name: p.name, layout: cloneLayout(p.layout) })),
        consoles: settings?.consoles ?? {},
        playerConsoles: settings?.playerConsoles ?? {},
        playerPresets: settings?.playerPresets ?? [],
        webTabs,
      });
      if (!seeded) persist(get);
    },

    rehydrate(libraryPath, settings) {
      // What was waiting to save was the last Library's workspace.
      cancelSave(SHELL_SLOT);
      set({
        hydratedFor: null,
        space: 'library',
        campaignSlug: null,
        role: 'gm',
        joinedId: null,
        layout: defaultLayout(),
        focusedGroup: 0,
        presets: [],
        playerPresets: [],
        consoles: {},
        playerConsoles: {},
        webTabs: [],
        flyout: null,
        pop: null,
        closePrompt: false,
      });
      if (libraryPath) get().hydrate(libraryPath, settings);
    },

    enterConsole(slug) {
      const { role, campaignSlug, layout, consoles, webTabs } = get();
      // Coming back from the Library to the same campaign keeps the console exactly as it was.
      const saved = role === 'gm' && campaignSlug === slug ? layout : consoles[slug];
      set({
        // A player console that was loaded keeps its layout before this one takes its place.
        ...withLoaded(get()),
        space: 'console',
        role: 'gm',
        joinedId: null,
        campaignSlug: slug,
        layout: saved ? pruneTabs(normalize(cloneLayout(saved)), webTabs) : defaultLayout(),
        focusedGroup: 0,
        flyout: null,
        pop: null,
        closePrompt: false,
      });
    },

    enterPlayerConsole(joinedId) {
      const state = get();
      const playerTools = ROLE_TOOLS.player;
      // Coming back from the Library to the same joined campaign keeps the console as it was.
      const same = state.role === 'player' && state.joinedId === joinedId;
      const saved = state.playerConsoles[joinedId];
      const layout = same
        ? state.layout
        : saved
          ? pruneTabs(normalize(fromPlayerLayout(saved), playerTools), state.webTabs, playerTools)
          : defaultPlayerLayout();
      set({
        ...withLoaded(state),
        space: 'console',
        role: 'player',
        joinedId,
        campaignSlug: null,
        layout,
        focusedGroup: 0,
        flyout: null,
        pop: null,
        closePrompt: false,
      });
    },

    enterLibrary(page) {
      set({
        space: 'library',
        flyout: null,
        pop: null,
        ...withLoaded(get()),
        ...(page ? { libraryPage: page } : {}),
      });
    },

    createCampaign(way) {
      get().enterLibrary('campaigns');
      set({ wantsCreate: way });
    },

    setLibraryPage(page) {
      set({ libraryPage: page });
    },

    leaveCampaign() {
      set({
        ...withLoaded(get()),
        space: 'library',
        campaignSlug: null,
        role: 'gm',
        joinedId: null,
        // A player console's layout never stays loaded as the GM's.
        ...(get().role === 'player' ? { layout: defaultLayout() } : {}),
        flyout: null,
        pop: null,
        closePrompt: false,
      });
      persist(get);
    },

    forgetConsole(slug) {
      const { consoles, campaignSlug } = get();
      if (!(slug in consoles) && campaignSlug !== slug) return;
      const next = { ...consoles };
      delete next[slug];
      set({ consoles: next, ...(campaignSlug === slug ? { campaignSlug: null } : {}) });
      persist(get);
    },

    forgetPlayerConsole(joinedId) {
      const { playerConsoles, joinedId: loaded, role } = get();
      const isLoaded = role === 'player' && loaded === joinedId;
      if (!(joinedId in playerConsoles) && !isLoaded) return;
      const next = { ...playerConsoles };
      delete next[joinedId];
      set({
        playerConsoles: next,
        ...(isLoaded
          ? {
              joinedId: null,
              role: 'gm' as const,
              layout: defaultLayout(),
              space: 'library' as const,
            }
          : {}),
      });
      persist(get);
    },

    setClosePrompt(open) {
      set({ closePrompt: open });
    },

    openMajor(kind, opts) {
      const { layout } = get();
      let group = opts?.group;
      if (group === undefined && opts?.avoid && layout.stage.groups.length === 2) {
        const avoidAt = groupOf(layout, opts.avoid);
        if (avoidAt !== null) group = avoidAt === 0 ? 1 : 0;
      }
      const next = openMajor(layout, kind, group);
      const at = groupOf(next, kind) ?? 0;
      set({ focusedGroup: at as 0 | 1 });
      // Asking for a tab while another group is maximized means "show me that one instead".
      if (next.stage.maximized !== null && next.stage.maximized !== at) {
        next.stage.maximized = at;
      }
      change(next);
    },

    closeTab(kind) {
      change(closeTab(get().layout, kind, tools()));
      if (get().focusedGroup >= get().layout.stage.groups.length) set({ focusedGroup: 0 });
    },

    moveTab(kind, group, index) {
      change(moveTab(get().layout, kind, group, index, tools()));
      set({ focusedGroup: group });
    },

    reorderTab(kind, index) {
      change(reorderTab(get().layout, kind, index, tools()));
    },

    splitRight(kind) {
      if (!get().fit().canSplit) return;
      change(splitRight(get().layout, kind, tools()));
      set({ focusedGroup: 1 });
    },

    setSplit(split) {
      const { splitMin, splitMax } = get().fit();
      change(setSplit(get().layout, split, splitMin, splitMax));
    },

    toggleMaximize(group) {
      const g = group ?? get().focusedGroup;
      change(toggleMaximize(get().layout, g));
    },

    focusGroup(group) {
      if (get().focusedGroup !== group) set({ focusedGroup: group });
    },

    setDraggingTab(kind) {
      set({ draggingTab: kind });
    },

    addWebTab({ url, title, icon }, group) {
      const named = (title ?? '').trim();
      const tab: WebTab = {
        id: ulid(),
        title: named || hostOf(url),
        url,
        autoTitle: !named,
        icon: icon ?? 'globe',
        zoom: 1,
      };
      set({ webTabs: get().webTabs.concat(tab) });
      const key = webTabKey(tab.id);
      get().openMajor(key, { group: group ?? get().focusedGroup });
      persist(get);
      return key;
    },

    updateWebTab(id, patch) {
      const webTabs = get().webTabs;
      if (!webTabs.some((t) => t.id === id)) return;
      set({ webTabs: webTabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
      persist(get);
    },

    removeWebTab(id) {
      const { webTabs, presets, playerPresets, consoles, playerConsoles, layout } = get();
      const remaining = webTabs.filter((t) => t.id !== id);
      if (remaining.length === webTabs.length) return;
      const playerTools = ROLE_TOOLS.player;
      set({
        webTabs: remaining,
        layout: pruneTabs(layout, remaining, tools()),
        playerConsoles: Object.fromEntries(
          Object.entries(playerConsoles).map(([joined, l]) => [
            joined,
            toPlayerLayout(pruneTabs(fromPlayerLayout(l), remaining, playerTools)),
          ]),
        ),
        presets: presets.map((p) => ({ ...p, layout: pruneTabs(p.layout, remaining) })),
        playerPresets: playerPresets.map((p) => ({
          ...p,
          layout: toPlayerLayout(pruneTabs(fromPlayerLayout(p.layout), remaining, playerTools)),
        })),
        consoles: Object.fromEntries(
          Object.entries(consoles).map(([slug, l]) => [slug, pruneTabs(l, remaining)]),
        ),
      });
      if (get().focusedGroup >= get().layout.stage.groups.length) set({ focusedGroup: 0 });
      persist(get);
    },

    setDockMode(mode) {
      change(setDockMode(get().layout, mode));
      if (mode === 'wide' || mode === 'narrow') set({ flyout: null });
    },

    openDock() {
      change(expandDockFromIcons(get().layout));
      set({ flyout: null });
    },

    setDockWidth(px) {
      change(setDockWidth(get().layout, px, get().fit().dockMax));
    },

    toggleSection(tool) {
      change(toggleSection(get().layout, tool, tools()));
    },

    openTool(tool) {
      if (dockShowsSections()) {
        change(setSection(get().layout, tool, true, tools()));
        set({ flyout: null });
      } else {
        set({ flyout: get().flyout === tool ? null : tool });
      }
    },

    showTool(tool) {
      if (dockShowsSections()) {
        change(setSection(get().layout, tool, true, tools()));
        set({ flyout: null });
      } else if (get().flyout !== tool) {
        set({ flyout: tool });
      }
    },

    closeFlyout() {
      if (get().flyout) set({ flyout: null });
    },

    togglePop(kind) {
      set({ pop: get().pop === kind ? null : kind });
    },

    openPop(kind) {
      if (get().pop !== kind) set({ pop: kind });
    },

    closePop() {
      if (get().pop) set({ pop: null });
    },

    setTrayItem(item, on) {
      change(setTrayItem(get().layout, item, on));
    },

    pruneTray(keep) {
      change(pruneTray(get().layout, keep));
    },

    forgetTrayItem(item) {
      const { layout, presets, consoles } = get();
      const keep = (t: TrayItem) => t !== item;
      set({
        layout: pruneTray(layout, keep),
        presets: presets.map((p) => ({ ...p, layout: pruneTray(p.layout, keep) })),
        consoles: Object.fromEntries(
          Object.entries(consoles).map(([slug, l]) => [slug, pruneTray(l, keep)]),
        ),
      });
      persist(get);
    },

    applyLayout(index) {
      const preset = rolePresets()[index];
      // Each role applies its own list: a GM layout never lands in a player console.
      if (!preset || get().space !== 'console') return;
      change(applyPreset(preset.layout, get().webTabs, tools()));
      set({ focusedGroup: 0, flyout: null });
    },

    savePreset(name) {
      if (get().space !== 'console') return;
      editWithScreen((list, layout) => list.concat({ name: uniqueName(name, list), layout }));
    },

    updatePreset(index) {
      if (get().space !== 'console') return;
      editWithScreen((list, layout) => list.map((p, i) => (i === index ? { ...p, layout } : p)));
    },

    renamePreset(index, name) {
      if (!rolePresets()[index] || !name.trim()) return;
      editPresets((list) => {
        const fresh = uniqueName(name, list, index);
        return list.map((p, i) => (i === index ? { ...p, name: fresh } : p));
      });
    },

    movePreset(index, direction) {
      const to = index + direction;
      const count = rolePresets().length;
      if (index < 0 || index >= count || to < 0 || to >= count) return;
      editPresets((list) => {
        const next = [...list];
        [next[index], next[to]] = [next[to]!, next[index]!];
        return next;
      });
    },

    deletePreset(index) {
      editPresets((list) => list.filter((_, i) => i !== index));
    },

    restoreStarterLayouts() {
      // The starter set names GM tabs and tools.
      if (get().role !== 'gm') return;
      const presets = get().presets;
      const missing = STARTER_PRESETS.filter((b) => !presets.some((p) => p.name === b.name)).map(
        (b) => ({ name: b.name, layout: cloneLayout(b.layout) }),
      );
      if (missing.length === 0) return;
      set({ presets: presets.concat(missing) });
      persist(get);
    },

    currentPresetIndex() {
      return selectPresetIndex(get());
    },
  };
});

/** The current fit, re-computed when the layout, the window width or the dock choice changes. */
export function useFit(): Fit {
  const layout = useShellStore((s) => s.layout);
  const width = useShellStore((s) => s.viewportWidth);
  const expanded = useShellStore((s) => s.dockExpanded);
  return useMemo(() => fitLayout(layout, width, expanded), [layout, width, expanded]);
}
