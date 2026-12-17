import { app, dialog } from 'electron';
import { pickedPath, safeFileName } from './dialogs';
import type { TrifoldApi } from '@trifold/api';
import { CampaignEntities } from './campaign/entities';
import { importSceneImage } from './campaign/images';
import { importNotePicture } from './campaign/pictures';
import { sweepUnusedMedia, sweptLine } from './campaign/unusedMedia';
import { importCampaignXml } from './campaign/importCampaign';
import { syncIndex } from './index/sync';
import { CAMPAIGN_SCHEMA_VERSION, CharacterContent, nowIso } from '@trifold/schema';
import { compareRecent, refOf } from '@trifold/rules';
import { bringStatBlock, ownStatBlock, shareUsedSources } from './sources/campaignScope';
import type { LibrarySession } from './library/session';
import { errorMessage, type Logger } from './log';
import { exportPlayerPack } from './table/exportPack';
import { PLAYER_PACK_EXTENSION } from './table/playerPack';

/**
 * Campaign, PC card, encounter, note, NPC, scene, counter, timer and pinned-roll namespaces, backed by `CampaignRepository`,
 * `CampaignEntities`, `CampaignPackager` and the campaign XML importer.
 */
export function createCampaignApi(
  session: LibrarySession,
  logger: Logger,
  /** A source changed (`sourcesChanged` in `sources/apiHelpers.ts`). */
  sourcesChanged: () => void,
  /** A campaign's folder was removed or written anew: its messages are read again. */
  forgetMessages: (campaignId: string) => void = () => undefined,
): Pick<
  TrifoldApi,
  | 'campaigns'
  | 'pcs'
  | 'encounters'
  | 'notes'
  | 'npcs'
  | 'scenes'
  | 'counters'
  | 'timers'
  | 'pinnedRolls'
  | 'sessions'
> {
  const repo = () => {
    return session.requireCampaigns();
  };
  const entities = () => new CampaignEntities(repo());
  const packager = () => session.packager();
  /**
   * Writes the Player Character Content the GM picked when starting a campaign (ADR 0086) to the
   * campaign's file; nothing when none was given.
   */
  const startWith = async (slug: string, options: { characterContent?: unknown } | undefined) => {
    if (!options?.characterContent) return;
    const characterContent = CharacterContent.parse(options.characterContent);
    await repo().updateCampaignOf(slug, (c) => ({ settings: { ...c.settings, characterContent } }));
  };
  /** Brings the index in line with the files: campaign creatures come and go with campaigns. */
  const resync = async () => {
    const { store, catalog, index } = session.require();
    await syncIndex(index, catalog, store, logger);
  };
  /** When each campaign was last opened (library.json), so the lists can put recent ones first. */
  const openedAt = () => session.requireStore().getSettings().campaignOpenedAt;
  /** Records an open, or forgets a deleted campaign. Never fails the action it follows. */
  const setOpenedAt = async (campaignId: string, at: string | null) => {
    try {
      await session.requireStore().updateSettings((s) => {
        const next = { ...s.campaignOpenedAt };
        if (at) next[campaignId] = at;
        else delete next[campaignId];
        return { campaignOpenedAt: next };
      });
    } catch (err) {
      logger.warn(`Could not record when campaign ${campaignId} was opened: ${errorMessage(err)}`);
    }
  };
  /** Campaigns swept this run: once each is enough, the files that went stay gone. */
  const swept = new Set<string>();
  /**
   * Removes the pictures nothing in a campaign names (ADR 0100), in the background: opening
   * never waits for it, and a failure only goes to the log.
   */
  const sweepOnce = (slug: string, campaignId: string) => {
    if (swept.has(campaignId)) return;
    swept.add(campaignId);
    const store = session.requireStore();
    void sweepUnusedMedia(store, slug)
      .then((result) => {
        if (result.removed.length) {
          logger.info(`campaign ${slug}: removed ${sweptLine(result)}`);
        }
      })
      .catch((err: unknown) =>
        logger.warn(`campaign ${slug}: unused pictures not removed: ${errorMessage(err)}`),
      );
  };
  return {
    campaigns: {
      // Most recently opened first (`compareRecent`); a campaign never opened by when it changed.
      async list() {
        const opened = openedAt();
        return (await repo().list())
          .map((c) => ({ ...c, openedAt: opened[c.id] ?? null }))
          .sort((a, b) =>
            compareRecent(
              { name: a.name, openedAt: a.openedAt, fallbackAt: a.updatedAt },
              { name: b.name, openedAt: b.openedAt, fallbackAt: b.updatedAt },
            ),
          );
      },
      async create(name, options) {
        const bundle = await repo().create(name);
        if (!options?.characterContent) return bundle;
        await startWith(bundle.campaign.slug, options);
        return repo().bundle();
      },
      async open(campaignId) {
        const bundle = await repo().open(campaignId);
        await setOpenedAt(campaignId, nowIso());
        sweepOnce(bundle.campaign.slug, campaignId);
        return bundle;
      },
      // Only the campaign opened in this run: every launch starts on the Library (ADR 0079).
      async current() {
        const campaigns = session.campaigns;
        return campaigns?.current ? campaigns.bundle() : null;
      },
      async bundles() {
        const out = [];
        for (const summary of await repo().list()) {
          try {
            out.push(await repo().bundleOf(summary.slug));
          } catch (err) {
            logger.warn(`Search skipped campaign ${summary.slug}: ${errorMessage(err)}`);
          }
        }
        return out;
      },
      async close() {
        await repo().close();
      },
      async update(patch) {
        return repo().updateCampaign(patch);
      },
      async remove(campaignId) {
        await repo().remove(campaignId);
        forgetMessages(campaignId);
        await setOpenedAt(campaignId, null);
        // Its creatures (ADR 0035) leave the index with it.
        await resync();
      },
      async chooseXmlFile() {
        const result = await dialog.showOpenDialog({
          title: 'Import a Game Master campaign XML file',
          properties: ['openFile'],
          filters: [
            { name: 'Game Master campaign XML', extensions: ['xml'] },
            { name: 'All files', extensions: ['*'] },
          ],
        });
        return pickedPath(result);
      },
      async importXml(path, mode, options) {
        const { store, sources, index } = session.require();
        const report = await importCampaignXml(
          { store, sources, index, campaigns: repo(), logger },
          path,
          mode,
        );
        // The file's inline stat blocks came in as a source of their own.
        sourcesChanged();
        if (mode === 'new') await startWith(await repo().slugFor(report.campaignId), options);
        return report;
      },
      async exportPreview(campaignId, options) {
        return packager().preview(campaignId, options);
      },
      async exportTo(campaignId, options) {
        const slug = await repo().slugFor(campaignId);
        const { campaign } = await repo().bundleOf(slug);
        const result = await dialog.showSaveDialog({
          title: 'Export campaign',
          // Characters Windows refuses in a file name.
          defaultPath: `${safeFileName(campaign.name)}.trifold-campaign`,
          filters: [{ name: 'Trifold campaign', extensions: ['trifold-campaign'] }],
        });
        if (result.canceled || !result.filePath) return null;
        await packager().exportTo(campaignId, options, result.filePath);
        return result.filePath;
      },
      async exportForPlayers(options) {
        const { campaign } = await repo().bundle();
        const result = await dialog.showSaveDialog({
          title: 'Export for players',
          defaultPath: `${safeFileName(campaign.name)} (players).${PLAYER_PACK_EXTENSION}`,
          filters: [{ name: 'Trifold player pack', extensions: [PLAYER_PACK_EXTENSION] }],
        });
        if (result.canceled || !result.filePath) return null;
        const { records } = await exportPlayerPack(
          session,
          options,
          result.filePath,
          app.getVersion(),
        );
        logger.info(`campaign ${campaign.id}: player pack written, ${records} records`);
        return { path: result.filePath, records };
      },
      async choosePackage() {
        const result = await dialog.showOpenDialog({
          title: 'Import a campaign',
          properties: ['openFile'],
          filters: [{ name: 'Trifold campaign', extensions: ['trifold-campaign'] }],
        });
        const path = pickedPath(result);
        return path ? packager().inspect(path) : null;
      },
      async importPackage(path, mode, options) {
        const imported = await packager().importFrom(path, mode);
        forgetMessages(imported.campaign.id);
        await startWith(imported.campaign.slug, options);
        // Limited sources it uses show in it too (ADR 0036).
        const { store, sources, index } = session.require();
        await shareUsedSources({ store, sources, index, logger }, imported.campaign);
        // New homebrew, and the campaign's own creatures (ADR 0035); cheap when nothing changed.
        await resync();
        return imported;
      },
      async setArchived(campaignId, archived) {
        const campaigns = repo();
        await campaigns.updateCampaignOf(await campaigns.slugFor(campaignId), () => ({
          archived: archived || undefined,
        }));
      },
      async duplicate(campaignId) {
        const copy = await packager().duplicate(campaignId);
        const { store, sources, index } = session.require();
        await shareUsedSources({ store, sources, index, logger }, copy.campaign);
        // The copy's own creatures (ADR 0035) are indexed under its folder's source.
        await resync();
        return copy.campaign;
      },
      async sample() {
        return session.sample.status(session.require().store, packager());
      },
      async addSample() {
        const added = await session.sample.add(session.require().store, packager());
        forgetMessages(added.campaign.id);
        await resync();
        return added;
      },
    },
    pcs: {
      async save(pc) {
        return repo().savePc(pc);
      },
      async remove(pcId) {
        await repo().removePc(pcId);
      },
      async copyFrom(campaignId, pcId) {
        return repo().copyPcFrom(campaignId, pcId);
      },
    },
    encounters: {
      async save(encounter) {
        return repo().saveEncounter(encounter);
      },
      async remove(encounterId) {
        await repo().removeEncounter(encounterId);
      },
      async saveState(encounterId, state) {
        return repo().saveCombatState(encounterId, state);
      },
      async finish(encounterId, result) {
        return repo().finishEncounter(encounterId, result);
      },
    },
    notes: {
      async save(note) {
        return entities().saveNote(note);
      },
      async remove(id, contents) {
        await entities().removeNote(id, contents);
      },
      async move(noteId, parentId, index) {
        return entities().moveNote(noteId, parentId, index);
      },
      async capture(input) {
        return entities().captureNote(input);
      },
      async addPicture(input) {
        const slug = repo().current;
        if (!slug) throw new Error('Open a campaign first');
        let source: { path: string } | { bytes: Uint8Array; name?: string };
        if (input) source = input;
        else {
          const result = await dialog.showOpenDialog({
            title: 'Insert a picture',
            properties: ['openFile'],
            filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg'] }],
          });
          const path = pickedPath(result);
          if (!path) return null;
          source = { path };
        }
        const { bytes: _bytes, ...picture } = await importNotePicture(
          session.require().store,
          slug,
          source,
        );
        return picture;
      },
    },
    npcs: {
      async save(npc) {
        return entities().saveNpc(npc);
      },
      async remove(id) {
        await entities().removeNpc(id);
      },
      async copyFrom(campaignId, npcId) {
        const copied = await entities().copyNpcFrom(campaignId, npcId);
        // A stat block this campaign cannot see comes along as one of its creatures (ADR 0036).
        const view = session.openCampaignView();
        const creatures = view ? await session.creaturesFor(view.sourceId) : null;
        if (!view || !creatures) return copied;
        const { index, catalog } = session.require();
        const { value, copied: added } = await bringStatBlock(copied, {
          index,
          sourceOf: async (id) => (await catalog.list()).find((s) => s.id === id) ?? null,
          creatures,
          view,
        });
        if (value === copied) return copied;
        const saved = await entities().saveNpc(value);
        if (added) await resync();
        return saved;
      },
      async fromRecord(recordId) {
        const { index } = session.require();
        const record = index.get(recordId);
        if (!record || record.kind !== 'monster') {
          throw new Error('Only a creature from the compendium can become an NPC');
        }
        const view = session.openCampaignView();
        const creatures = view ? await session.creaturesFor(view.sourceId) : null;
        if (!creatures) throw new Error('Open a campaign first');
        const own = await ownStatBlock(record, creatures);
        const npc = await entities().saveNpc({
          schemaVersion: CAMPAIGN_SCHEMA_VERSION,
          id: '',
          name: own.displayName,
          role: '',
          location: '',
          notes: '',
          isAlive: true,
          recordRef: refOf(own),
          createdAt: '',
          updatedAt: '',
        });
        if (own !== record) await resync();
        return npc;
      },
    },
    counters: {
      async save(counter) {
        return entities().saveCounter(counter);
      },
      async remove(id) {
        await entities().removeCounter(id);
      },
      async move(counterId, index) {
        return entities().moveCounter(counterId, index);
      },
    },
    timers: {
      async save(timer) {
        return entities().saveTimer(timer);
      },
      async remove(id) {
        await entities().removeTimer(id);
      },
      async move(timerId, index) {
        return entities().moveTimer(timerId, index);
      },
    },
    pinnedRolls: {
      async save(pin) {
        return entities().savePinnedRoll(pin);
      },
      async remove(id) {
        await entities().removePinnedRoll(id);
      },
    },
    sessions: {
      async save(input) {
        return entities().saveSession(input);
      },
      async remove(id) {
        await entities().removeSession(id);
      },
    },
    scenes: {
      async save(scene) {
        return entities().saveScene(scene);
      },
      async remove(id) {
        await entities().removeScene(id);
      },
      async importImage() {
        const slug = repo().current;
        if (!slug) throw new Error('Open a campaign first');
        const result = await dialog.showOpenDialog({
          title: 'Choose a scene image',
          properties: ['openFile'],
          filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }],
        });
        const path = pickedPath(result);
        if (!path) return null;
        const { store } = session.require();
        return importSceneImage(store, slug, path);
      },
    },
  };
}
