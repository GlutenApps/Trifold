/**
 * The console's global hotkeys: the ones that work wherever the GM or a player is in the app,
 * registered once by AppShell through the one registry (`hotkeys.ts`). Each says for itself when
 * it acts: only for the GM, only while the console (not the Library) is showing, or always.
 */
import { comboOf, registerHotkey } from '../../hotkeys';
import { toggleLive } from '../../stores/live';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { useMusicStore } from '../../stores/musicStore';
import { usePresenterStore } from '../../stores/presenterStore';
import { useQuickNotesStore } from '../../stores/quickNotesStore';
import { useSearchStore } from '../../stores/searchStore';
import { useShellStore } from '../../stores/shellStore';

/**
 * Registers every global hotkey; the registry keeps the order they are given in. Returns the
 * function that takes them all out again.
 */
export function registerGlobalHotkeys(): () => void {
  const shell = () => useShellStore.getState();
  /**
   * A hotkey that is the GM's alone: it does nothing in a player console, where there is no TV,
   * fight, music or scene list to act on (docs/PLAYER-MODE.md, "Layouts").
   */
  const gm =
    (run: () => void): (() => void) =>
    () => {
      if (shell().role === 'gm') run();
    };
  /**
   * A hotkey that changes the console itself (a tab brought forward, a dock tool opened): it
   * does nothing while the Library is showing, where the change would be made unseen.
   */
  const inConsole =
    (run: () => void): (() => void) =>
    () => {
      if (shell().space === 'console') run();
    };
  const cleanups = [
    registerHotkey({
      id: 'presenter.blackout',
      combo: comboOf('presenter.blackout'),
      description: 'Toggle blackout on the TV',
      run: gm(() => usePresenterStore.getState().toggleBlackout()),
    }),
    registerHotkey({
      id: 'presenter.undo',
      combo: comboOf('presenter.undo'),
      description: 'Undo the last scene change',
      run: gm(() => usePresenterStore.getState().undo()),
    }),
    registerHotkey({
      id: 'player.toggle',
      combo: comboOf('player.toggle'),
      description: 'Go live, or end it',
      run: gm(() => void toggleLive()),
    }),
    registerHotkey({
      id: 'nav.search',
      combo: comboOf('nav.search'),
      description: 'Search the campaign and compendium; in the Library, every campaign',
      run: () => {
        if (shell().space === 'console' || useCampaignStore.getState().campaigns.length > 0) {
          useSearchStore.getState().summon();
        }
      },
    }),
    registerHotkey({
      id: 'quickNotes.open',
      combo: comboOf('quickNotes.open'),
      description: 'Quick note: jot something down without leaving your place',
      // Both consoles have Quick notes; a player's are their own.
      run: () => {
        if (shell().space === 'console') useQuickNotesStore.getState().summon();
      },
    }),
    registerHotkey({
      id: 'combat.next',
      combo: comboOf('combat.next'),
      description: 'Next turn',
      run: inConsole(() => {
        const combat = useCombatStore.getState();
        if (combat.state && combat.state.turnIndex >= 0) combat.next();
      }),
    }),
    registerHotkey({
      id: 'combat.previous',
      combo: comboOf('combat.previous'),
      description: 'Previous turn',
      run: inConsole(() => {
        const combat = useCombatStore.getState();
        if (combat.state && combat.state.turnIndex >= 0) combat.previous();
      }),
    }),
    registerHotkey({
      id: 'music.playPause',
      combo: comboOf('music.playPause'),
      description: 'Play or pause music',
      run: gm(() => void useMusicStore.getState().togglePlay()),
    }),
    registerHotkey({
      id: 'music.panic',
      combo: comboOf('music.panic'),
      description: 'Panic mute all audio',
      run: gm(() => useMusicStore.getState().toggleMuted()),
    }),
    registerHotkey({
      id: 'tool.dice',
      combo: comboOf('tool.dice'),
      description: 'Dice',
      run: () => shell().togglePop('dice'),
    }),
    registerHotkey({
      id: 'tool.keys',
      combo: comboOf('tool.keys'),
      description: 'Hotkey sheet',
      // The sheet lists the GM's keys; a player console leaves its button out for now (TopBar).
      run: () => {
        if (shell().space === 'console' && shell().role === 'player') return;
        shell().togglePop('hotkeys');
      },
    }),
    registerHotkey({
      id: 'flyout.close',
      combo: comboOf('flyout.close'),
      description: 'Close the open pop-up or flyout',
      run: () => {
        if (shell().pop) shell().closePop();
        else shell().closeFlyout();
      },
    }),
    registerHotkey({
      id: 'nav.settings',
      combo: comboOf('nav.settings'),
      description: 'Settings, in the Library',
      run: () => shell().enterLibrary('settings'),
    }),
  ];
  return () => cleanups.forEach((off) => off());
}
