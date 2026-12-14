/**
 * The console's global hotkeys: the ones that work wherever the GM or a player is in the app,
 * registered once by AppShell through the one registry (`hotkeys.ts`). Each says for itself when
 * it acts: only for the GM, only while the console (not the Library) is showing, or always.
 */
import { comboOf, layoutCombo, registerHotkey } from '../../hotkeys';
import { toggleLive } from '../../stores/live';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { useMusicStore } from '../../stores/musicStore';
import { useMessagesStore } from '../../stores/messagesStore';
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
      combo: comboOf('presenter.blackout'),
      description: 'Toggle blackout on the TV',
      run: gm(() => usePresenterStore.getState().toggleBlackout()),
    }),
    registerHotkey({
      id: 'presenter.clearScene',
      combo: comboOf('presenter.clearScene'),
      description: 'Clear the active scene',
      run: gm(() => usePresenterStore.getState().clearScene()),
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
      id: 'scene.selectPrevious',
      combo: comboOf('scene.selectPrevious'),
      description: 'Select the previous scene on the TV tab (does not set it active)',
      run: gm(inConsole(() => stepScene(-1))),
    }),
    registerHotkey({
      id: 'scene.selectNext',
      combo: comboOf('scene.selectNext'),
      description: 'Select the next scene on the TV tab (does not set it active)',
      run: gm(inConsole(() => stepScene(1))),
    }),
    registerHotkey({
      id: 'nav.campaign',
      combo: comboOf('nav.campaign'),
      description: 'Campaign: party, NPCs, notes and sessions',
      // Beside a fight, as Compendium opens: in the group not holding Encounters.
      run: gm(inConsole(() => shell().openMajor('campaign', { avoid: 'encounters' }))),
    }),
    registerHotkey({
      id: 'nav.encounters',
      combo: comboOf('nav.encounters'),
      description: 'Encounters: build a fight, or run the one in progress',
      // Beside the map: in the group not holding the VTT tab.
      run: gm(inConsole(() => shell().openMajor('encounters', { avoid: 'map' }))),
    }),
    registerHotkey({
      id: 'nav.compendium',
      combo: comboOf('nav.compendium'),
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
      id: 'timers.open',
      combo: comboOf('timers.open'),
      description: 'Timers: open the tool and focus the first timer',
      run: () => {
        if (shell().space === 'console' && shell().role === 'gm') {
          useTimersStore.getState().summon();
        }
      },
    }),
    registerHotkey({
      id: 'messages.open',
      combo: comboOf('messages.open'),
      description: 'Messages: open the tool and focus what is open',
      // Both consoles have Messages (ADR 0103).
      run: () => {
        if (shell().space === 'console') useMessagesStore.getState().summon();
      },
    }),
    registerHotkey({
      id: 'counters.open',
      combo: comboOf('counters.open'),
      description: 'Counters: open the tool and focus the first counter',
      run: () => {
        if (shell().space === 'console' && shell().role === 'gm') {
          useCountersStore.getState().summon();
        }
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
      id: 'music.next',
      combo: comboOf('music.next'),
      description: 'Next track',
      run: gm(() => void useMusicStore.getState().next()),
    }),
    registerHotkey({
      id: 'music.previous',
      combo: comboOf('music.previous'),
      description: 'Previous track',
      run: gm(() => void useMusicStore.getState().previous()),
    }),
    registerHotkey({
      id: 'music.loop',
      combo: comboOf('music.loop'),
      description: 'Cycle music loop: off, playlist, track',
      run: gm(() => void useMusicStore.getState().cycleLoop()),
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
      id: 'tool.music',
      combo: comboOf('tool.music'),
      description: 'Music: transport, playlists, tracks',
      run: gm(inConsole(() => shell().openTool('music'))),
    }),
    registerHotkey({
      id: 'tool.tv',
      combo: comboOf('tool.tv'),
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
    registerHotkey({
      id: 'stage.maximize',
      combo: comboOf('stage.maximize'),
      description: 'Maximize or restore the focused stage group',
      run: () => {
        if (shell().space === 'console') shell().toggleMaximize();
      },
    }),
    ...Array.from({ length: 9 }, (_, i) =>
      registerHotkey({
        id: `layout.${i + 1}`,
        combo: layoutCombo(i),
        description: `Apply layout ${i + 1}`,
        run: () => shell().applyLayout(i),
      }),
    ),
  ];
  return () => cleanups.forEach((off) => off());
}
