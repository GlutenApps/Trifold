import { create } from 'zustand';
import type {
  CampaignBundle,
  CampaignImportReport,
  CampaignSummary,
  NoteFolderContents,
} from '@trifold/api';
import {
  errorMessage,
  type Campaign,
  type CharacterContent,
  type Encounter,
  type Note,
  type NPC,
  type PCCard,
  type Scene,
  type SceneImage,
  type Session,
} from '@trifold/schema';
import { childrenOf, descendantsOf, nextOrder, placeItem } from '@trifold/rules';
import { cancelSave, encounterSlot, flushPendingSaves, sceneSlot } from './pendingSaves';

/** One card's or scene's writes that are still out (see `saveInOrder`). */
interface Lane {
  tail: Promise<unknown>;
  out: number;
  /** The last copy main confirmed. */
  confirmed: unknown;
}
const lanes = new Map<string, Lane>();
const laneKey = (kind: 'pc' | 'npc' | 'scene', id: string) => `${kind}:${id}`;

/**
 * The one owner of the open campaign: `current` is the CampaignBundle (campaign, notes, PCs,
 * NPCs, scenes, encounters) that main loaded from the campaign's folder (DESIGN.md §4.2, §5.2).
 * Every write goes straight to main through the bridge and the store keeps what main returns;
 * the optimistic edits here (note moves and lifts) mirror main's own placement and are replaced
 * by its answer. Features never mutate `current` directly: they call an action, or for
 * autosaved objects (encounters) hand the saved copy back through `putEncounter`. Nothing is
 * persisted from the renderer side; the bundle is in memory only.
 */
interface CampaignState {
  campaigns: CampaignSummary[];
  current: CampaignBundle | null;
  loading: boolean;
  importing: boolean;
  lastImport: CampaignImportReport | null;
  error: string | null;

  load(): Promise<void>;
  /**
   * Imports a campaign XML: the file given, or one asked for when none is. A `new` campaign
   * starts with the Player Character Content picked (ADR 0086).
   */
  importXml(
    mode: 'new' | 'merge',
    characterContent?: CharacterContent,
    file?: string,
  ): Promise<void>;
  /** Saves a note; a new one (no id) lands last among its siblings. */
  saveNote(note: Note): Promise<Note | null>;
  /** Removes a note; a folder's contents move up a level unless `contents` is `delete`. */
  removeNote(noteId: string, contents?: NoteFolderContents): Promise<void>;
  /** Puts a note (or folder) under `parentId` (null for the root) at `index` there. */
  moveNote(noteId: string, parentId: string | null, index: number): Promise<void>;
  /** Saves a quick note into the Quick Notes folder, which main makes when missing (ADR 0018). */
  captureNote(title: string, body: string): Promise<Note | null>;
  /** Saves an NPC; a new one (no id) is created. */
  saveNpc(npc: NPC): Promise<NPC | null>;
  removeNpc(npcId: string): Promise<void>;
  /** Copies an NPC from another campaign into this one (new id, alive, no carried HP). */
  copyNpc(campaignId: string, npcId: string): Promise<NPC | null>;
  /** A named NPC from a compendium creature, with its own copy of the stat block (ADR 0037). */
  npcFromRecord(recordId: string): Promise<NPC | null>;
  saveScene(scene: Scene): Promise<Scene | null>;
  /** Saves a session of the log (ADR 0040); a new one (no id) is started. */
  saveSession(session: Session): Promise<Session | null>;
  removeSession(sessionId: string): Promise<void>;
  /**
   * Re-reads PC cards and NPCs from disk after a fight wrote its HP and deaths back to them
   * (ADR 0012), so the Party and NPCs tabs and the session log see what the fight left.
   */
  refreshCharacters(): Promise<void>;
  saveScenes(scenes: Scene[]): Promise<void>;
  removeScene(sceneId: string): Promise<void>;
  importSceneImage(): Promise<SceneImage | null>;
  create(name: string, characterContent?: CharacterContent): Promise<void>;
  open(campaignId: string): Promise<void>;
  close(): Promise<void>;
  /** Deletes a campaign for good; resolves true when it is gone. */
  remove(campaignId: string): Promise<boolean>;
  /** Duplicate (DESIGN.md §6.3): the copy, or null when it failed (the error is set). */
  duplicate(campaignId: string): Promise<CampaignSummary | null>;
  update(patch: Partial<Campaign>): Promise<void>;
  /** Saves a PC card; a new one (no id) is created. Resolves to the saved card. */
  savePc(pc: PCCard): Promise<PCCard | null>;
  /** Copies a PC card from another campaign into this one (new id, full HP). */
  copyPc(campaignId: string, pcId: string): Promise<PCCard | null>;
  removePc(pcId: string): Promise<void>;
  saveEncounter(encounter: Encounter): Promise<Encounter | null>;
  removeEncounter(encounterId: string): Promise<void>;
  /** Replace one encounter in the bundle without a round trip (after autosaves). */
  putEncounter(encounter: Encounter): void;
  clearError(): void;
  /** A campaign's picture on its Library card: asks for an image (null to take it off). */
  setCover(campaignId: string, remove?: boolean): Promise<void>;
  /** Archives a campaign or brings it back (DESIGN.md §6.3); the list follows. */
  setArchived(campaignId: string, archived: boolean): Promise<void>;
}

/**
 * Creating and duplicating write a whole campaign folder: a second Enter or click while one is
 * on its way would make a second campaign of the same name. One at a time; the extra is dropped.
 */
const making = new Set<string>();
async function once<T>(key: string, run: () => Promise<T>): Promise<T | null> {
  if (making.has(key)) return null;
  making.add(key);
  try {
    return await run();
  } finally {
    making.delete(key);
  }
}

/** The error the last failed `load` put up, so the next good one can take it down. */
let loadError: string | null = null;

export const useCampaignStore = create<CampaignState>((set, get) => {
  const guard = async <T>(task: () => Promise<T>): Promise<T | null> => {
    try {
      return await task();
    } catch (err) {
      set({ error: errorMessage(err) });
      return null;
    }
  };
  /** The id of the open campaign, read before a wait and handed to `stillOpen` after it. */
  const openId = () => get().current?.campaign.id;

  /**
   * The open campaign's bundle, if campaign `id` is still the one open after a wait. An answer
   * that comes back after another campaign was opened belongs to no bundle on screen.
   */
  const stillOpen = (id: string | undefined) => {
    const current = get().current;
    return current && current.campaign.id === id ? current : null;
  };

  /** Puts a saved or copied PC card into the open bundle, sorted by name. */
  const putPc = (pc: PCCard | null) => {
    const current = get().current;
    if (!pc || !current) return;
    const pcs = [...current.pcs.filter((p) => p.id !== pc.id), pc];
    set({ current: { ...current, pcs: pcs.sort((a, b) => a.name.localeCompare(b.name)) } });
  };

  /** Puts a saved or copied NPC into the open bundle, sorted by name. */
  const putNpc = (npc: NPC | null) => {
    const current = get().current;
    if (!npc || !current) return;
    const npcs = [...current.npcs.filter((n) => n.id !== npc.id), npc];
    set({ current: { ...current, npcs: npcs.sort((a, b) => a.name.localeCompare(b.name)) } });
  };

  /** Puts a saved scene into the open bundle. */
  const putScene = (scene: Scene | null) => {
    const current = get().current;
    if (!scene || !current) return;
    set({
      current: { ...current, scenes: [...current.scenes.filter((x) => x.id !== scene.id), scene] },
    });
  };

  /**
   * Saves a card or a scene that is already in the bundle so that changes made in the same
   * moment build on each other. A fight ending, a player's phone and the DM can each change one
   * card within a save's round trip, and each reads the card, changes it and saves it: the copy
   * goes into the bundle at once, so the next change starts from it; writes for one id reach
   * main one at a time, in order; and only the last answer is put back, since an earlier one is
   * already behind what the bundle shows. If the last write fails, the bundle goes back to the
   * last copy main confirmed. Something new has nothing to build on and is saved plainly.
   */
  const saveInOrder = async <T extends { id: string }>(
    kind: 'pc' | 'npc' | 'scene',
    next: T,
    held: () => T | undefined,
    put: (item: T) => void,
    write: (item: T) => Promise<T>,
  ): Promise<T | null> => {
    const id = openId();
    const was = next.id ? held() : undefined;
    if (!was) {
      const saved = await guard(() => write(next));
      if (saved && stillOpen(id)) put(saved);
      return saved;
    }
    const key = laneKey(kind, next.id);
    const lane = lanes.get(key) ?? { tail: Promise.resolve(), out: 0, confirmed: was };
    lanes.set(key, lane);
    // With nothing out, the write goes now; behind another, when that one has answered.
    const run =
      lane.out === 0 ? guard(() => write(next)) : lane.tail.then(() => guard(() => write(next)));
    lane.out += 1;
    put(next);
    lane.tail = run;
    const saved = await run;
    lane.out -= 1;
    if (saved) lane.confirmed = saved;
    if (lane.out === 0) {
      if (lanes.get(key) === lane) lanes.delete(key);
      // Deleted meanwhile, or another campaign is open: nothing to put back.
      if (stillOpen(id) && held()) put(lane.confirmed as T);
    }
    return saved;
  };

  /** Lets a card's or scene's writes that are still out finish, so a delete is the last word. */
  const settled = (kind: 'pc' | 'npc' | 'scene', id: string) => lanes.get(laneKey(kind, id))?.tail;

  const refreshList = async () => set({ campaigns: await window.trifold.campaigns.list() });

  return {
    campaigns: [],
    current: null,
    loading: false,
    importing: false,
    lastImport: null,
    error: null,

    async importXml(mode, characterContent, file) {
      const path = file ?? (await window.trifold.campaigns.chooseXmlFile().catch(() => null));
      if (!path) return;
      set({ importing: true, lastImport: null });
      await guard(async () => {
        // Saves still waiting belong to the campaign open now; write them before it changes.
        await flushPendingSaves();
        try {
          const report = await window.trifold.campaigns.importXml(
            path,
            mode,
            characterContent ? { characterContent } : undefined,
          );
          set({ lastImport: report });
        } finally {
          // Succeeded or not, show what main has open: a failed import as new puts back the
          // campaign open before, or none when even that failed.
          const reread = await Promise.all([
            window.trifold.campaigns.list(),
            window.trifold.campaigns.current(),
          ]).catch(() => null);
          if (reread) set({ campaigns: reread[0], current: reread[1] });
        }
      });
      set({ importing: false });
    },

    saveScene(scene) {
      return saveInOrder(
        'scene',
        scene,
        () => get().current?.scenes.find((x) => x.id === scene.id),
        putScene,
        (s) => window.trifold.scenes.save(s),
      );
    },

    async saveSession(session) {
      const id = openId();
      const saved = await guard(() => window.trifold.sessions.save(session));
      const current = stillOpen(id);
      if (saved && current) {
        const sessions = [...current.sessions.filter((x) => x.id !== saved.id), saved].sort(
          (a, b) => b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id),
        );
        set({ current: { ...current, sessions } });
      }
      return saved;
    },

    async refreshCharacters() {
      const fresh = await guard(() => window.trifold.campaigns.current());
      const current = fresh && stillOpen(fresh.campaign.id);
      if (!fresh || !current) return;
      set({ current: { ...current, pcs: fresh.pcs, npcs: fresh.npcs } });
    },

    async removeSession(sessionId) {
      const id = openId();
      const ok = await guard(async () => {
        await window.trifold.sessions.remove(sessionId);
        return true;
      });
      const current = stillOpen(id);
      if (ok && current) {
        set({
          current: { ...current, sessions: current.sessions.filter((s) => s.id !== sessionId) },
        });
      }
    },

    async saveScenes(scenes) {
      for (const scene of scenes) await get().saveScene(scene);
    },

    async removeScene(sceneId) {
      // A draft edit still waiting would write the scene back.
      cancelSave(sceneSlot(sceneId));
      const id = openId();
      await settled('scene', sceneId);
      await guard(async () => {
        await window.trifold.scenes.remove(sceneId);
        const current = stillOpen(id);
        if (current) {
          // Children move up to the removed folder's parent, as main does on disk.
          const parentId = current.scenes.find((x) => x.id === sceneId)?.parentId ?? null;
          set({
            current: {
              ...current,
              scenes: current.scenes
                .filter((x) => x.id !== sceneId)
                .map((x) => (x.parentId === sceneId ? { ...x, parentId } : x)),
            },
          });
        }
      });
    },

    async importSceneImage() {
      return guard(() => window.trifold.scenes.importImage());
    },

    async saveNote(note) {
      const id = openId();
      const saved = await guard(() => window.trifold.notes.save(note));
      const current = stillOpen(id);
      if (saved && current) {
        const i = current.notes.findIndex((n) => n.id === saved.id);
        const notes =
          i === -1
            ? [...current.notes, saved]
            : current.notes.map((n) => (n.id === saved.id ? saved : n));
        set({ current: { ...current, notes } });
      }
      return saved;
    },

    async captureNote(title, body) {
      const id = openId();
      const saved = await guard(() => window.trifold.notes.capture({ title, body }));
      const current = stillOpen(id);
      if (!saved || !current) return saved?.note ?? null;
      const byId = new Map(current.notes.map((n) => [n.id, n]));
      byId.set(saved.folder.id, saved.folder);
      byId.set(saved.note.id, saved.note);
      set({ current: { ...current, notes: [...byId.values()] } });
      return saved.note;
    },

    async moveNote(noteId, parentId, index) {
      const current = get().current;
      if (!current) return;
      // The same placement main will make, shown at once; the saved list replaces it when main
      // answers, and the old list comes back if the save fails.
      const changed = placeItem(current.notes, noteId, parentId, index);
      if (!changed.length) return;
      const byId = new Map(changed.map((n) => [n.id, n]));
      set({ current: { ...current, notes: current.notes.map((n) => byId.get(n.id) ?? n) } });
      const notes = await guard(() => window.trifold.notes.move(noteId, parentId, index));
      const latest = stillOpen(current.campaign.id);
      if (!latest) return;
      set({ current: { ...latest, notes: notes ?? current.notes } });
    },

    async removeNote(noteId, contents = 'lift') {
      const id = openId();
      await guard(async () => {
        await window.trifold.notes.remove(noteId, contents);
        const current = stillOpen(id);
        if (!current) return;
        const target = current.notes.find((n) => n.id === noteId);
        const gone = new Set([noteId]);
        if (target && contents === 'delete') {
          for (const d of descendantsOf(current.notes, noteId)) gone.add(d.id);
        }
        let notes = current.notes.filter((n) => !gone.has(n.id));
        if (target && contents === 'lift') {
          // Mirror main: the contents land after the folder's own siblings, in their order.
          const parentId = target.parentId ?? null;
          let order = nextOrder(notes, parentId) - 1;
          const lifted = new Map(
            childrenOf(current.notes, noteId).map((child) => [child.id, ++order]),
          );
          notes = notes.map((n) =>
            lifted.has(n.id) ? { ...n, parentId, order: lifted.get(n.id)! } : n,
          );
        }
        set({ current: { ...current, notes } });
      });
    },

    saveNpc(npc) {
      return saveInOrder(
        'npc',
        npc,
        () => get().current?.npcs.find((n) => n.id === npc.id),
        putNpc,
        (n) => window.trifold.npcs.save(n),
      );
    },

    async copyNpc(campaignId, npcId) {
      const id = openId();
      const copied = await guard(() => window.trifold.npcs.copyFrom(campaignId, npcId));
      if (stillOpen(id)) putNpc(copied);
      return copied;
    },

    async npcFromRecord(recordId) {
      const id = openId();
      const made = await guard(() => window.trifold.npcs.fromRecord(recordId));
      if (stillOpen(id)) putNpc(made);
      return made;
    },

    async removeNpc(npcId) {
      const id = openId();
      await settled('npc', npcId);
      await guard(async () => {
        await window.trifold.npcs.remove(npcId);
        const current = stillOpen(id);
        if (current)
          set({ current: { ...current, npcs: current.npcs.filter((n) => n.id !== npcId) } });
      });
    },

    async load() {
      set({ loading: true });
      try {
        const [campaigns, current] = await Promise.all([
          window.trifold.campaigns.list(),
          window.trifold.campaigns.current(),
        ]);
        // A load that works takes back only what a load said: a failed save stays on screen
        // until it is dismissed, however often a panel reloads.
        const stale = loadError !== null && get().error === loadError;
        loadError = null;
        set({ campaigns, current, ...(stale ? { error: null } : {}) });
      } catch (err) {
        loadError = errorMessage(err);
        set({ error: loadError });
      }
      set({ loading: false });
    },

    async create(name, characterContent) {
      await once('create', () =>
        guard(async () => {
          // Saves still waiting belong to the campaign open now; write them before it changes.
          await flushPendingSaves();
          set({
            current: await window.trifold.campaigns.create(
              name,
              characterContent ? { characterContent } : undefined,
            ),
          });
          await refreshList();
        }),
      );
    },

    async open(campaignId) {
      await guard(async () => {
        await flushPendingSaves();
        set({ current: await window.trifold.campaigns.open(campaignId) });
        // Opening moved it to the top of the list (most recently opened first).
        await refreshList();
      });
    },

    async close() {
      await guard(async () => {
        await flushPendingSaves();
        await window.trifold.campaigns.close();
        set({ current: null });
        await refreshList();
      });
    },

    async duplicate(campaignId) {
      const copy = await once(`duplicate:${campaignId}`, () =>
        guard(async () => {
          const copy = await window.trifold.campaigns.duplicate(campaignId);
          await refreshList();
          return copy;
        }),
      );
      return copy ?? null;
    },

    async remove(campaignId) {
      return guard(async () => {
        await window.trifold.campaigns.remove(campaignId);
        if (get().current?.campaign.id === campaignId) set({ current: null });
        await refreshList();
        return true;
      }).then((ok) => ok ?? false);
    },

    async update(patch) {
      const id = openId();
      await guard(async () => {
        const campaign = await window.trifold.campaigns.update(patch);
        const current = stillOpen(id);
        if (current) set({ current: { ...current, campaign } });
      });
    },

    savePc(pc) {
      return saveInOrder(
        'pc',
        pc,
        () => get().current?.pcs.find((p) => p.id === pc.id),
        putPc,
        (p) => window.trifold.pcs.save(p),
      );
    },

    async copyPc(campaignId, pcId) {
      const id = openId();
      const copied = await guard(() => window.trifold.pcs.copyFrom(campaignId, pcId));
      if (stillOpen(id)) putPc(copied);
      return copied;
    },

    async removePc(pcId) {
      const id = openId();
      await settled('pc', pcId);
      await guard(async () => {
        await window.trifold.pcs.remove(pcId);
        const current = stillOpen(id);
        if (current)
          set({ current: { ...current, pcs: current.pcs.filter((p) => p.id !== pcId) } });
      });
    },

    async saveEncounter(encounter) {
      const id = openId();
      const saved = await guard(() => window.trifold.encounters.save(encounter));
      if (saved && stillOpen(id)) get().putEncounter(saved);
      return saved;
    },

    async removeEncounter(encounterId) {
      // A builder edit still waiting would write the encounter back.
      cancelSave(encounterSlot(encounterId));
      const id = openId();
      await guard(async () => {
        await window.trifold.encounters.remove(encounterId);
        const current = stillOpen(id);
        if (current) {
          set({
            current: {
              ...current,
              encounters: current.encounters.filter((e) => e.id !== encounterId),
            },
          });
        }
      });
    },

    putEncounter(encounter) {
      const current = get().current;
      if (!current) return;
      const others = current.encounters.filter((e) => e.id !== encounter.id);
      set({
        current: {
          ...current,
          encounters: [encounter, ...others].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
        },
      });
    },

    clearError() {
      set({ error: null });
    },

    async setArchived(campaignId, archived) {
      await guard(async () => {
        await window.trifold.campaigns.setArchived(campaignId, archived);
        await refreshList();
      });
    },

    async setCover(campaignId, remove = false) {
      await guard(async () => {
        let cover: string | null = null;
        if (remove) await window.trifold.art.removeCampaignCover(campaignId);
        else {
          cover = await window.trifold.art.setCampaignCover(campaignId);
          if (!cover) return;
        }
        const current = get().current;
        if (current?.campaign.id === campaignId) {
          const { cover: _old, ...campaign } = current.campaign;
          set({ current: { ...current, campaign: cover ? { ...campaign, cover } : campaign } });
        }
        await refreshList();
      });
    },
  };
});
