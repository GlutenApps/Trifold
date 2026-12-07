import { useEffect } from 'react';
import { useMusicStore } from '../../stores/musicStore';
import { Icon } from '../shell/icons';
import { formatTime, loopMode, type LoopMode } from './queue';
import { hk } from '../../platform';
import { plural } from '../../format';
import { comboOf } from '../../hotkeys';

/**
 * The Music tool's transport (DESIGN.md §6.6): now playing, play/pause, previous and next,
 * seek, loop, the volume sliders and the output device, all driven through the music store so
 * every change fades. Rendered only by MusicTool; the live strip mirrors the one-tap actions
 * with its own buttons (ADR 0008) rather than reusing this.
 */

const LOOP_LABELS: Record<LoopMode, string> = {
  off: 'Loop off',
  playlist: 'Looping playlist',
  track: 'Looping track',
};

/** Now playing, transport, seek, volumes and output device. Rendered by MusicTool only. */
export function MusicTransport() {
  const music = useMusicStore();
  const current = music.order[music.index];
  const track = music.library?.tracks.find((t) => t.id === current) ?? null;
  const playlist = music.playlists.find((p) => p.id === music.playlistId) ?? null;
  const { settings } = music;
  const loop = loopMode(music.loopTrack, playlist ? (music.playlistLoop ?? playlist.loop) : null);

  useEffect(() => {
    void music.refreshDevices();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="card player-card" data-testid="music-player">
      <p className="now-playing">
        {track ? (
          <>
            <strong>{track.title}</strong>
            {track.artist ? <span className="muted"> · {track.artist}</span> : null}
            {playlist ? <span className="muted"> · {playlist.name}</span> : null}
          </>
        ) : (
          <span className="muted">Nothing playing</span>
        )}
      </p>
      <div className="transport-bar">
        <div className="icon-toolbar">
          <button
            type="button"
            className="chrome-btn"
            aria-label="Previous"
            onClick={() => void music.previous()}
            disabled={!track}
            title={`Previous (${hk(comboOf('music.previous'))})`}
          >
            <Icon name="prev" />
          </button>
          <button
            type="button"
            className="chrome-btn primary"
            aria-label={music.playing ? 'Pause' : 'Play'}
            onClick={() => void music.togglePlay()}
            disabled={!track && music.order.length === 0}
            title={`${music.playing ? 'Pause' : 'Play'} (${hk(comboOf('music.playPause'))})`}
          >
            <Icon name={music.playing ? 'pause' : 'play'} />
          </button>
          <button
            type="button"
            className="chrome-btn"
            aria-label="Next"
            onClick={() => void music.next()}
            disabled={!track}
            title={`Next (${hk(comboOf('music.next'))})`}
          >
            <Icon name="next" />
          </button>
          <button
            type="button"
            className="chrome-btn"
            aria-label="Stop"
            onClick={music.stop}
            disabled={!track}
            title="Stop with a fade"
          >
            <Icon name="stop" />
          </button>
          <button
            type="button"
            className={`chrome-btn loop-btn${loop === 'off' ? '' : ' on'}`}
            aria-label={LOOP_LABELS[loop]}
            onClick={() => void music.cycleLoop()}
            title={`${LOOP_LABELS[loop]} (${hk(comboOf('music.loop'))})`}
          >
            <Icon name="loop" />
            {loop === 'track' && <span className="loop-badge">1</span>}
          </button>
        </div>
        <button
          type="button"
          className={`btn${music.muted ? ' danger' : ''}`}
          aria-pressed={music.muted}
          onClick={music.toggleMuted}
          title={hk(comboOf('music.panic'))}
        >
          {music.muted ? 'Unmute' : 'Panic mute'}
        </button>
        <span className="spacer" />
        <span className="muted small transport-time">
          {formatTime(music.position.current)} / {formatTime(music.position.duration)}
        </span>
      </div>
      <input
        type="range"
        aria-label="Position"
        min={0}
        max={Math.max(1, Math.floor(music.position.duration))}
        value={Math.floor(music.position.current)}
        onChange={(e) => music.seek(Number(e.target.value))}
        disabled={!track}
        className="wide"
      />
      <div className="music-levels">
        <label className="field inline">
          Master
          <input
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={settings.masterVolume}
            onChange={(e) => void music.updateSettings({ masterVolume: Number(e.target.value) })}
          />
        </label>
        <label className="field inline">
          Music
          <input
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={settings.musicVolume}
            onChange={(e) => void music.updateSettings({ musicVolume: Number(e.target.value) })}
          />
        </label>
        <label className="field inline">
          Crossfade
          <input
            type="number"
            className="narrow"
            min={1}
            max={10}
            step={0.5}
            value={settings.crossfadeSec}
            onChange={(e) =>
              void music.updateSettings({
                crossfadeSec: Math.min(10, Math.max(1, Number(e.target.value) || 4)),
              })
            }
          />
          s
        </label>
        <label className="field inline music-output">
          Output
          <select
            value={settings.outputDeviceId ?? ''}
            onChange={(e) => void music.updateSettings({ outputDeviceId: e.target.value || null })}
            onFocus={() => void music.refreshDevices()}
          >
            <option value="">System default</option>
            {music.devices
              .filter((d) => d.deviceId !== 'default' && d.deviceId !== '')
              .map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label}
                </option>
              ))}
          </select>
        </label>
      </div>
      {music.measuring && (
        <p className="muted small">
          Measuring loudness: {plural(music.measuring.remaining, 'track')} left
        </p>
      )}
    </div>
  );
}
