import type { LibraryInfo } from '@trifold/api';
import { errorMessage } from '@trifold/schema';
import { useAppStore } from './appStore';
import { useCampaignStore } from './campaignStore';
import { useCharacterStore } from './characterStore';
import { useJoinedStore } from './joinedStore';
import { endLive } from './live';
import { useMusicStore } from './musicStore';
import { useNoteTemplateStore } from './noteTemplateStore';
import { usePresenterStore } from './presenterStore';
import { cancelSave, flushPendingSaves } from './pendingSaves';
import { usePhoneAudioStore } from './phoneAudioStore';
import { SHELL_SLOT, useShellStore } from './shellStore';
import { useSourcesStore } from './sourcesStore';

/**
 * The Library under the renderer changing: another one opened (Settings › Library) or a backup
 * restored over the open one. Main closes its session and opens a new one with no campaign
 * open, so everything the stores read from the last session is stale. The two entry points
 * here are the only way to switch; a restore calls `reloadForLibrary` itself once main is done.
 */

/**
 * Reads the Library again into every store that holds a copy of it. The shell goes first: the
 * campaign closing below makes it save, and by then it must hold this Library's layouts and no
 * loaded console, or the last Library's console would be written into this one's settings.
 */
export async function reloadForLibrary(library: LibraryInfo): Promise<void> {
  // The TV and phones were showing the last Library's campaign: the table is no longer live.
  if (usePresenterStore.getState().state.live) await endLive();
  useShellStore.getState().rehydrate(library.ok ? library.path : null, library.settings?.workspace);
  useJoinedStore.setState({ current: null, notes: [], pins: [], sharedRecords: 0 });
  // Close the campaign here before asking main: if main still has it open (a restore that was
  // refused before it touched anything), loading it below opens its console again in step.
  // The fight and what the TV showed go with it (combatStore, presenterStore).
  useCampaignStore.setState({ current: null });
  await Promise.all([
    useCampaignStore.getState().load(),
    useJoinedStore.getState().load(),
    useCharacterStore.getState().load(),
    useMusicStore.getState().load(),
    usePhoneAudioStore.getState().load(),
    useSourcesStore.getState().load(),
    useNoteTemplateStore.getState().load(),
  ]);
  // With no Library open there is nowhere for the shell to save to.
  if (!library.ok) cancelSave(SHELL_SLOT);
}

/** Switches to the Library at `path`. A failure shows in the app's banner. */
export async function openLibrary(path: string): Promise<void> {
  try {
    // Saves still waiting belong to the Library open now; write them before it changes.
    await flushPendingSaves();
    const library = await window.trifold.library.open(path);
    useAppStore.getState().setLibrary(library);
    await reloadForLibrary(library);
  } catch (err) {
    useAppStore.setState({ error: errorMessage(err) });
  }
}

/** Asks for a folder and switches to the Library in it. */
export async function chooseLibrary(): Promise<void> {
  try {
    const path = await window.trifold.library.chooseFolder();
    if (path) await openLibrary(path);
  } catch (err) {
    useAppStore.setState({ error: errorMessage(err) });
  }
}
