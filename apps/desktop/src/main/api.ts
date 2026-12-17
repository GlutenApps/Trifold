import { mkdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { app, dialog, shell } from 'electron';
import { pickedPath } from './dialogs';
import { TEXT_SIZE_ZOOM } from '@trifold/schema';
import { reopenLibrary, restoreThenReopen } from './libraryOpen';
import type { LibraryInfo, TrifoldApi } from '@trifold/api';
import type { JoinedService } from './joined/service';
import type { AppConfigStore } from './appConfig';
import { copyStatus } from './backupCopy';
import { createCampaignApi } from './campaignApi';
import { createArtApi } from './art';
import { createMessagesApi } from './messagesApi';
import type { TalkService } from './messages/service';
import { createMusicApi } from './musicApi';
import { createNoteTemplatesApi } from './noteTemplates';
import { createCharactersApi } from './characters';
import { createPhoneAudioApi } from './phoneAudio/phoneAudioApi';
import type { PhoneAudioReceiver } from './phoneAudio/receiver';
import type { IconResources } from './icons';
import { syncIndex } from './index/sync';
import type { LibrarySession } from './library/session';
import type { Logger } from './log';
import type { PresenterHub } from './presenter';
import type { TableHub } from './table/hub';
import { createSourcesHelpers } from './sources/apiHelpers';
import { createBooksApi } from './sources/booksApi';
import { listBooks } from './sources/books';
import { createSourcesApi } from './sources/sourcesApi';
import { PLAYER_PACK_EXTENSION } from './table/playerPack';
import { HOMEBREW_SOURCE_ID, isCampaignSource, isSharedSource } from '@trifold/rules';
import { listDuplicates } from './sources/duplicates';
import { systemPageUrl } from './systemPages';
import { isWebUrl } from './webTabs';
import type { SaveFlush } from './saveFlush';
import type { UpdateService } from './updates';
import { WindowManager } from './windows';

/**
 * Where `TrifoldApi` (packages/api) is implemented for the main process. Each namespace maps
 * onto a repository or service held by `ApiContext`; the campaign, note-template, character,
 * music, art, phone-audio, sources and books namespaces are built in their own modules and
 * spread in. `registerIpc` turns the result into IPC handlers. See `createApi` below.
 */
export interface ApiContext {
  config: AppConfigStore;
  session: LibrarySession;
  windows: WindowManager;
  presenter: PresenterHub;
  table: TableHub;
  joined: JoinedService;
  /** Messages between the GM and the players (ADR 0103). */
  talk: TalkService;
  logger: Logger;
  icons: IconResources;
  phoneAudio: PhoneAudioReceiver;
  saves: SaveFlush;
  updates: UpdateService;
  /** Restart to update (ADR 0045): the close flow, then the installer; false when none is ready. */
  restartToUpdate: () => Promise<boolean>;
}

/** The recent Libraries list (ADR 0054): up to five, newest first, without the open one. */
async function recentLibraries(ctx: ApiContext) {
  const open = ctx.session.store?.root ?? ctx.config.get().libraryPath;
  const paths = ctx.config
    .get()
    .recentLibraries.filter((p) => p !== open)
    .slice(0, 5);
  return Promise.all(
    paths.map(async (path) => ({
      path,
      exists: await stat(path).then(
        (s) => s.isDirectory(),
        () => false,
      ),
    })),
  );
}

/** The main-process implementation of `TrifoldApi`. Registered by `registerIpc`. */
export function createApi(ctx: ApiContext): TrifoldApi {
  const requireStore = () => ctx.session.requireStore();
  // One set for the sources, books and compendium namespaces: they share the import lock.
  const helpers = createSourcesHelpers(ctx);
  const { scopeSourceId, openCampaignBooks, contentScopeFor, sourcesChanged } = helpers;
  const requireHomebrew = () => {
    const homebrew = ctx.session.homebrew;
    if (!homebrew) throw new Error('No Library is open');
    return homebrew;
  };
  /** The open campaign's creatures (ADR 0035). */
  const openCampaignCreatures = async () => {
    const sourceId = ctx.session.openCampaignSourceId();
    const folder = sourceId ? await ctx.session.creaturesFor(sourceId) : null;
    if (!folder) throw new Error('Open a campaign first');
    return folder;
  };
  /** Where a record of this source is saved: the Library's homebrew or a campaign's creatures. */
  const folderFor = async (sourceId: string) => {
    if (sourceId === HOMEBREW_SOURCE_ID) return requireHomebrew();
    const folder = isCampaignSource(sourceId) ? await ctx.session.creaturesFor(sourceId) : null;
    if (!folder) throw new Error('Only your own records can be changed');
    return folder;
  };
  const requireBackups = () => {
    const backups = ctx.session.backups;
    if (!backups) throw new Error('No Library is open');
    return backups;
  };
  const restoreAndReopen = (restore: () => Promise<unknown>): Promise<LibraryInfo> =>
    restoreThenReopen(ctx, requireStore().root, restore);

  return {
    app: {
      async getInfo() {
        return {
          version: app.getVersion(),
          electron: process.versions.electron ?? '',
          chrome: process.versions.chrome ?? '',
          node: process.versions.node,
          platform: process.platform,
          userDataPath: app.getPath('userData'),
          configNote: ctx.config.note,
        };
      },
      async openSystemPage(page) {
        const url = systemPageUrl(page, process.platform);
        if (!url) return false;
        await shell.openExternal(url);
        return true;
      },
      async openExternal(url) {
        if (!isWebUrl(url)) return false;
        await shell.openExternal(url);
        return true;
      },
      async savesFlushed() {
        ctx.saves.acknowledge();
      },
      async textSize() {
        return ctx.config.get().textSize;
      },
      async setTextSize(size) {
        const saved = await ctx.config.update({ textSize: size });
        ctx.windows.setConsoleZoom(TEXT_SIZE_ZOOM[saved.textSize]);
        return saved.textSize;
      },
      async thirdPartyNotices() {
        // Packaged: resources/licenses (electron-builder.yml); in development: the build's out/.
        const file = app.isPackaged
          ? join(process.resourcesPath, 'licenses', 'THIRD_PARTY_NOTICES.txt')
          : join(app.getAppPath(), 'out', 'THIRD_PARTY_NOTICES.txt');
        return readFile(file, 'utf8').catch(() => null);
      },
      async reportError(where, detail) {
        // From the window, so it is held to a size and to text before it is written.
        ctx.logger.error(
          `window: ${String(where).slice(0, 80)} stopped: ${String(detail).slice(0, 4000)}`,
        );
      },
      async openLogsFolder() {
        const dir = ctx.session.logDir ?? join(app.getPath('userData'), 'logs');
        await mkdir(dir, { recursive: true });
        const error = await shell.openPath(dir);
        if (error) throw new Error(error);
      },
    },
    updates: {
      async status() {
        return ctx.updates.status();
      },
      async setEnabled(enabled) {
        return ctx.updates.setEnabled(enabled);
      },
      async checkNow() {
        return ctx.updates.check('manual');
      },
      async dismiss() {
        return ctx.updates.dismiss();
      },
      async openDownload() {
        const url = ctx.updates.downloadUrl();
        if (!url) return false;
        await shell.openExternal(url);
        return true;
      },
      async restartToUpdate() {
        return ctx.restartToUpdate();
      },
    },

    library: {
      async getInfo() {
        return ctx.session.info();
      },
      async chooseFolder() {
        const result = await dialog.showOpenDialog({
          title: 'Choose a Library folder',
          properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
        });
        return pickedPath(result);
      },
      async open(path) {
        return reopenLibrary(ctx, path);
      },
      async openInExplorer() {
        const error = await shell.openPath(requireStore().root);
        if (error) throw new Error(error);
      },
      async recent() {
        return recentLibraries(ctx);
      },
      async forgetRecent(path) {
        await ctx.config.update({
          recentLibraries: ctx.config.get().recentLibraries.filter((p) => p !== path),
        });
        return recentLibraries(ctx);
      },
      async setRole(role) {
        return ctx.session.setRole(role);
      },
      async updateSettings(patch) {
        const settings = await requireStore().updateSettings(patch);
        if (patch.theme) ctx.windows.setTheme(settings.theme);
        // Books and settled duplicates are marked on the index's records (ADR 0061, ADR 0063).
        if (patch.books) ctx.session.require().index.applyBookSettings(settings.books);
        if (patch.duplicateChoices) {
          ctx.session.require().index.applyChoices(settings.duplicateChoices);
        }
        return settings;
      },
    },

    displays: {
      async list() {
        return WindowManager.listDisplays();
      },
      async identify() {
        WindowManager.identifyDisplays();
      },
    },

    player: {
      async open(displayId) {
        const preferred = displayId ?? ctx.session.store?.getSettings().playerDisplayId ?? null;
        ctx.windows.openPlayer(WindowManager.pickDisplay(preferred));
      },
      async openForLive() {
        const preferred = ctx.session.store?.getSettings().playerDisplayId ?? null;
        const display = WindowManager.liveDisplay(preferred);
        // Say which display the TV went to, or why none, so a TV that did not open can be traced.
        const count = WindowManager.listDisplays().length;
        ctx.logger.info(
          display
            ? `going live: the TV opens on display ${display.id}${display.id === preferred ? ' (chosen in Settings)' : ''}`
            : `going live: no TV window (${count} display${count === 1 ? '' : 's'}, ${preferred === null ? 'Automatic' : `display ${preferred} not attached`})`,
        );
        if (display) ctx.windows.openPlayer(display);
        return display !== null;
      },
      async close() {
        ctx.windows.closePlayer();
      },
      async isOpen() {
        return ctx.windows.isPlayerOpen();
      },
    },

    joined: {
      list: () => ctx.joined.list(),
      startSearch: () => ctx.joined.startSearch(),
      async stopSearch() {
        ctx.joined.stopSearch();
      },
      peek: (address) => ctx.joined.peek(address),
      join: (input) => ctx.joined.join(input),
      leave: (campaignId) => ctx.joined.leave(campaignId),
      linkCharacter: (campaignId, pcId, characterId) =>
        ctx.joined.linkCharacter(campaignId, pcId, characterId),
      leaveCharacter: (campaignId, characterId) =>
        ctx.joined.leaveCharacter(campaignId, characterId),
      setArchived: (campaignId, archived) => ctx.joined.setArchived(campaignId, archived),
      keepSynced: (campaignId, pcId, characterId, synced) =>
        ctx.joined.keepSynced(campaignId, pcId, characterId, synced),
      pictureSent: (campaignId, pcId, characterId, path) =>
        ctx.joined.pictureSent(campaignId, pcId, characterId, path),
      messages: (campaignId) => ctx.joined.messages(campaignId),
      handoffs: (campaignId) => ctx.joined.handoffs(campaignId),
      noteHandoffs: (campaignId, keys) => ctx.joined.noteHandoffs(campaignId, keys),
      addNotice: (campaignId, notice) => ctx.joined.addNotice(campaignId, notice),
      setNotice: (campaignId, noticeId, notice) =>
        ctx.joined.setNotice(campaignId, noticeId, notice),
      async booksMissing(campaignId) {
        const found = await ctx.joined.contentContext(String(campaignId));
        const content = found?.joined.characterContent;
        if (!found || content?.mode !== 'onlyBooks') return [];
        const listed = content.books.filter((b) => b.kind === 'book');
        if (!listed.length) return [];
        const store = requireStore();
        const own = new Set(
          listBooks(ctx.session.require().index, store.getSettings().books).map((b) => b.key),
        );
        const shared = await ctx.joined.sharedBookKeys(found.joined.campaignId);
        return listed.filter((b) => !own.has(b.key) && !shared.has(b.key)).map((b) => b.name);
      },
      open: (campaignId) => ctx.joined.open(campaignId),
      async close(campaignId) {
        ctx.joined.close(campaignId);
      },
      async send(campaignId, message) {
        return ctx.joined.send(campaignId, message);
      },
      async choosePack() {
        const result = await dialog.showOpenDialog({
          title: 'Open a player pack',
          properties: ['openFile'],
          filters: [{ name: 'Trifold player pack', extensions: [PLAYER_PACK_EXTENSION] }],
        });
        const path = pickedPath(result);
        return path ? ctx.joined.inspectPack(path) : null;
      },
      openPack: (path, displayName) => ctx.joined.openPack(path, displayName.trim().slice(0, 40)),
      changeAddress: (campaignId, address) => ctx.joined.changeAddress(campaignId, address),
      lastView: (campaignId) => ctx.joined.lastView(campaignId),
      notes: (campaignId) => ctx.joined.notes(campaignId),
      saveNote: (campaignId, note) => ctx.joined.saveNote(campaignId, note),
      removeNote: (campaignId, id) => ctx.joined.removeNote(campaignId, id),
      pinnedRolls: (campaignId) => ctx.joined.pinnedRolls(campaignId),
      savePinnedRoll: (campaignId, pin) => ctx.joined.savePinnedRoll(campaignId, pin),
      removePinnedRoll: (campaignId, id) => ctx.joined.removePinnedRoll(campaignId, id),
    },

    table: {
      status() {
        return Promise.resolve(ctx.table.status());
      },
      start(campaignId) {
        return ctx.table.start(campaignId);
      },
      stop() {
        return ctx.table.stop();
      },
      release(target) {
        return ctx.table.release(target);
      },
      push(snapshot) {
        ctx.table.push(snapshot);
        return Promise.resolve();
      },
      setMapImage(sceneId, imageKey, jpeg) {
        ctx.table.setMapImage(sceneId, imageKey, jpeg);
        return Promise.resolve();
      },
      setReclaimMode(mode) {
        return ctx.table.setReclaimMode(mode);
      },
      answer(requestId, accept) {
        return ctx.table.answer(requestId, accept);
      },
      dmGrab(tokenId) {
        ctx.table.dmGrab(tokenId);
        return Promise.resolve();
      },
      give(target, deviceId) {
        return ctx.table.give(target, deviceId);
      },
      setMovementLock(target, locked) {
        return ctx.table.setMovementLock(target, locked);
      },
      setSummoning(summoning) {
        return ctx.table.setSummoning(summoning);
      },
      setRollsShared(shared) {
        return ctx.table.setRollsShared(shared);
      },
      answerHomebrew(requestId, accept) {
        return ctx.table.answerHomebrew(requestId, accept);
      },
      pickSheet(noticeId, field, pick) {
        return ctx.table.pickSheet(noticeId, field, pick);
      },
      readSheetNotice(noticeId) {
        return ctx.table.readSheetNotice(noticeId);
      },
      grantNewPc(requestId, pcId, made) {
        return ctx.table.grantNewPc(requestId, pcId, made === true);
      },
    },
    presenter: {
      async push(state) {
        ctx.presenter.push(state);
      },
      async get() {
        return ctx.presenter.get();
      },
    },

    ...createSourcesApi(ctx, helpers),

    ...createCampaignApi(ctx.session, ctx.logger, sourcesChanged, (id) => ctx.talk?.forget(id)),
    ...createNoteTemplatesApi(ctx.session, ctx.logger),
    ...createCharactersApi(
      ctx.session,
      ctx.logger,
      (id) => ctx.joined.characterChanged(id),
      () => ctx.joined.pairedCampaigns(),
    ),
    ...createMusicApi(ctx.session, ctx.windows),
    ...createArtApi(ctx.session),
    ...createMessagesApi(ctx.session, ctx.talk),
    ...createPhoneAudioApi(ctx.phoneAudio, ctx.config, ctx.logger),

    homebrew: {
      async draft(recordId, home = 'library') {
        const original = ctx.session.require().index.get(recordId);
        // Shared content is the GM's, lent to this campaign's players (ADR 0060): no copies.
        if (original && isSharedSource(original.sourceId)) {
          throw new Error('Content your GM shared cannot be edited or copied.');
        }
        if (!original) throw new Error('Record not found');
        const folder = home === 'campaign' ? await openCampaignCreatures() : requireHomebrew();
        return folder.copyOf(original);
      },
      async save(record) {
        const { index, catalog, store } = ctx.session.require();
        const saved = await (await folderFor(record.sourceId)).save(record);
        await syncIndex(index, catalog, store, ctx.logger);
        // A homebrew change may be a change to what players are shared.
        ctx.table.sharedChanged();
        return saved;
      },
      async remove(recordId) {
        const { index, catalog, store } = ctx.session.require();
        const record = index.get(recordId);
        await (await folderFor(record?.sourceId ?? HOMEBREW_SOURCE_ID)).remove(recordId);
        await syncIndex(index, catalog, store, ctx.logger);
        // A homebrew change may be a change to what players are shared.
        ctx.table.sharedChanged();
      },
      async addToLibrary(recordId) {
        const { index, catalog, store } = ctx.session.require();
        const record = index.get(recordId);
        if (!record) throw new Error('Record not found');
        if (!isCampaignSource(record.sourceId))
          throw new Error('Only a campaign creature can be added to the compendium');
        const added = await requireHomebrew().adopt(record);
        await syncIndex(index, catalog, store, ctx.logger);
        // A homebrew change may be a change to what players are shared.
        ctx.table.sharedChanged();
        return added;
      },
    },

    duplicates: {
      async list(query = {}) {
        const { index, store } = ctx.session.require();
        const prefer = (await ctx.session.campaigns?.bundle().catch(() => null))?.campaign
          .preferredEdition;
        return listDuplicates(
          index.duplicateRows(prefer === '2014' ? '2014' : '2024'),
          store.getSettings().duplicateChoices,
          query,
        );
      },
    },
    ...createBooksApi(ctx, helpers),

    backups: {
      async list() {
        return requireBackups().list();
      },
      async create() {
        return requireBackups().create('manual');
      },
      async restore(name) {
        const service = requireBackups();
        return restoreAndReopen(() => service.restore(name));
      },
      async openFolder() {
        const error = await shell.openPath(requireBackups().dir);
        if (error) throw new Error(error);
      },
      async chooseFile() {
        const service = requireBackups();
        const result = await dialog.showOpenDialog({
          title: 'Restore a Library backup',
          properties: ['openFile'],
          filters: [{ name: 'Trifold backup', extensions: ['zip'] }],
        });
        const path = pickedPath(result);
        return path ? service.inspect(path) : null;
      },
      async restoreFile(path) {
        const service = requireBackups();
        return restoreAndReopen(() => service.restoreFile(path));
      },
      async copyStatus() {
        return copyStatus(ctx.config, ctx.session);
      },
      async chooseCopyFolder() {
        const result = await dialog.showOpenDialog({
          title: 'Also copy backups to',
          properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
        });
        const folder = pickedPath(result);
        if (folder) {
          await ctx.config.update({ backupCopy: { folder, lastCopyAt: null, lastError: null } });
          ctx.logger.info(`backups will also be copied to ${folder}`);
        }
        return copyStatus(ctx.config, ctx.session);
      },
      async stopCopying() {
        await ctx.config.update({
          backupCopy: { folder: null, lastCopyAt: null, lastError: null },
        });
        return copyStatus(ctx.config, ctx.session);
      },
      async interrupted() {
        return requireBackups().interruptedRestores();
      },
      async removeInterrupted(id) {
        const service = requireBackups();
        await service.removeInterruptedRestore(id);
        return service.interruptedRestores();
      },
    },

    icons: {
      async tables() {
        return ctx.icons.tables();
      },
      async available() {
        return [...ctx.icons.available()];
      },
      async credits() {
        return ctx.icons.credits();
      },
      async reportMiss(kind, name) {
        await ctx.icons.reportMiss(kind, name);
      },
    },

    compendium: {
      async search(query) {
        const index = ctx.session.require().index;
        if (query.contentFor !== undefined) {
          const forId = typeof query.contentFor === 'string' ? query.contentFor : null;
          return index.search({ ...query, ...(await contentScopeFor(forId)) });
        }
        return index.search({
          ...query,
          contentClauses: null,
          campaignSourceId: scopeSourceId(),
          campaignId: ctx.session.openCampaignId(),
          campaignBookKeys: openCampaignBooks(),
        });
      },
      async get(recordId) {
        return ctx.session.require().index.get(recordId);
      },
      async findByKey(kind, key) {
        return ctx.session
          .require()
          .index.findByKey(
            kind,
            key,
            false,
            ctx.session.openCampaignId(),
            openCampaignBooks(),
            ctx.joined.openSharedSourceId(),
          );
      },
      async facets(kind) {
        return ctx.session
          .require()
          .index.facets(kind, scopeSourceId(), ctx.session.openCampaignId());
      },
      async suggest(text, opts) {
        return ctx.session.require().index.suggest(text, {
          ...opts,
          campaignSourceId: scopeSourceId(),
          campaignId: ctx.session.openCampaignId(),
          campaignBookKeys: openCampaignBooks(),
        });
      },
      async searchText(text, opts) {
        return ctx.session.require().index.searchText(text, {
          ...opts,
          campaignSourceId: scopeSourceId(),
          campaignId: ctx.session.openCampaignId(),
          campaignBookKeys: openCampaignBooks(),
        });
      },
    },
  };
}
