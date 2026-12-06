/**
 * The console's global hotkeys: the ones that work wherever the GM or a player is in the app,
 * registered once by AppShell through the one registry (`hotkeys.ts`). Each says for itself when
 * it acts: only for the GM, only while the console (not the Library) is showing, or always.
 */
import { registerHotkey } from '../../hotkeys';
import { toggleLive } from '../../stores/live';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { useMusicStore } from '../../stores/musicStore';
import { usePresenterStore } from '../../stores/presenterStore';
import { useSceneStore } from '../../stores/sceneStore';
import { useCountersStore } from '../../stores/countersStore';
import { useTimersStore } from '../../stores/timersStore';
import { useQuickNotesStore } from '../../stores/quickNotesStore';
import { useSearchStore } from '../../stores/searchStore';
import { useShellStore } from '../../stores/shellStore';
import { showableAt } from '../presenter/sceneTree';

/** Selects the previous or next showable scene (from the selected one, else the live one). */
function stepScene(step: 1 | -1): void {
  const scenes = useCampaignStore.getState().current?.scenes ?? [];
  const sceneState = useSceneStore.getState();
  const fromId = sceneState.selectedId ?? usePresenterStore.getState().state.scene?.id ?? null;
  const from = scenes.find((s) => s.id === fromId) ?? null;
  const target = showableAt(scenes, from, step);
  if (!target) return;
  sceneState.select(target.id);
  useShellStore.getState().openMajor('map', { avoid: 'encounters' });
}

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
      combo: 'Ctrl+Shift+B',
      description: 'Toggle blackout on the TV',
      run: gm(() => usePresenterStore.getState().toggleBlackout()),
    }),
    registerHotkey({
      id: 'presenter.clearScene',
      combo: 'Ctrl+Shift+X',
      description: 'Clear the active scene',
      run: gm(() => usePresenterStore.getState().clearScene()),
    }),
    registerHotkey({
      id: 'presenter.undo',
      combo: 'Ctrl+Shift+Z',
      description: 'Undo the last scene change',
      run: gm(() => usePresenterStore.getState().undo()),
    }),
    registerHotkey({
      id: 'player.toggle',
      combo: 'Ctrl+Shift+P',
      description: 'Go live, or end it',
      run: gm(() => void toggleLive()),
    }),
    registerHotkey({
      id: 'scene.selectPrevious',
      combo: 'Ctrl+Alt+ArrowUp',
      description: 'Select the previous scene on the TV tab (does not set it active)',
      run: gm(inConsole(() => stepScene(-1))),
    }),
    registerHotkey({
      id: 'scene.selectNext',
      combo: 'Ctrl+Alt+ArrowDown',
      description: 'Select the next scene on the TV tab (does not set it active)',
      run: gm(inConsole(() => stepScene(1))),
    }),
    registerHotkey({
      id: 'nav.compendium',
      combo: 'Ctrl+K',
      description: 'Jump to the compendium search',
      run: () => {
        if (shell().space !== 'console') return;
        shell().openMajor('compendium', { avoid: 'encounters' });
        window.setTimeout(() => {
          document
            .querySelector<HTMLInputElement>(
              '[data-major="compendium"]:not([hidden]) .compendium input[type="text"]',
            )
            ?.focus();
        }, 0);
      },
    }),
    registerHotkey({
      id: 'nav.search',
      combo: 'Ctrl+F',
      description: 'Search the campaign and compendium; in the Library, every campaign',
      run: () => {
        if (shell().space === 'console' || useCampaignStore.getState().campaigns.length > 0) {
          useSearchStore.getState().summon();
        }
      },
    }),
    registerHotkey({
      id: 'quickNotes.open',
      combo: 'Ctrl+N',
      description: 'Quick note: jot something down without leaving your place',
      // Both consoles have Quick notes; a player's are their own.
      run: () => {
        if (shell().space === 'console') useQuickNotesStore.getState().summon();
      },
    }),
    registerHotkey({
      id: 'timers.open',
      combo: 'Ctrl+Alt+T',
      description: 'Timers: open the tool and focus the first timer',
      run: () => {
        if (shell().space === 'console' && shell().role === 'gm') {
          useTimersStore.getState().summon();
        }
      },
    }),
    registerHotkey({
      id: 'counters.open',
      combo: 'Ctrl+Alt+C',
      description: 'Counters: open the tool and focus the first counter',
      run: () => {
        if (shell().space === 'console' && shell().role === 'gm') {
          useCountersStore.getState().summon();
        }
      },
    }),
    registerHotkey({
      id: 'combat.next',
      combo: 'N',
      description: 'Next turn',
      run: () => {
        const combat = useCombatStore.getState();
        if (combat.state && combat.state.turnIndex >= 0) combat.next();
      },
    }),
    registerHotkey({
      id: 'combat.previous',
      combo: 'P',
      description: 'Previous turn',
      run: () => {
        const combat = useCombatStore.getState();
        if (combat.state && combat.state.turnIndex >= 0) combat.previous();
      },
    }),
    registerHotkey({
      id: 'music.playPause',
      combo: 'Ctrl+Alt+P',
      description: 'Play or pause music',
      run: gm(() => void useMusicStore.getState().togglePlay()),
    }),
    registerHotkey({
      id: 'music.next',
      combo: 'Ctrl+Alt+ArrowRight',
      description: 'Next track',
      run: gm(() => void useMusicStore.getState().next()),
    }),
    registerHotkey({
      id: 'music.previous',
      combo: 'Ctrl+Alt+ArrowLeft',
      description: 'Previous track',
      run: gm(() => void useMusicStore.getState().previous()),
    }),
    registerHotkey({
      id: 'music.loop',
      combo: 'Ctrl+Alt+L',
      description: 'Cycle music loop: off, playlist, track',
      run: gm(() => void useMusicStore.getState().cycleLoop()),
    }),
    registerHotkey({
      id: 'music.panic',
      combo: 'Ctrl+Alt+M',
      description: 'Panic mute all audio',
      run: gm(() => useMusicStore.getState().toggleMuted()),
    }),
    registerHotkey({
      id: 'tool.dice',
      combo: 'Ctrl+D',
      description: 'Dice',
      run: () => shell().togglePop('dice'),
    }),
    registerHotkey({
      id: 'tool.music',
      combo: 'Ctrl+M',
      description: 'Music: transport, playlists, tracks',
      run: gm(inConsole(() => shell().openTool('music'))),
    }),
    registerHotkey({
      id: 'tool.tv',
      combo: 'Ctrl+T',
      description: 'VTT: the scene on the TV',
      // The same key brings each console's own VTT tab forward.
      run: inConsole(() =>
        shell().role === 'player'
          ? shell().openMajor('table')
          : shell().openMajor('map', { avoid: 'encounters' }),
      ),
    }),
    registerHotkey({
      id: 'tool.keys',
      combo: 'Ctrl+/',
      description: 'Hotkey sheet',
      run: () => shell().togglePop('hotkeys'),
    }),
    registerHotkey({
      id: 'flyout.close',
      combo: 'Escape',
      description: 'Close the open pop-up or flyout',
      run: () => {
        if (shell().pop) shell().closePop();
        else shell().closeFlyout();
      },
    }),
    registerHotkey({
      id: 'nav.settings',
      combo: 'Ctrl+,',
      description: 'Settings, in the Library',
      run: () => shell().enterLibrary('settings'),
    }),
    registerHotkey({
      id: 'stage.maximize',
      combo: 'Ctrl+Shift+M',
      description: 'Maximize or restore the focused stage group',
      run: () => {
        if (shell().space === 'console') shell().toggleMaximize();
      },
    }),
    ...Array.from({ length: 9 }, (_, i) =>
      registerHotkey({
        id: `layout.${i + 1}`,
        combo: `Ctrl+${i + 1}`,
        description: `Apply layout ${i + 1}`,
        run: () => shell().applyLayout(i),
      }),
    ),
  ];
  return () => cleanups.forEach((off) => off());
}
