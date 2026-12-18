import { syncIndex } from './index/sync';
import { loadShared, NOTHING_SHARED } from './table/sharedContent';
import { app, dialog, net, screen } from 'electron';
import { join } from 'node:path';
import { EVENT_CHANNELS } from '@trifold/api';
import { TEXT_SIZE_ZOOM } from '@trifold/schema';
import { createApi } from './api';
import { AppConfigStore } from './appConfig';
import { configCopyTarget, copyStatus } from './backupCopy';
import { registerIpc } from './ipc';
import { LibrarySession } from './library/session';
import { afterPageGone, describeTrouble, problemPage } from './consoleHealth';
import { createLogger, errorMessage } from './log';
import { IconResources } from './icons';
import { runDailyBackup, runQuitBackup } from './libraryOpen';
import { installMediaHandler, registerMediaScheme, type TablePictures } from './media';
import { installApplicationMenu } from './menu';
import phoneAudioHelper from './phoneAudio/helper.ps1?raw';
import { PhoneAudioReceiver } from './phoneAudio/receiver';
import { PresenterHub } from './presenter';
import { SaveFlush } from './saveFlush';
import { createSplashWindow, Splash } from './splash';
import { TableHub } from './table/hub';
import { JoinedService } from './joined/service';
import { CharactersRepository } from './characters';
import { playerSheetOf, sharedSourceId, tableConversation } from '@trifold/rules';
import { TalkService } from './messages/service';
import { NsisSelfInstaller, selfUpdateBlocker } from './updateInstaller';
import { UpdateService, releaseFolder } from './updates';
import { UPDATE_PUBLIC_KEYS } from './updateSignature';
import { WindowManager } from './windows';

// Test hooks: the smoke test points both at temporary folders.
const userDataOverride = process.env['TRIFOLD_USER_DATA'];
if (userDataOverride) app.setPath('userData', userDataOverride);

// Windows groups taskbar buttons by this ID and draws them with the icon of the Start-menu
// shortcut registered under it. Unpackaged runs (dev, smoke) get their own ID, so an installed
// Trifold's shortcut never lends them its icon or merges with their windows.
app.setAppUserModelId(app.isPackaged ? 'app.trifold.desktop' : 'app.trifold.desktop.dev');
registerMediaScheme();

// The loading splash (splash.ts): opens only if the console is not up within 250 ms. The DM
// closing it before startup is done means they gave up waiting: Trifold quits (ADR 0079).
let splashClosedByUser = (): void => app.quit();
const splash = new Splash(() =>
  createSplashWindow(WindowManager.iconOptions(), () => splashClosedByUser()),
);

/** Where this run logs: the Library's logs/ once one is open, the app's before. */
let session: LibrarySession | null = null;
const appLogDir = join(app.getPath('userData'), 'logs');
const logger = createLogger(() => session?.logDir ?? null, appLogDir);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Registered before anything can fail or wait (ADR 0079), so Trifold can always quit: the
  // console is the app on every platform (ADR 0006), and closing the last window quits, so the
  // player window and audio never outlive it, on macOS too.
  app.on('window-all-closed', () => app.quit());
  // A failed startup closes the splash, says why, and quits: no window is left without a way out
  // and no process is left holding the single-instance lock.
  main().catch(async (err: unknown) => {
    splash.done();
    logger.error(
      `startup failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`,
    );
    await logger.idle();
    dialog.showErrorBox(
      'Trifold could not start',
      `${errorMessage(err)}\n\nThe log is in ${session?.logDir ?? appLogDir}`,
    );
    app.exit(1);
  });
}

async function main(): Promise<void> {
  // Opening Trifold again while it runs brings this one forward; set below once there is a
  // console. Registered first so a second launch during startup is never left unanswered.
  let wake = (): void => undefined;
  app.on('second-instance', () => wake());
  let quitting = false;
  app.on('before-quit', () => {
    quitting = true;
  });

  await app.whenReady();
  if (process.env['TRIFOLD_NO_SPLASH'] !== '1') splash.start();
  installApplicationMenu();
  splashClosedByUser = () => {
    logger.warn('the loading window was closed before the console was ready; quitting');
    app.quit();
  };
  const config = await AppConfigStore.load(join(app.getPath('userData'), 'config.json'), logger);
  // Bundled SRD content lives in resources/ (repo root in dev, extraResources when packaged).
  const bundledDir = app.isPackaged
    ? join(process.resourcesPath, 'resources')
    : join(app.getAppPath(), '..', '..', 'resources');
  session = new LibrarySession(logger, bundledDir, {
    appVersion: app.getVersion(),
    copy: configCopyTarget(config, logger, () =>
      windows.sendToConsole(EVENT_CHANNELS.backupCopy, copyStatus(config, activeSession)),
    ),
  });
  const activeSession = session;
  const icons = new IconResources(join(bundledDir, 'icons'), logger, () => session?.logDir ?? null);
  const tablePictures: TablePictures = { from: null };
  installMediaHandler(activeSession, icons, tablePictures);

  // Closing the console (ADR 0015): flush the renderer's pending saves, hide, write the on-close
  // backup, then let the close through. Every later close attempt is let through at once.
  const saves = new SaveFlush();
  let closing: 'open' | 'busy' | 'done' = 'open';
  const finishBeforeClose = async (quitting: boolean) => {
    const flushed = await saves.request(
      () => windows.sendToConsole(EVENT_CHANNELS.flushSaves, {}),
      3000,
    );
    if (flushed === 'timeout') logger.warn('console did not confirm its last saves before close');
    windows.hideConsole();
    windows.closePlayer();
    if (quitting) {
      // The table's players file and a joined campaign's last saves are written before the
      // backup is taken and before Trifold quits; neither is waited on for long. Restart to
      // update leaves both running, since it carries on when the installer does not start.
      joined.stop();
      await Promise.race([
        Promise.allSettled([table.stop(), joined.settled()]),
        new Promise((done) => setTimeout(done, 5_000)),
      ]);
    }
    await Promise.race([
      runQuitBackup({ session: activeSession, logger }),
      new Promise((done) => setTimeout(done, 60_000)),
    ]);
    // The window's bounds (saved as the close began) and any other settings write must land
    // before Trifold quits; a write cut off mid-way leaves a temp file beside config.json.
    await Promise.race([config.idle(), new Promise((done) => setTimeout(done, 5_000))]);
  };

  // An automatic reload of a console page that stopped (ADR 0079), so a page that stops on every
  // load is explained instead of reloaded forever.
  let lastConsoleReload: number | null = null;
  const windows = new WindowManager({
    onConsoleClosing: (bounds, event) => {
      if (closing === 'done') return;
      event.preventDefault();
      if (closing === 'busy') return;
      closing = 'busy';
      config.update({ consoleWindow: bounds }).catch((err: unknown) => {
        logger.warn(`could not save window bounds: ${errorMessage(err)}`);
      });
      void finishBeforeClose(true).finally(() => {
        closing = 'done';
        windows.closeConsole();
      });
    },
    onPlayerChanged: (open) => windows.sendToConsole(EVENT_CHANNELS.playerWindowChanged, { open }),
    onPlayerReady: () => presenter.sync(),
    onRefusedFile: (url) => logger.warn(`refused a request for a file outside the app: ${url}`),
    // The console's page failed or is slow (ADR 0079): log it, recover where we can, and never
    // leave the DM with a splash that does not end or an app with no window to close.
    onConsoleTrouble: (trouble, shown) => {
      if (closing !== 'open') return;
      const line = describeTrouble(trouble);
      if (trouble.kind === 'responsive') logger.info(line);
      else if (trouble.kind === 'error') logger.warn(line);
      else logger.error(line);
      const explain = (what: string) => {
        splash.done();
        windows.explainConsole(problemPage(what, session?.logDir ?? appLogDir));
      };
      switch (trouble.kind) {
        case 'gone':
          if (afterPageGone(lastConsoleReload, Date.now()) === 'reload') {
            lastConsoleReload = Date.now();
            windows.reloadConsole();
          } else {
            explain('The console stopped twice in a row.');
          }
          return;
        case 'load-failed':
          explain('The console could not be loaded.');
          return;
        case 'unresponsive':
        case 'slow':
          // A window on screen, even one still loading or not answering, is one the DM can
          // close; the close flow gives up waiting on the page after a few seconds.
          if (!shown) {
            splash.done();
            windows.showConsole();
          }
          return;
        case 'responsive':
        case 'error':
          return;
      }
    },
  });
  const presenter = new PresenterHub(windows);
  // A TV plugged in while the DM is live opens there (ADR 0046), as Go live would have done.
  screen.on('display-added', () => {
    if (!presenter.get().live || windows.isPlayerOpen()) return;
    const display = WindowManager.liveDisplay(session?.store?.getSettings().playerDisplayId);
    if (display) windows.openPlayer(display);
  });

  // A Library named for one run (the smoke tests) is opened, not remembered (audit light#13).
  const forRun = process.env['TRIFOLD_LIBRARY'];
  const libraryPath =
    forRun ?? config.get().libraryPath ?? join(app.getPath('documents'), 'Trifold Library');
  splash.setStatus('Opening your Library…');
  const info = await activeSession.open(libraryPath);
  if (info.ok && !forRun && config.get().libraryPath !== info.path) {
    await config.update({ libraryPath: info.path });
  }
  // The window controls start in the Library's theme (the console opens below).
  if (activeSession.store) windows.setTheme(activeSession.store.getSettings().theme);
  // Daily rolling backup: at start and once an hour while the app is open.
  void runDailyBackup({ session: activeSession, logger });
  setInterval(() => void runDailyBackup({ session: activeSession, logger }), 60 * 60 * 1000);

  // Phone audio receiver (ADR 0007, Windows): a hidden PowerShell helper holds the connection.
  const phoneAudio = new PhoneAudioReceiver(phoneAudioHelper, logger, (status) =>
    windows.sendToConsole(EVENT_CHANNELS.phoneAudioStatus, {
      ...status,
      remembered: config.get().phoneAudioDevices,
      source: config.get().audioSource,
    }),
  );

  // The update check (ADR 0034): off until the DM turns it on; then at launch and daily. The
  // installed Windows build also downloads and installs signed updates (ADR 0045); every other
  // build opens the release page.
  const selfUpdateOff = selfUpdateBlocker({
    platform: process.platform,
    packaged: app.isPackaged,
    windowsStore: process.windowsStore === true,
    portable: Boolean(process.env['PORTABLE_EXECUTABLE_DIR']),
    keys: UPDATE_PUBLIC_KEYS,
  });
  if (selfUpdateOff) logger.info(`in-app updates are off (${selfUpdateOff})`);
  const updates = new UpdateService(
    config,
    logger,
    app.getVersion(),
    (status) => windows.sendToConsole(EVENT_CHANNELS.updateStatus, status),
    net.fetch,
    undefined,
    selfUpdateOff ? null : new NsisSelfInstaller(logger, releaseFolder),
  );
  updates.start();

  // Restart to update, only ever on the DM's click: the same close flow as closing the console
  // (flush saves, on-close backup), then the installer, which relaunches Trifold when done.
  const restartToUpdate = async (): Promise<boolean> => {
    if (closing !== 'open' || !updates.readyToInstall()) return false;
    closing = 'busy';
    const bounds = windows.consoleBounds();
    if (bounds) await config.update({ consoleWindow: bounds }).catch(() => undefined);
    await finishBeforeClose(false);
    closing = 'done';
    if (updates.install()) {
      app.quit();
      return true;
    }
    // The installer did not start: carry on as if nothing happened.
    closing = 'open';
    windows.showConsole();
    return false;
  };

  // Messages between the GM and the players (ADR 0103), kept in each campaign's folder.
  const talk = new TalkService(activeSession, logger);
  talk.listen((campaignId, change) =>
    windows.sendToConsole(EVENT_CHANNELS.messages, {
      campaignId,
      conversation: tableConversation(change.conversation),
      ...(change.kind === 'message' ? { message: change.message } : {}),
    }),
  );

  // The table server (ADR 0043): off until the DM starts it from the VTT tab.
  const smokePort = Number(process.env['TRIFOLD_TABLE_PORT']);
  const table = new TableHub({
    config,
    session: activeSession,
    logger,
    icons,
    webDir: join(app.getAppPath(), 'out', 'web'),
    appVersion: app.getVersion(),
    onStatus: (status) => windows.sendToConsole(EVENT_CHANNELS.tableStatus, status),
    onIntent: (intent) => windows.sendToConsole(EVENT_CHANNELS.tableIntent, intent),
    onSheet: (event) => windows.sendToConsole(EVENT_CHANNELS.tableSheet, event),
    onSheetShare: (event) => windows.sendToConsole(EVENT_CHANNELS.tableSheetShare, event),
    onPicture: (event) => windows.sendToConsole(EVENT_CHANNELS.tablePicture, event),
    talk,
    onLeft: (event) => windows.sendToConsole(EVENT_CHANNELS.tableLeft, event),
    onToken: (event) => windows.sendToConsole(EVENT_CHANNELS.tableToken, event),
    onSummon: (event) => windows.sendToConsole(EVENT_CHANNELS.tableSummon, event),
    onRoll: (roll) => windows.sendToConsole(EVENT_CHANNELS.tableRoll, roll),
    // What the open campaign shares with its players (ADR 0060), read from the Library's files.
    shared: async (heldNpcIds) => {
      const view = activeSession.openCampaignView();
      const { campaigns, homebrew } = activeSession;
      if (!view || !campaigns || !homebrew) return NOTHING_SHARED;
      const { catalog, index } = activeSession.require();
      const bundle = await campaigns.bundle();
      return loadShared(
        { catalog, index, homebrew },
        bundle.campaign,
        view,
        bundle.npcs,
        heldNpcIds,
        // Shared collections (ADR 0062) name their books in the Library's collections.
        activeSession.store?.getSettings().collections ?? [],
      );
    },
    ...(smokePort ? { ports: [smokePort] } : {}),
  });

  // Joined campaigns (docs/PLAYER-MODE.md): nothing searches or connects until the player asks.
  const joined = new JoinedService({
    session: activeSession,
    logger,
    enabled: true,
    appVersion: app.getVersion(),
    onTables: (tables) => windows.sendToConsole(EVENT_CHANNELS.joinedTables, tables),
    onLink: (event) => windows.sendToConsole(EVENT_CHANNELS.joinedLink, event),
    onMessage: (event) => windows.sendToConsole(EVENT_CHANNELS.joinedMessage, event),
    onChanged: (summary) => windows.sendToConsole(EVENT_CHANNELS.joinedChanged, summary),
    // A joined campaign's shared content changed on disk: the index follows the files.
    onShared: async (campaignId, records) => {
      const { index, catalog, store } = activeSession.require();
      await syncIndex(index, catalog, store, logger);
      // After the index, so a search the console runs on hearing this finds the records.
      windows.sendToConsole(EVENT_CHANNELS.joinedShared, {
        campaignId,
        records,
        ownCopies: index.standInCount(sharedSourceId(campaignId)),
      });
    },
    // A linked character's sheet, shared for the GM to read on the PC card (ADR 0078).
    characterSheet: async (characterId) => {
      const store = activeSession.store;
      if (!store) return null;
      const character = await new CharactersRepository(store, logger).get(characterId);
      return character ? playerSheetOf(character) : null;
    },
    // Pictures from a GM's table are derived data: beside the app's settings, not in the Library.
    cacheDir: join(app.getPath('userData'), 'table-cache'),
  });
  tablePictures.from = (campaignId, path) => joined.picture(campaignId, path);

  registerIpc(
    createApi({
      config,
      session: activeSession,
      windows,
      presenter,
      table,
      joined,
      talk,
      logger,
      icons,
      phoneAudio,
      saves,
      updates,
      restartToUpdate,
    }),
    logger,
  );
  // The splash was closed, or the app told to quit, while the Library opened: open no console.
  if (quitting) {
    updates.stop();
    activeSession.close();
    return;
  }
  splash.setStatus('Loading the console…');
  windows.setConsoleZoom(TEXT_SIZE_ZOOM[config.get().textSize]);
  windows.openConsole(config.get().consoleWindow).once('ready-to-show', () => splash.done());
  wake = () => {
    if (closing !== 'open') return;
    splash.done();
    windows.revealConsole();
  };

  app.on('before-quit', (event) => {
    // Quit from the menu or Cmd+Q: run the console's close flow first (flush, on-close backup);
    // it closes the last window, which quits again with the Library still open until here.
    if (closing !== 'done' && windows.isConsoleOpen()) {
      event.preventDefault();
      windows.closeConsole();
      return;
    }
    phoneAudio.disconnect();
    void table.stop();
    joined.stop();
    updates.stop();
    activeSession.close();
  });
}
