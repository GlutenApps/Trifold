import { useEffect, useRef, useState } from 'react';
import { recentSlice } from '@trifold/rules';
import { useCampaignStore } from '../../stores/campaignStore';
import { useJoinedStore } from '../../stores/joinedStore';
import { presetsFor, selectPresetIndex, useShellStore } from '../../stores/shellStore';
import { closeCampaign, openJoined, switchCampaign } from './campaignFlow';
import { GlobalSearch } from './GlobalSearch';
import { Icon } from './icons';
import { useOutsideMouseDown } from './useDismiss';
import { BrandMark, BrandWordmark } from './Brand';
import { hk } from '../../platform';
import { campaignLabel } from '../../format';
import { UpdateTopBarButton } from '../settings/Updates';
import { comboOf, layoutCombo } from '../../hotkeys';

/** The mark's height in the bar, the same with or without the name beside it. */
const MARK = 22;

/**
 * The frameless window's title bar (ADR 0004, top bar): mark → Library (the full lockup, with the
 * name, while in the Library), campaign breadcrumb → switcher, the global search in the middle
 * (ADR 0017), current layout, Hotkeys, Settings. Layouts and Hotkeys pop up from their buttons
 * (ADR 0009); the dock collapses from its own header, never from here. Windows draws the window
 * controls over the right end, so the bar leaves that space free.
 *
 * A joined campaign's player console (docs/PLAYER-MODE.md) has the same bar: the switcher, its
 * own layouts and Settings, without Hotkeys. The switcher lists both kinds of campaign, Running
 * and Playing, so moving between running a game and playing in one is one pick. Each lists its
 * most recently opened few (`recentSlice`); the rest are a click away on the Campaigns page.
 */
export function TopBar() {
  const space = useShellStore((s) => s.space);
  const campaignSlug = useShellStore((s) => s.campaignSlug);
  const enterLibrary = useShellStore((s) => s.enterLibrary);
  const enterConsole = useShellStore((s) => s.enterConsole);
  const pop = useShellStore((s) => s.pop);
  const togglePop = useShellStore((s) => s.togglePop);
  const role = useShellStore((s) => s.role);
  const gmPresets = useShellStore((s) => s.presets);
  const playerPresets = useShellStore((s) => s.playerPresets);
  const currentIndex = useShellStore(selectPresetIndex);
  const current = useCampaignStore((s) => s.current);
  const joined = useJoinedStore((s) => s.current);
  const joinedList = useJoinedStore((s) => s.joined);
  const closeJoined = useJoinedStore((s) => s.closeCampaign);
  const campaigns = useCampaignStore((s) => s.campaigns);
  const createCampaign = useShellStore((s) => s.createCampaign);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useOutsideMouseDown(menuRef, menuOpen, () => setMenuOpen(false));
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const presets = presetsFor(role, gmPresets, playerPresets);
  const preset = currentIndex >= 0 ? presets[currentIndex] : null;
  const playing = space === 'console' && !!joined;
  const inConsole = space === 'console' && (!!current || playing);
  const joinedName = joined ? campaignLabel(joined.campaignName) : '';
  const campaignName = joined ? joinedName : (current?.campaign.name ?? '');
  // An archived campaign (DESIGN.md §6.3) is not offered, unless it is the open one.
  const isRunning = (c: (typeof campaigns)[number]) => !playing && c.id === current?.campaign.id;
  const isPlaying = (j: (typeof joinedList)[number]) =>
    playing && j.campaignId === joined?.campaignId;
  const offeredRunning = campaigns.filter((c) => !c.archived || isRunning(c));
  const offeredPlaying = joinedList.filter((j) => !j.archived || isPlaying(j));
  const archivedHidden =
    offeredRunning.length < campaigns.length || offeredPlaying.length < joinedList.length;
  // Headings only when the Library has both kinds; otherwise the list speaks for itself.
  const grouped = offeredRunning.length > 0 && offeredPlaying.length > 0;
  // Both lists come from main most recently opened first; the open campaign always stays in.
  const running = recentSlice(offeredRunning, isRunning);
  const playingList = recentSlice(offeredPlaying, isPlaying);

  /** Runs a menu choice and closes the menu. */
  const pick = (action: () => void) => () => {
    setMenuOpen(false);
    action();
  };

  const toggleMenu = () => {
    // Joining happens in the Library; refresh the list so a campaign joined since is offered.
    if (!menuOpen) void useJoinedStore.getState().load();
    setMenuOpen((v) => !v);
  };

  return (
    <header className="topbar" data-testid="topbar">
      <div className="topbar-start">
        <button
          type="button"
          className="topbar-mark"
          aria-label="Library"
          title="Library"
          onClick={() => enterLibrary()}
        >
          {/* The mark never changes; in a campaign the switcher needs the room, so the name goes. */}
          <BrandMark size={MARK} />
          {!inConsole && <BrandWordmark markSize={MARK} />}
        </button>
        {inConsole ? (
          <div className="crumbs" ref={menuRef}>
            <span className="muted">›</span>
            <button
              type="button"
              className="crumb"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label={`Campaign: ${campaignName}`}
              onClick={toggleMenu}
            >
              <span className="crumb-name" data-testid={playing ? 'joined-crumb' : undefined}>
                {campaignName}
              </span>
              <span className="badge">
                {playing ? 'playing' : `${current?.campaign.preferredEdition} rules`}
              </span>
              <Icon name="down" size={12} />
            </button>
            {menuOpen && (
              <div className="menu switcher" role="menu" aria-label="Campaigns">
                {offeredRunning.length > 0 && (
                  <div role="group" aria-label="Running" className="switcher-group">
                    {grouped && (
                      <div className="switcher-heading" aria-hidden="true">
                        Running
                      </div>
                    )}
                    {running.shown.map((c) => {
                      const isCurrent = !playing && c.id === current?.campaign.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          role="menuitem"
                          onClick={pick(() => switchCampaign(c.id))}
                        >
                          <span className={`check${isCurrent ? ' on' : ''}`}>
                            {isCurrent ? '✓' : ''}
                          </span>
                          <span className="grow switcher-name" title={c.name}>
                            {c.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
                {offeredPlaying.length > 0 && (
                  <div role="group" aria-label="Playing" className="switcher-group">
                    {grouped && (
                      <div className="switcher-heading" aria-hidden="true">
                        Playing
                      </div>
                    )}
                    {playingList.shown.map((j) => {
                      const isCurrent = playing && j.campaignId === joined?.campaignId;
                      const name = campaignLabel(j.campaignName);
                      return (
                        <button
                          key={j.campaignId}
                          type="button"
                          role="menuitem"
                          onClick={pick(() => openJoined(j.campaignId))}
                        >
                          <span className={`check${isCurrent ? ' on' : ''}`}>
                            {isCurrent ? '✓' : ''}
                          </span>
                          <span className="grow switcher-name" title={name}>
                            {name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
                {(running.more || playingList.more || archivedHidden) && (
                  <button
                    type="button"
                    role="menuitem"
                    className="switcher-more"
                    onClick={pick(() => enterLibrary('campaigns'))}
                  >
                    More campaigns…
                  </button>
                )}
                <div className="menu-sep" />
                {playing ? (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={pick(() => {
                        useJoinedStore.setState({ wantsJoin: true });
                        enterLibrary('campaigns');
                      })}
                    >
                      Join a campaign…
                    </button>
                    <button type="button" role="menuitem" onClick={pick(closeJoined)}>
                      Close campaign
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={pick(() => createCampaign('blank'))}
                    >
                      New campaign…
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={pick(() => createCampaign('gm'))}
                    >
                      Import Game Master XML…
                    </button>
                    <button type="button" role="menuitem" onClick={pick(closeCampaign)}>
                      Close campaign
                    </button>
                  </>
                )}
                <div className="menu-sep" />
                <button type="button" role="menuitem" onClick={pick(() => enterLibrary())}>
                  Library ›
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            <span className="muted">›</span>
            <span className="topbar-title">Library</span>
          </>
        )}
      </div>
      {/* The middle column: the search stays centred on the window however wide the sides get. */}
      <div className="topbar-center">
        {(inConsole || (space === 'library' && campaigns.length > 0)) && <GlobalSearch />}
      </div>
      <div className="topbar-end">
        <UpdateTopBarButton />
        {inConsole ? (
          <>
            <button
              type="button"
              className={`btn ghost${pop === 'layouts' ? ' on' : ''}`}
              aria-label="Layouts"
              aria-haspopup="dialog"
              aria-expanded={pop === 'layouts'}
              data-pop="layouts"
              title="Layouts"
              onClick={() => togglePop('layouts')}
            >
              <Icon name="layout" />
              <span className="topbar-label">{preset ? preset.name : 'No layout'}</span>
              {preset && currentIndex < 9 && (
                <kbd className="kbd">{hk(layoutCombo(currentIndex))}</kbd>
              )}
            </button>
            {/* The hotkey sheet lists the GM's keys; a player console leaves it out for now. */}
            {!playing && (
              <button
                type="button"
                className={`btn ghost${pop === 'hotkeys' ? ' on' : ''}`}
                aria-label="Hotkeys"
                aria-haspopup="dialog"
                aria-expanded={pop === 'hotkeys'}
                data-pop="hotkeys"
                title={`Hotkeys (${hk(comboOf('tool.keys'))})`}
                onClick={() => togglePop('hotkeys')}
              >
                <Icon name="keys" />
                <span className="topbar-label hotkeys-label">Hotkeys</span>
              </button>
            )}
            <button
              type="button"
              className="chrome-btn"
              aria-label="Settings"
              title={`Settings, in the Library (${hk(comboOf('nav.settings'))})`}
              onClick={() => enterLibrary('settings')}
            >
              <Icon name="settings" />
            </button>
          </>
        ) : joined ? (
          <button type="button" className="btn" onClick={() => openJoined(joined.campaignId)}>
            Back to {joinedName} <span className="pip" />
          </button>
        ) : (
          current &&
          campaignSlug && (
            <button type="button" className="btn" onClick={() => enterConsole(campaignSlug)}>
              Back to {current.campaign.name} <span className="pip" />
            </button>
          )
        )}
        <span className="window-controls-space" aria-hidden="true" />
      </div>
    </header>
  );
}
