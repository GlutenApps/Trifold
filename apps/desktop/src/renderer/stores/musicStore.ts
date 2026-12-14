import { create } from 'zustand';
import {
  trackUrl,
  type MusicLibraryView,
  type MusicScanProgress,
  type AudioSource,
  type TrackView,
} from '@trifold/api';
import {
  MUSIC_SCHEMA_VERSION,
  errorMessage,
  nowIso,
  type MusicSettings,
  type Playlist,
  type Track,
} from '@trifold/schema';
import { AudioEngine } from '../features/music/engine';
import { gainToTarget, integratedLoudness } from '../features/music/loudness';
import {
  buildOrder,
  loopMode,
  nextIndex,
  nextLoopMode,
  type LoopMode,
} from '../features/music/queue';

/**
 * The music controller (DESIGN.md §6.6): the scanned library and playlists as main reports
 * them, the Library-wide settings (volumes, crossfade, output device), and the session's queue
 * and transport. Settings persist through `library.updateSettings`; playlists, folders and
 * track edits go to main's music store; the queue, position, mute and loop-track are session
 * only and start empty. This module owns the one AudioEngine (one AudioContext, every change
 * through a fade), so features drive playback through these actions and never touch the engine.
 * With the phone chosen as the source (ADR 0007) the transport is inert.
 */
export interface OutputDevice {
  deviceId: string;
  label: string;
}

export interface MusicState {
  library: MusicLibraryView | null;
  playlists: Playlist[];
  scan: MusicScanProgress | null;
  devices: OutputDevice[];
  settings: MusicSettings;
  error: string | null;

  /** Playback. */
  playlistId: string | null;
  order: string[];
  index: number;
  playing: boolean;
  muted: boolean;
  /** Repeat the current track (session only); the playlist's own `loop` is saved with it. */
  loopTrack: boolean;
  /**
   * A scene's Loop for the playlist it started (session only), over the playlist's saved `loop`;
   * null follows the playlist. Cleared by any other play and by the loop button.
   */
  playlistLoop: boolean | null;
  position: { current: number; duration: number };
  /** Loudness pass: track being measured now, and how many remain. */
  measuring: { trackId: string; remaining: number } | null;
  /**
   * Tracks the loudness pass left alone this session, with why: too long to decode whole, or a
   * file that would not decode. They stay unmeasured on disk and are tried again next session.
   */
  unmeasured: Record<string, string>;
  /**
   * Where the table's music comes from (ADR 0007). With the phone chosen, Trifold's player is
   * paused and every transport action, hotkey and scene link is inert.
   */
  source: AudioSource;

  load(): Promise<void>;
  applySettings(settings: MusicSettings): void;
  updateSettings(patch: Partial<MusicSettings>): Promise<void>;
  refreshDevices(): Promise<void>;
  addFolder(): Promise<void>;
  removeFolder(path: string): Promise<void>;
  rescan(): Promise<void>;
  updateTrack(trackId: string, patch: Partial<Track>): Promise<void>;
  savePlaylist(playlist: Playlist): Promise<Playlist | null>;
  removePlaylist(playlistId: string): Promise<void>;
  addToPlaylist(playlistId: string, trackId: string): Promise<void>;
  removeFromPlaylist(playlistId: string, trackId: string): Promise<void>;

  /**
   * Starts a playlist (crossfading from whatever plays). `ifDifferent` skips a restart of the same
   * one; `loop` overrides the playlist's own loop for this run.
   */
  playPlaylist(
    playlistId: string,
    options?: { ifDifferent?: boolean; loop?: boolean },
  ): Promise<void>;
  /** Plays one track, inside a playlist's order or alone; `loop` repeats it, `ifDifferent` as above. */
  playTrack(
    trackId: string,
    playlistId?: string | null,
    options?: { ifDifferent?: boolean; loop?: boolean },
  ): Promise<void>;
  togglePlay(): Promise<void>;
  next(): Promise<void>;
  previous(): Promise<void>;
  stop(): void;
  seek(seconds: number): void;
  setMuted(muted: boolean): void;
  toggleMuted(): void;
  /** A timer's chime on the sfx layer (ADR 0021); music keeps playing. */
  chime(): void;
  /** Off → loop playlist → loop track → off; a track played on its own skips "playlist". */
  cycleLoop(): Promise<void>;
  measureLoudness(): Promise<void>;
  clearError(): void;
  setSource(source: AudioSource): Promise<void>;
}

const engine = new AudioEngine();

/** The longest track the loudness pass decodes; a longer one is played at its own level. */
export const MEASURE_MAX_SEC = 15 * 60;

export function newPlaylist(name: string): Playlist {
  return {
    schemaVersion: MUSIC_SCHEMA_VERSION,
    id: '',
    name,
    trackIds: [],
    shuffle: false,
    loop: true,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
}

/** The title of the track at the play position, or null when nothing is there. */
export function useNowPlayingTitle(): string | null {
  const id = useMusicStore((s) => s.order[s.index] ?? null);
  return useMusicStore((s) => s.library?.tracks.find((t) => t.id === id)?.title ?? null);
}

/** The banner for tracks that would not play, with or without something else playing after them. */
function couldNotPlay(failed: string[], playingOn: boolean): string {
  const list = failed.join('; ');
  return playingOn
    ? `Skipped what would not play: ${list}.`
    : `Nothing in the queue would play: ${list}.`;
}

export const useMusicStore = create<MusicState>((set, get) => {
  const fail = (err: unknown) => set({ error: errorMessage(err) });
  /** Whether the playing playlist loops: a scene's override, else its saved setting. */
  const playlistLoops = (playlistId: string | null): boolean | undefined => {
    const override = get().playlistLoop;
    if (override !== null) return override;
    return get().playlists.find((p) => p.id === playlistId)?.loop;
  };

  const trackById = (id: string): TrackView | undefined =>
    get().library?.tracks.find((t) => t.id === id);
  const fadeFor = (playlistId: string | null) =>
    get().playlists.find((p) => p.id === playlistId)?.crossfadeSec ?? get().settings.crossfadeSec;

  let ticker: number | null = null;
  const startTicker = () => {
    if (ticker !== null) return;
    ticker = window.setInterval(() => {
      const p = engine.position();
      set({ position: { current: p.current, duration: p.duration } });
    }, 500);
  };

  /**
   * Plays the track at `index`, walking on past tracks that are missing, no longer in the
   * library or will not start, at most once round the order. Missing files are skipped quietly
   * as before; a file that would not play, or a walk that found nothing to play, is said in one
   * banner.
   */
  const startAt = async (index: number): Promise<void> => {
    const { order, playlistId } = get();
    const loop = playlistLoops(playlistId) ?? true;
    const failed: string[] = [];
    let missing = 0;
    let at: number | null = index;
    for (let tries = 0; at !== null && tries < order.length; tries += 1) {
      const id = order[at];
      const track = id ? trackById(id) : undefined;
      if (!track || !track.available) {
        missing += 1;
      } else {
        set({ index: at, playing: true });
        try {
          await engine.play(
            track.id,
            trackUrl(track.id),
            track.gainDb ?? 0,
            fadeFor(playlistId),
            get().loopTrack,
          );
          startTicker();
          if (failed.length) set({ error: couldNotPlay(failed, true) });
          const upcoming = nextIndex({ order, index: at, loop: true });
          const upcomingId = upcoming !== null ? order[upcoming] : undefined;
          if (upcomingId && upcomingId !== track.id) engine.preload(trackUrl(upcomingId));
          return;
        } catch (err) {
          failed.push(`${track.title} (${errorMessage(err)})`);
        }
      }
      const following = nextIndex({ order, index: at, loop });
      at = following === index ? null : following;
    }
    set({ playing: false });
    if (failed.length) set({ error: couldNotPlay(failed, false) });
    else if (missing > 0 && order.length > 0)
      set({
        error:
          missing === 1
            ? 'Nothing played: the track is missing. Is its drive or folder connected?'
            : `Nothing played: all ${missing} tracks are missing. Is their drive or folder connected?`,
      });
  };

  /** A track that went wrong part-way (a drive pulled out): say so and go on to the next. */
  engine.onFailed = (trackId, err) => {
    const { order, index, playlistId } = get();
    const title = trackById(trackId)?.title ?? 'A track';
    set({ playing: false, error: `${title} stopped part-way (${errorMessage(err)}).` });
    const following = nextIndex({ order, index, loop: playlistLoops(playlistId) ?? false });
    if (following !== null && following !== index) void startAt(following);
  };

  engine.onSinkError = (err) =>
    set({
      error: `The chosen output device could not be used (${errorMessage(err)}). Music plays through the one before it.`,
    });

  engine.onEnded = () => {
    const { order, index, playlistId } = get();
    const loop = playlistLoops(playlistId) ?? false;
    const following = nextIndex({ order, index, loop });
    if (following === null) {
      set({ playing: false });
      return;
    }
    void startAt(following);
  };

  let measuringRun: Promise<void> | null = null;

  // Scan progress from main; the last `done` stays as the summary until the next scan.
  let listening = false;
  const listenForScans = () => {
    if (listening || typeof window.trifold?.on !== 'function') return;
    listening = true;
    window.trifold.on('musicScan', (scan) => set({ scan }));
  };

  return {
    library: null,
    playlists: [],
    scan: null,
    devices: [],
    settings: {
      outputDeviceId: null,
      masterVolume: 0.8,
      musicVolume: 0.8,
      ambienceVolume: 0.6,
      sfxVolume: 0.8,
      crossfadeSec: 4,
    },
    error: null,
    playlistId: null,
    order: [],
    index: -1,
    playing: false,
    muted: false,
    loopTrack: false,
    playlistLoop: null,
    position: { current: 0, duration: 0 },
    measuring: null,
    unmeasured: {},
    source: 'computer',

    async load() {
      listenForScans();
      try {
        const [library, playlists, phone] = await Promise.all([
          window.trifold.music.library(),
          window.trifold.music.listPlaylists(),
          window.trifold.phoneAudio.status(),
        ]);
        set({ library, playlists, source: phone.source, error: null });
        void get().measureLoudness();
      } catch (err) {
        fail(err);
      }
    },

    applySettings(settings) {
      set({ settings });
      engine.setVolumes({
        master: settings.masterVolume,
        music: settings.musicVolume,
        ambience: settings.ambienceVolume,
        sfx: settings.sfxVolume,
      });
      // The saved device too: the picker showed it while audio went to the system's.
      engine.setSink(settings.outputDeviceId);
    },

    async updateSettings(patch) {
      const settings = { ...get().settings, ...patch };
      get().applySettings(settings);
      try {
        await window.trifold.library.updateSettings({ music: settings });
      } catch (err) {
        fail(err);
      }
    },

    async refreshDevices() {
      try {
        const all = await navigator.mediaDevices.enumerateDevices();
        const outputs = all.filter((d) => d.kind === 'audiooutput');
        set({
          devices: outputs.map((d, i) => ({
            deviceId: d.deviceId,
            label: d.label || (d.deviceId === 'default' ? 'System default' : `Output ${i + 1}`),
          })),
        });
      } catch {
        set({ devices: [] });
      }
    },

    async addFolder() {
      try {
        const path = await window.trifold.music.chooseFolder();
        if (!path) return;
        const library = await window.trifold.music.addFolder(path);
        set({ library });
        void get().measureLoudness();
      } catch (err) {
        fail(err);
      }
    },

    async removeFolder(path) {
      try {
        set({ library: await window.trifold.music.removeFolder(path) });
      } catch (err) {
        fail(err);
      }
    },

    async rescan() {
      try {
        listenForScans();
        set({ scan: { phase: 'listing', read: 0, found: 0, added: 0 } });
        // A rescan can drop deleted tracks from playlists, so both lists come back fresh.
        const library = await window.trifold.music.rescan();
        const playlists = await window.trifold.music.listPlaylists();
        set({ library, playlists });
        void get().measureLoudness();
      } catch (err) {
        set({ scan: null });
        fail(err);
      }
    },

    async updateTrack(trackId, patch) {
      try {
        const updated = await window.trifold.music.updateTrack(trackId, patch);
        const library = get().library;
        if (updated && library) {
          set({
            library: {
              ...library,
              tracks: library.tracks.map((t) => (t.id === trackId ? updated : t)),
            },
          });
          if (patch.gainDb !== undefined && updated.gainDb !== null)
            engine.setTrackGain(trackId, updated.gainDb);
        }
      } catch (err) {
        fail(err);
      }
    },

    async savePlaylist(playlist) {
      const sortIn = (list: Playlist[], p: Playlist) =>
        [...list.filter((x) => x.id !== p.id), p].sort((a, b) => a.name.localeCompare(b.name));
      // Shown at once, so a second edit made before this save returns starts from this one.
      if (playlist.id) set({ playlists: sortIn(get().playlists, playlist) });
      try {
        const saved = await window.trifold.music.savePlaylist(playlist);
        const current = get().playlists.find((p) => p.id === saved.id);
        // A newer edit may already be showing; its own save will land after this one.
        if (!playlist.id || current === playlist)
          set({ playlists: sortIn(get().playlists, saved) });
        return saved;
      } catch (err) {
        fail(err);
        return null;
      }
    },

    async addToPlaylist(playlistId, trackId) {
      const playlist = get().playlists.find((p) => p.id === playlistId);
      if (playlist && !playlist.trackIds.includes(trackId))
        await get().savePlaylist({ ...playlist, trackIds: [...playlist.trackIds, trackId] });
    },

    async removeFromPlaylist(playlistId, trackId) {
      const playlist = get().playlists.find((p) => p.id === playlistId);
      if (playlist?.trackIds.includes(trackId))
        await get().savePlaylist({
          ...playlist,
          trackIds: playlist.trackIds.filter((id) => id !== trackId),
        });
    },

    async removePlaylist(playlistId) {
      try {
        await window.trifold.music.removePlaylist(playlistId);
        set({ playlists: get().playlists.filter((p) => p.id !== playlistId) });
        if (get().playlistId === playlistId) set({ playlistId: null });
      } catch (err) {
        fail(err);
      }
    },

    async playPlaylist(playlistId, options) {
      if (get().source === 'phone') return;
      const playlist = get().playlists.find((p) => p.id === playlistId);
      if (!playlist || playlist.trackIds.length === 0) return;
      if (options?.ifDifferent && get().playlistId === playlistId && get().playing) {
        if (options.loop !== undefined) set({ playlistLoop: options.loop });
        return;
      }
      const order = buildOrder(playlist.trackIds, playlist.shuffle, null);
      // A new playlist (often a scene or combat change) plays through rather than sticking on
      // its first track.
      set({ playlistId, order, loopTrack: false, playlistLoop: options?.loop ?? null });
      await startAt(0);
    },

    async playTrack(trackId, playlistId = null, options) {
      if (get().source === 'phone') return;
      const loopTrack = options?.loop ?? get().loopTrack;
      const { order: now, index, playing } = get();
      if (options?.ifDifferent && playing && now[index] === trackId) {
        set({ loopTrack });
        engine.setLoop(loopTrack);
        return;
      }
      const playlist = playlistId ? get().playlists.find((p) => p.id === playlistId) : undefined;
      const order = playlist ? buildOrder(playlist.trackIds, playlist.shuffle, trackId) : [trackId];
      set({ playlistId: playlist?.id ?? null, order, loopTrack, playlistLoop: null });
      await startAt(Math.max(0, order.indexOf(trackId)));
    },

    async togglePlay() {
      if (get().source === 'phone') return;
      const { playing, order, index, playlistId } = get();
      const fade = Math.min(1, fadeFor(playlistId));
      if (playing) {
        engine.pause(fade);
        set({ playing: false });
        return;
      }
      const id = order[index];
      const track = id ? trackById(id) : undefined;
      if (!track) {
        if (order.length) await startAt(0);
        return;
      }
      set({ playing: true });
      try {
        await engine.resume(track.gainDb ?? 0, fade);
      } catch (err) {
        set({ playing: false });
        fail(err);
      }
    },

    async next() {
      if (get().source === 'phone') return;
      const { order, index } = get();
      const following = nextIndex({ order, index, loop: true });
      if (following !== null) await startAt(following);
    },

    async previous() {
      if (get().source === 'phone') return;
      const { order, index } = get();
      if (engine.position().current > 5) {
        engine.seek(0);
        return;
      }
      const before = nextIndex({ order, index, loop: true }, -1);
      if (before !== null) await startAt(before);
    },

    stop() {
      engine.stop(fadeFor(get().playlistId));
      set({ playing: false, index: -1, position: { current: 0, duration: 0 } });
    },

    seek(seconds) {
      engine.seek(seconds);
    },

    setMuted(muted) {
      engine.setMuted(muted);
      set({ muted });
    },

    toggleMuted() {
      if (get().source === 'phone') return;
      get().setMuted(!get().muted);
    },

    chime() {
      try {
        engine.chime();
      } catch {
        // No audio device (or no Web Audio, as in tests): the alert on screen is enough.
      }
    },

    async cycleLoop() {
      if (get().source === 'phone') return;
      const { loopTrack, playlistId, playlists } = get();
      const playlist = playlists.find((p) => p.id === playlistId) ?? null;
      const next: LoopMode = nextLoopMode(
        loopMode(loopTrack, playlist ? (playlistLoops(playlistId) ?? null) : null),
        playlist !== null,
      );
      // The loop button is the DM's own choice: it ends a scene's override and is saved.
      set({ loopTrack: next === 'track', playlistLoop: null });
      engine.setLoop(next === 'track');
      if (playlist && playlist.loop !== (next !== 'off')) {
        await get().savePlaylist({ ...playlist, loop: next !== 'off' });
      }
    },

    /** Measures one unmeasured track at a time in the background (DESIGN.md §6.6). */
    async measureLoudness() {
      if (measuringRun) return measuringRun;
      measuringRun = (async () => {
        for (;;) {
          const skip = get().unmeasured;
          const pending =
            get().library?.tracks.filter(
              (t) => t.gainDb === null && t.available && !(t.id in skip),
            ) ?? [];
          const track = pending[0];
          if (!track) break;
          const leave = (why: string) =>
            set({ unmeasured: { ...get().unmeasured, [track.id]: why } });
          // Decoded whole, an hour of ambience is gigabytes: long files keep their own level.
          if (track.durationSec > MEASURE_MAX_SEC) {
            leave(`Not measured: longer than ${MEASURE_MAX_SEC / 60} minutes`);
            continue;
          }
          set({ measuring: { trackId: track.id, remaining: pending.length } });
          let gainDb: number;
          try {
            const data = await fetch(trackUrl(track.id)).then((r) => r.arrayBuffer());
            const buffer = await engine.decode(data);
            const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
              buffer.getChannelData(i),
            );
            gainDb = gainToTarget(integratedLoudness(channels, buffer.sampleRate));
          } catch (err) {
            // Maybe for now only (a drive asleep, memory short): left unmeasured, not saved as 0.
            leave(`Not measured: ${errorMessage(err)}`);
            continue;
          }
          await get().updateTrack(track.id, { gainDb });
          if (get().library?.tracks.find((t) => t.id === track.id)?.gainDb === null) break;
        }
        set({ measuring: null });
      })().finally(() => {
        measuringRun = null;
      });
      return measuringRun;
    },

    clearError() {
      set({ error: null });
    },

    async setSource(source) {
      if (get().source === source) return;
      if (source === 'phone' && get().playing) {
        engine.pause(Math.min(1, fadeFor(get().playlistId)));
        set({ playing: false });
      }
      set({ source });
      try {
        await window.trifold.phoneAudio.setSource(source);
        if (source === 'computer') await window.trifold.phoneAudio.disconnect();
      } catch (err) {
        fail(err);
      }
    },
  };
});
