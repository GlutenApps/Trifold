/**
 * The console root (ADR 0004): top bar, then the Library or the console's stage and dock, then
 * the live strip, with the flyout, pop-ups and the close-campaign prompt over it. It is also
 * where the app is wired together: Library load and shell hydration, campaign lifecycle, music
 * settings, player framing, the combat-to-TV mirror, main's events, and the global hotkeys.
 * Nothing here renders a feature; it only puts them in their homes.
 */
import { useEffect } from 'react';
import { summarizeCombat, tvCounters, tvTimer } from '@trifold/rules';
import { handleKeydown, installHotkeys } from '../../hotkeys';
import { installSessionLog } from '../campaign/sessionLog';
import { useArtStore } from '../../stores/artStore';
import { useAppStore } from '../../stores/appStore';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { useMusicStore } from '../../stores/musicStore';
import { usePhoneAudioStore } from '../../stores/phoneAudioStore';
import { usePresenterStore } from '../../stores/presenterStore';
import { useTimersStore } from '../../stores/timersStore';
import { useShellStore } from '../../stores/shellStore';
import { useJoinedStore } from '../../stores/joinedStore';
import { PlayerStrip } from '../joined/PlayerStrip';
import { PlayerTableProvider } from '../joined/PlayerTable';
import { installTableSync } from '../players/tableSync';
import { installMessagesFeed } from '../../stores/messagesStore';
import { installTableForgetting } from '../../stores/tableLeft';
import { LibraryView } from '../library/LibraryView';
import { useBackupEvents } from '../settings/useBackupEvents';
import { useUpdateEvents } from '../settings/Updates';
import { CloseCampaignPrompt } from './CloseCampaignPrompt';
import { Dock } from './Dock';
import { Flyout } from './Flyout';
import { registerGlobalHotkeys } from './globalHotkeys';
import { LiveStrip } from './LiveStrip';
import { PanelBoundary } from './PanelBoundary';
import { Pop } from './Pop';
import { RollFloats } from '../dice/RollFloats';
import { Stage } from './Stage';
import { TopBar } from './TopBar';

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
  // Messages between the GM and the players (ADR 0103): the badge counts with the tool closed.
  useEffect(() => installMessagesFeed(), []);
  useEffect(() => installTableForgetting(), []);

  // A modifier combo pressed inside a web tab's page reaches the hotkeys as if typed here
  // (ADR 0011). The page keeps its copy; only combos the console knows do anything.
  useEffect(
    () =>
      window.trifold.on('webTabInput', ({ key, code, control, alt, shift, meta }) => {
        handleKeydown(
          new KeyboardEvent('keydown', {
            key,
            ...(code ? { code } : {}),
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
  }, [library, hydrate]);

  // Creature art is the Library's (ADR 0033); a new Library brings its own. Only a Library
  // change loads it again: a settings write (the layout, every few seconds) does not.
  const libraryOk = !!library?.ok;
  const libraryPath = library?.path;
  useEffect(() => {
    if (libraryOk && libraryPath) void useArtStore.getState().load();
  }, [libraryOk, libraryPath]);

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
    const cleanups = [registerGlobalHotkeys(), installHotkeys()];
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
          <PanelBoundary name="The player strip">
            <PlayerStrip />
          </PanelBoundary>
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
      {campaignOpen && !joined && (
        <PanelBoundary name="The live strip">
          <LiveStrip />
        </PanelBoundary>
      )}
      {!joined && <Flyout />}
      <Pop />
      <PanelBoundary name="Roll floats" quiet>
        <RollFloats />
      </PanelBoundary>
      <CloseCampaignPrompt />
    </div>
  );
}
