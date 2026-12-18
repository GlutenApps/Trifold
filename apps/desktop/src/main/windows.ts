import { app, BrowserWindow, screen, session, shell, type Display } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { EVENT_CHANNELS, type DisplayInfo } from '@trifold/api';
import type { WindowBounds } from '@trifold/schema';
import { CONSOLE_READY_LIMIT_MS, STARTUP_ERROR_LINES, type ConsoleTrouble } from './consoleHealth';
import { describeDisplays, IDENTIFY_MS, identifyPage } from './displays';
import { isAppFile, isAppPage } from './navigation';
import { TITLE_BAR_OVERLAY, TV_BG, WINDOW_BG, type Theme } from './palette';
import {
  forwardableInput,
  isWebUrl,
  planWindowOpen,
  WEB_TAB_PARTITION,
  webTabMayUse,
  webTabUserAgent,
} from './webTabs';

/**
 * Creates and routes the console and player (TV) windows. Both load the same renderer bundle
 * under different hash routes (ADR 0002); only the console hosts web tabs (ADR 0011). The class
 * is `WindowManager` below.
 */
export type Route = 'console' | 'player';

export interface WindowHooks {
  /** Called on every close attempt; `preventDefault()` on the event keeps the window open. */
  onConsoleClosing(bounds: WindowBounds, event: { preventDefault(): void }): void;
  onPlayerChanged(open: boolean): void;
  onPlayerReady(): void;
  /**
   * The console's page failed or is slow (ADR 0079). `shown` says whether the window has been
   * on screen yet: before that, the DM is still looking at the splash.
   */
  onConsoleTrouble(trouble: ConsoleTrouble, shown: boolean): void;
  /** A `file:` request outside the app's own files was refused (`refuseOutsideFiles`). */
  onRefusedFile(url: string): void;
}

function boundsOf(win: BrowserWindow): WindowBounds {
  return { ...win.getNormalBounds(), maximized: win.isMaximized() };
}

function isOnScreen(b: WindowBounds): boolean {
  const area = screen.getDisplayMatching(b).workArea;
  return (
    b.x < area.x + area.width &&
    b.x + b.width > area.x &&
    b.y < area.y + area.height &&
    b.y + b.height > area.y
  );
}

/**
 * Console (DM) and player (TV) windows (DESIGN.md §4.1). Both load the same bundle with a
 * different hash route (ADR 0002). The player window never takes focus from the console.
 */
export class WindowManager {
  private consoleWin: BrowserWindow | null = null;
  /** The console has been on screen (its first paint, or shown early after trouble). */
  private consoleShown = false;
  /** The console shows the problem page; its own page's further reports are ignored. */
  private consoleExplained = false;
  private playerWin: BrowserWindow | null = null;
  private theme: Theme = 'dark';
  private consoleZoom = 1;

  constructor(private readonly hooks: WindowHooks) {
    WindowManager.refuseOutsideFiles(hooks);
  }

  /**
   * The app's windows load files only from the built renderer they came from. The console's
   * notes already refuse a picture address that is not the campaign's own, so this is the
   * second guard: any `file:` request elsewhere, a network share included, is cancelled before
   * it leaves, whatever asked for it. Web tabs have their own session and their own rules.
   * Main's own reads pass: `trifold-media://` serves a Library file by fetching it here once
   * `media.ts` has checked its path, and such a request comes from no window.
   */
  private static refuseOutsideFiles(hooks: WindowHooks): void {
    const folder = join(__dirname, '../renderer');
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      const fromWindow = details.webContentsId !== undefined;
      if (!fromWindow || !details.url.startsWith('file:') || isAppFile(details.url, folder)) {
        callback({});
        return;
      }
      hooks.onRefusedFile(details.url);
      callback({ cancel: true });
    });
  }

  /** Repaints the Windows window controls for the Library's theme (no-op on macOS). */
  setTheme(theme: Theme): void {
    this.theme = theme;
    const win = this.consoleWin;
    if (process.platform === 'darwin' || !win || win.isDestroyed()) return;
    win.setTitleBarOverlay({ ...TITLE_BAR_OVERLAY[theme], height: 44 });
  }

  /** The console's text size (ADR 0054) as a zoom factor; the TV window is never zoomed. */
  setConsoleZoom(factor: number): void {
    this.consoleZoom = factor;
    const win = this.consoleWin;
    if (win && !win.isDestroyed()) win.webContents.setZoomFactor(factor);
  }

  private static webPreferences(route: Route): Electron.WebPreferences {
    return {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // Only the console hosts web tabs (ADR 0011); the player stays a pure view.
      webviewTag: route === 'console',
    };
  }

  /**
   * Web tabs (ADR 0011). Every guest page is an ordinary sandboxed web page in one persistent
   * session: no preload, no node, http(s) only, links that want a new window go to the system
   * browser, and modifier combos pressed inside a page are echoed to the console so hotkeys
   * keep working while a document has focus.
   */
  private static hostWebTabs(win: BrowserWindow): void {
    const web = session.fromPartition(WEB_TAB_PARTITION);
    web.setUserAgent(webTabUserAgent(process.platform));
    // Pop-ups a web tab opens share the session, so these cover them too.
    web.setPermissionRequestHandler((_contents, permission, callback) =>
      callback(webTabMayUse(permission)),
    );
    web.setPermissionCheckHandler((_contents, permission) => webTabMayUse(permission));
    win.webContents.on('will-attach-webview', (event, webPreferences, params) => {
      delete webPreferences.preload;
      webPreferences.nodeIntegration = false;
      webPreferences.contextIsolation = true;
      webPreferences.sandbox = true;
      const src = typeof params['src'] === 'string' ? params['src'] : '';
      if (params['partition'] !== WEB_TAB_PARTITION || !isWebUrl(src)) event.preventDefault();
    });
    win.webContents.on('did-attach-webview', (_event, guest) => {
      WindowManager.guardGuest(win, guest);
    });
  }

  /** The same rules for a web tab's page and for any pop-up window it opens. */
  private static guardGuest(win: BrowserWindow, guest: Electron.WebContents): void {
    guest.setWindowOpenHandler(({ url, disposition }) => {
      const plan = planWindowOpen(url, disposition);
      if (plan === 'popup') {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            parent: win,
            width: 560,
            height: 720,
            autoHideMenuBar: true,
            backgroundColor: WINDOW_BG,
            webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
          },
        };
      }
      if (plan === 'external') void shell.openExternal(url);
      return { action: 'deny' };
    });
    guest.on('did-create-window', (child) => WindowManager.guardGuest(win, child.webContents));
    guest.on('will-navigate', (event, url) => {
      if (!isWebUrl(url)) event.preventDefault();
    });
    guest.on('before-input-event', (_e, input) => {
      const echo = forwardableInput(input);
      if (echo && !win.isDestroyed()) win.webContents.send(EVENT_CHANNELS.webTabInput, echo);
    });
  }

  private static titleBarOptions(theme: Theme): Electron.BrowserWindowConstructorOptions {
    if (process.platform === 'darwin') {
      return { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 12, y: 14 } };
    }
    return {
      titleBarStyle: 'hidden',
      titleBarOverlay: { ...TITLE_BAR_OVERLAY[theme], height: 44 },
    };
  }

  /**
   * A packaged app takes its window icon from the executable (build/icon.ico, the brand
   * kit's icon). Unpackaged runs (dev, smoke) would show Electron's own, so point Windows and
   * Linux at the same file; macOS takes the Dock icon from the bundle either way.
   */
  static iconOptions(): Electron.BrowserWindowConstructorOptions {
    if (app.isPackaged || process.platform === 'darwin') return {};
    const file = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
    return { icon: join(__dirname, '../../build', file) };
  }

  /**
   * One of the app's own windows stays on the app's page: a navigation anywhere else is
   * refused (`navigation.ts`). Loads main starts itself (the page, a reload, the page that
   * explains a stopped console) do not pass through here.
   */
  private static keepOnAppPage(win: BrowserWindow, appPage: string): void {
    win.webContents.on('will-navigate', (event, url) => {
      if (!isAppPage(url, appPage)) event.preventDefault();
    });
  }

  private static load(win: BrowserWindow, route: Route): void {
    // The dev server's address, honoured only in development (audit light#13): an installed app
    // never loads its console, with the whole bridge, from an address the environment names.
    const devUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'];
    const file = join(__dirname, '../renderer/index.html');
    WindowManager.keepOnAppPage(win, devUrl ?? pathToFileURL(file).href);
    if (devUrl) {
      // Dev only: surface renderer errors in the terminal that runs `pnpm dev`.
      win.webContents.on('console-message', (event) => {
        if (event.level === 'error') console.error(`[renderer:${route}] ${event.message}`);
      });
      void win.loadURL(`${devUrl}#/${route}`);
    } else {
      void win.loadFile(file, { hash: `/${route}` });
    }
  }

  openConsole(saved: WindowBounds | null): BrowserWindow {
    if (this.consoleWin && !this.consoleWin.isDestroyed()) {
      this.consoleWin.focus();
      return this.consoleWin;
    }
    const bounds = saved && isOnScreen(saved) ? saved : null;
    const win = new BrowserWindow({
      width: bounds?.width ?? 1400,
      height: bounds?.height ?? 900,
      ...(bounds ? { x: bounds.x, y: bounds.y } : {}),
      // One panel at its floor plus the icon dock (ADR 0014): half of a 1920 screen at 125 %.
      minWidth: 760,
      minHeight: 640,
      title: 'Trifold',
      backgroundColor: WINDOW_BG,
      ...WindowManager.iconOptions(),
      show: false,
      autoHideMenuBar: true,
      // The renderer draws the title bar (ADR 0004 §2.1). Windows draws the window controls
      // over its right end so snap layouts and double-click keep working; macOS draws the
      // traffic lights over its left end (ADR 0006). The renderer leaves both spaces free.
      ...WindowManager.titleBarOptions(this.theme),
      webPreferences: WindowManager.webPreferences('console'),
    });
    WindowManager.hostWebTabs(win);
    // Every load (a reload, a dev rebuild) starts at 100 %: apply the text size again.
    win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(this.consoleZoom));
    this.consoleShown = false;
    this.consoleExplained = false;
    win.once('ready-to-show', () => {
      if (bounds?.maximized) win.maximize();
      this.consoleShown = true;
      win.show();
    });
    this.watchConsole(win);
    win.on('close', (event) => this.hooks.onConsoleClosing(boundsOf(win), event));
    win.on('closed', () => {
      this.consoleWin = null;
      this.closePlayer();
    });
    // Nothing in the console opens a window; a web address that asks for one goes to the
    // system browser, and nothing else goes anywhere.
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (isWebUrl(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    WindowManager.load(win, 'console');
    this.consoleWin = win;
    return win;
  }

  openPlayer(display: Display): void {
    if (this.playerWin && !this.playerWin.isDestroyed()) {
      this.playerWin.setBounds(display.bounds);
      this.playerWin.showInactive();
      return;
    }
    const { x, y, width, height } = display.bounds;
    const win = new BrowserWindow({
      x,
      y,
      width,
      height,
      frame: false,
      // macOS `fullscreen` moves the window to its own Space with an animation and steals focus;
      // simpleFullscreen just covers the display, which is all the TV window needs.
      ...(process.platform === 'darwin' ? { simpleFullscreen: true } : { fullscreen: true }),
      show: false,
      title: 'Trifold player',
      backgroundColor: TV_BG,
      ...WindowManager.iconOptions(),
      autoHideMenuBar: true,
      webPreferences: WindowManager.webPreferences('player'),
    });
    win.once('ready-to-show', () => {
      win.showInactive();
      this.consoleWin?.focus();
      this.hooks.onPlayerChanged(true);
    });
    win.webContents.on('did-finish-load', () => this.hooks.onPlayerReady());
    win.on('closed', () => {
      this.playerWin = null;
      this.hooks.onPlayerChanged(false);
    });
    // The TV shows what it is sent and opens nothing.
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    WindowManager.load(win, 'player');
    this.playerWin = win;
  }

  closePlayer(): void {
    const win = this.playerWin;
    this.playerWin = null;
    if (win && !win.isDestroyed()) win.close();
  }

  isPlayerOpen(): boolean {
    return this.playerWin !== null && !this.playerWin.isDestroyed();
  }

  sendToPlayer(channel: string, payload: unknown): void {
    const win = this.playerWin;
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  }

  sendToConsole(channel: string, payload: unknown): void {
    const win = this.consoleWin;
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  }

  /** Hides the console while the last backup is written at close. */
  hideConsole(): void {
    const win = this.consoleWin;
    if (win && !win.isDestroyed()) win.hide();
  }

  /** The console's bounds as they would be saved on close; null when it is not open. */
  consoleBounds(): WindowBounds | null {
    const win = this.consoleWin;
    return win && !win.isDestroyed() ? boundsOf(win) : null;
  }

  /** Shows a hidden console again (Restart to update, when the installer did not start). */
  showConsole(): void {
    const win = this.consoleWin;
    if (!win || win.isDestroyed()) return;
    this.consoleShown = true;
    win.show();
  }

  /**
   * Reports trouble with the console's page to `onConsoleTrouble` (ADR 0079): its process
   * stopping, a failed load, a hang, no first paint in time, and the errors it logs before it
   * first shows. Without this a console that never paints leaves the splash up and the app
   * running with no window to close.
   */
  private watchConsole(win: BrowserWindow): void {
    const wc = win.webContents;
    const report = (trouble: ConsoleTrouble) => {
      if (win.isDestroyed() || this.consoleWin !== win || this.consoleExplained) return;
      this.hooks.onConsoleTrouble(trouble, this.consoleShown);
    };
    wc.on('render-process-gone', (_e, details) => {
      if (details.reason !== 'clean-exit') {
        report({ kind: 'gone', reason: details.reason, exitCode: details.exitCode });
      }
    });
    wc.on('did-fail-load', (_e, code, description, _url, isMainFrame) => {
      // -3 is a load that was replaced by another (a reload, a navigation), not a failure.
      if (isMainFrame && code !== -3) report({ kind: 'load-failed', code, description });
    });
    win.on('unresponsive', () => report({ kind: 'unresponsive' }));
    win.on('responsive', () => report({ kind: 'responsive' }));
    let errorLines = 0;
    wc.on('console-message', (event) => {
      if (event.level !== 'error' || this.consoleShown || errorLines >= STARTUP_ERROR_LINES) return;
      errorLines += 1;
      report({ kind: 'error', message: event.message });
    });
    const timer = setTimeout(() => {
      if (!this.consoleShown) report({ kind: 'slow' });
    }, CONSOLE_READY_LIMIT_MS);
    win.on('closed', () => clearTimeout(timer));
  }

  /** Loads the console's page again, after its process stopped. */
  reloadConsole(): void {
    const win = this.consoleWin;
    if (win && !win.isDestroyed()) win.webContents.reload();
  }

  /** Replaces the console's page with one that says it stopped working, and shows the window. */
  explainConsole(html: string): void {
    const win = this.consoleWin;
    if (!win || win.isDestroyed()) return;
    this.consoleExplained = true;
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    this.showConsole();
  }

  isConsoleOpen(): boolean {
    return this.consoleWin !== null && !this.consoleWin.isDestroyed();
  }

  closeConsole(): void {
    const win = this.consoleWin;
    if (win && !win.isDestroyed()) win.close();
  }

  /**
   * Brings the console forward when Trifold is opened again while it runs: restored if it is
   * minimised, and shown if it never showed (a console that has not painted is still a window the
   * DM can close).
   */
  revealConsole(): void {
    const win = this.consoleWin;
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) this.showConsole();
    win.focus();
  }

  static listDisplays(): DisplayInfo[] {
    return describeDisplays(screen.getAllDisplays(), screen.getPrimaryDisplay().id);
  }

  /**
   * Identify (ADR 0054): a small window in the middle of every screen with its number, closed
   * after a few seconds. It takes no focus, so the console keeps the keyboard.
   */
  static identifyDisplays(): void {
    for (const display of WindowManager.listDisplays()) {
      const width = 320;
      const height = 240;
      const win = new BrowserWindow({
        x: Math.round(display.bounds.x + (display.bounds.width - width) / 2),
        y: Math.round(display.bounds.y + (display.bounds.height - height) / 2),
        width,
        height,
        frame: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        focusable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        show: false,
        backgroundColor: WINDOW_BG,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
      });
      win.once('ready-to-show', () => win.showInactive());
      void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(identifyPage(display))}`);
      setTimeout(() => {
        if (!win.isDestroyed()) win.close();
      }, IDENTIFY_MS);
    }
  }

  /**
   * Where the TV opens when the DM goes live (ADR 0046): the saved display if still attached,
   * else the first display that is not the primary, else none (one screen: phones only).
   */
  static liveDisplay(preferredId: number | null | undefined): Display | null {
    const all = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    if (preferredId !== null && preferredId !== undefined) {
      const match = all.find((d) => d.id === preferredId);
      if (match) return match;
    }
    return all.find((d) => d.id !== primary.id) ?? null;
  }

  /** The saved display if still attached, else the first non-primary display, else the primary. */
  static pickDisplay(preferredId: number | null | undefined): Display {
    return WindowManager.liveDisplay(preferredId) ?? screen.getPrimaryDisplay();
  }
}
