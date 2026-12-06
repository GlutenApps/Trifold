/**
 * The console root (ADR 0004): top bar, then the Library or the console's stage and dock, then
 * the live strip, with the flyout, pop-ups and the close-campaign prompt over it. It is also
 * where the app is wired together: Library load and shell hydration, campaign lifecycle, music
 * settings, player framing, the combat-to-TV mirror, main's events, and the global hotkeys.
 * Nothing here renders a feature; it only puts them in their homes.
 */
import { useEffect } from 'react';
import { tvCounters, tvTimer } from '@trifold/rules';
import { handleKeydown, installHotkeys, registerHotkey } from '../../hotkeys';
import { installSessionLog } from '../campaign/sessionLog';
import { useArtStore } from '../../stores/artStore';
import { useAppStore } from '../../stores/appStore';
import { toggleLive } from '../../stores/live';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { useMusicStore } from '../../stores/musicStore';
import { usePhoneAudioStore } from '../../stores/phoneAudioStore';
import { usePresenterStore } from '../../stores/presenterStore';
import { useSceneStore } from '../../stores/sceneStore';
import { useCountersStore } from '../../stores/countersStore';
import { useTimersStore } from '../../stores/timersStore';
import { useQuickNotesStore } from '../../stores/quickNotesStore';
import { useSearchStore } from '../../stores/searchStore';
import { useShellStore } from '../../stores/shellStore';
import { useJoinedStore } from '../../stores/joinedStore';
import { PlayerStrip } from '../joined/PlayerStrip';
import { PlayerTableProvider } from '../joined/PlayerTable';
import { installTableSync } from '../../stores/tableStore';
import { LibraryView } from '../library/LibraryView';
import { useBackupEvents } from '../settings/useBackupEvents';
import { useUpdateEvents } from '../settings/Updates';
import { summarizeCombat } from '../presenter/combatSummary';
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
import { CloseCampaignPrompt } from './CloseCampaignPrompt';
import { Dock } from './Dock';
import { Flyout } from './Flyout';
import { LiveStrip } from './LiveStrip';
import { Pop } from './Pop';
import { Stage } from './Stage';
import { TopBar } from './TopBar';

/**
 * The console window (ADR 0004): top bar, then the Library or the console (stage + dock), then
 * the live strip. Global wiring lives here: Library load, music settings, player framing,
 * combat mirroring, campaign lifecycle, hotkeys.
 */
export function AppShell() {
  const load = useAppStore((s) => s.load);
  const setPlayerOpen = useAppStore((s) => s.setPlayerOpen);
  const error = useAppStore((s) => s.error);
  const clearError = useAppStore((s) => s.clearError);
  const library = useAppStore((s) => s.library);
  const hydrate = useShellStore((s) => s.hydrate);
  const space = useShellStore((s) => s.space);
  const campaignOpen = useCampaignStore((s) => !!s.current);
  // A joined campaign's player console (docs/PLAYER-MODE.md): never beside a GM campaign.
  const joined = useJoinedStore((s) => s.current);

  useEffect(() => {
    void load();
    return window.trifold.on('playerWindowChanged', ({ open }) => setPlayerOpen(open));
  }, [load, setPlayerOpen]);
  useBackupEvents();
  useUpdateEvents();
  // The session log fills itself from what happens at the table (ADR 0040).
  useEffect(() => installSessionLog(), []);
  // The player connector (ADR 0043): keeps main fed while the table server runs.
  useEffect(() => installTableSync(), []);

  // A modifier combo pressed inside a web tab's page reaches the hotkeys as if typed here
  // (ADR 0011). The page keeps its copy; only combos the console knows do anything.
  useEffect(
    () =>
      window.trifold.on('webTabInput', ({ key, control, alt, shift, meta }) => {
        handleKeydown(
          new KeyboardEvent('keydown', {
            key,
            ctrlKey: control,
            altKey: alt,
            shiftKey: shift,
            metaKey: meta,
          }),
        );
      }),
    [],
  );

  // Layouts and each campaign's console belong to the Library; a Library switch loads its own.
  useEffect(() => {
    if (library?.ok) hydrate(library.path, library.settings?.workspace);
    // Creature art is the Library's (ADR 0033); a new Library brings its own.
    if (library?.ok) void useArtStore.getState().load();
  }, [library, hydrate]);

  // The console exists only while a campaign is open (ADR 0004, one campaign at a time).
  useEffect(
    () =>
      useCampaignStore.subscribe((s, prev) => {
        if (s.current?.campaign.id === prev.current?.campaign.id) return;
        if (s.current) {
          // One console at a time: a campaign this Library runs takes a player console's place.
          useJoinedStore.setState({ current: null });
          useShellStore.getState().enterConsole(s.current.campaign.slug);
        } else if (useShellStore.getState().role === 'gm') {
          useShellStore.getState().leaveCampaign();
        }
      }),
    [],
  );

  // The dock trims itself for narrow windows (fitLayout, ADR 0014).
  useEffect(() => {
    const onResize = () => useShellStore.getState().setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    onResize();
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Music volumes, crossfade and output device live in the Library settings.
  const musicSettings = useAppStore((s) => s.library?.settings?.music ?? null);
  useEffect(() => {
    if (musicSettings) useMusicStore.getState().applySettings(musicSettings);
  }, [musicSettings]);
  useEffect(() => {
    void useMusicStore.getState().load();
    void usePhoneAudioStore.getState().load();
    void useCampaignStore.getState().load();
  }, []);

  // The player camera is framed for the target display; the token treatment is a campaign setting.
  const displays = useAppStore((s) => s.displays);
  const playerDisplayId = useAppStore((s) => s.library?.settings?.playerDisplayId ?? null);
  const tokenStyle = useCampaignStore((s) => s.current?.campaign.settings.tokenStyle ?? 'engraved');
  useEffect(() => {
    const target =
      displays.find((d) => d.id === playerDisplayId) ??
      displays.find((d) => !d.isPrimary) ??
      displays[0];
    const aspect = target ? target.bounds.width / target.bounds.height : 16 / 9;
    usePresenterStore.getState().setLiveOptions({ aspect, tokenStyle });
  }, [displays, playerDisplayId, tokenStyle]);

  // Mirror the tracker to the TV: masked names, active turn, round, optional PC bars.
  useEffect(() => {
    const sync = () => {
      const combat = useCombatStore.getState().state;
      const overlays = usePresenterStore.getState().state.overlays;
      const mode =
        useCampaignStore.getState().current?.campaign.settings.hpDisplayMode ?? 'bloodied';
      usePresenterStore
        .getState()
        .setCombat(
          summarizeCombat(combat, { pcHealthBars: overlays.pcHealthBars, hpDisplayMode: mode }),
        );
    };
    const offs = [
      useCombatStore.subscribe(sync),
      usePresenterStore.subscribe((s, prev) => {
        if (s.state.overlays !== prev.state.overlays) sync();
      }),
    ];
    return () => offs.forEach((off) => off());
  }, []);

  // Mirror the counters marked Show on TV (ADR 0019): the first three, in the DM's order.
  useEffect(() => {
    const sync = () =>
      usePresenterStore
        .getState()
        .setCounters(tvCounters(useCampaignStore.getState().current?.counters ?? []));
    sync();
    return useCampaignStore.subscribe((s, prev) => {
      if (s.current?.counters !== prev.current?.counters) sync();
    });
  }, []);

  // Mirror the one timer marked Show on TV (ADR 0021): only when it starts, pauses, resets or
  // changes; the player counts down from `endsAt` itself.
  useEffect(() => {
    const sync = () => {
      const timer = tvTimer(useCampaignStore.getState().current?.timers ?? []);
      const run = timer ? useTimersStore.getState().runOf(timer) : null;
      usePresenterStore.getState().setTimer(
        timer && run
          ? {
              id: timer.id,
              name: timer.name,
              status: run.status,
              ...(run.endsAt !== undefined ? { endsAt: run.endsAt } : {}),
              leftMs: run.leftMs,
            }
          : null,
      );
    };
    sync();
    const offs = [
      useCampaignStore.subscribe((s, prev) => {
        if (s.current?.timers !== prev.current?.timers) sync();
      }),
      useTimersStore.subscribe((s, prev) => {
        if (s.runs !== prev.runs) sync();
      }),
    ];
    return () => offs.forEach((off) => off());
  }, []);

  // A fight that starts anywhere brings Encounters (now the tracker) forward, beside the map.
  useEffect(
    () =>
      useCombatStore.subscribe((s, prev) => {
        if (s.encounterId && s.encounterId !== prev.encounterId) {
          useShellStore.getState().openMajor('encounters', { avoid: 'map' });
        }
      }),
    [],
  );

  useEffect(() => {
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
      installHotkeys(),
    ];
    return () => cleanups.forEach((off) => off());
  }, []);

  return (
    <div className={`shell ${space}`}>
      <TopBar />
      {error && (
        <div className="banner error shell-banner" role="alert">
          <span>{error}</span>
          <button type="button" className="btn small" onClick={clearError}>
            Dismiss
          </button>
        </div>
      )}
      {library && !library.ok && (
        <div className="banner warn shell-banner">
          <span>
            The Library at {library.path} could not be opened: {library.error}
          </span>
        </div>
      )}
      {joined ? (
        // The provider stays mounted while the player looks at the Library, so the table stays
        // connected until the campaign is closed.
        <PlayerTableProvider key={joined.campaignId} campaign={joined}>
          {space === 'console' ? (
            <main className="console">
              <Stage />
              <Dock />
            </main>
          ) : (
            <LibraryView />
          )}
          <PlayerStrip />
          {/* A dock tool opened from the collapsed dock reads the table too, so it sits inside. */}
          <Flyout />
        </PlayerTableProvider>
      ) : space === 'console' && campaignOpen ? (
        <main className="console">
          <Stage />
          <Dock />
        </main>
      ) : (
        <LibraryView />
      )}
      {campaignOpen && !joined && <LiveStrip />}
      {!joined && <Flyout />}
      <Pop />
      <CloseCampaignPrompt />
    </div>
  );
}
