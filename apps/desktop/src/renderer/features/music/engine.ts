import { dbToGain } from './loudness';

/**
 * The one AudioContext (CLAUDE.md "Audio"): master gain → destination, one gain per layer, one
 * per playing track. Every level change is a ramp on an equal-power curve; nothing is stopped
 * without a fade. Tracks stream through <audio> elements so long files never sit in memory.
 */

export type Layer = 'music' | 'ambience' | 'sfx';

interface Voice {
  trackId: string;
  el: HTMLAudioElement;
  gain: GainNode;
  source: MediaElementAudioSourceNode;
}

interface Volumes {
  master: number;
  music: number;
  ambience: number;
  sfx: number;
}

const FADE_STEPS = 64;

/** Exported for tests. */
export function equalPowerCurve(from: number, to: number): Float32Array {
  const curve = new Float32Array(FADE_STEPS);
  for (let i = 0; i < FADE_STEPS; i += 1) {
    const t = i / (FADE_STEPS - 1);
    const rising = Math.sin((t * Math.PI) / 2);
    const falling = Math.cos((t * Math.PI) / 2);
    curve[i] = from < to ? from + (to - from) * rising : to + (from - to) * falling;
  }
  return curve;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private layers: Record<Layer, GainNode> | null = null;
  private current: Voice | null = null;
  private volumes: Volumes = { master: 0.8, music: 0.8, ambience: 0.6, sfx: 0.8 };
  private muted = false;
  private preloaded = new Map<string, HTMLAudioElement>();
  /** Decodes for the loudness pass before any audio has played; made once, on first use. */
  private decoder: OfflineAudioContext | null = null;
  /** The timer that pauses the element once a pause's fade is done. */
  private pausing: number | null = null;
  /** The output device the DM chose (null is the system's), and the one in use. */
  private wantedSink: string | null = null;
  private appliedSink: string | null = null;
  onEnded: ((trackId: string) => void) | null = null;
  /** The playing track failed after it started (its file went away, or it would not decode). */
  onFailed: ((trackId: string, err: unknown) => void) | null = null;
  /** The chosen output device could not be used; audio stays on the one it had. */
  onSinkError: ((err: unknown) => void) | null = null;

  /** Created on first use so the context starts from a user gesture. */
  private ensure(): { ctx: AudioContext; master: GainNode; layers: Record<Layer, GainNode> } {
    if (!this.ctx || !this.master || !this.layers) {
      const ctx = new AudioContext({ latencyHint: 'playback' });
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : this.volumes.master;
      master.connect(ctx.destination);
      const make = (layer: Layer) => {
        const g = ctx.createGain();
        g.gain.value = this.volumes[layer];
        g.connect(master);
        return g;
      };
      this.ctx = ctx;
      this.master = master;
      this.layers = { music: make('music'), ambience: make('ambience'), sfx: make('sfx') };
      this.applySink();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return { ctx: this.ctx, master: this.master, layers: this.layers };
  }

  private ramp(param: AudioParam, to: number, seconds: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const from = param.value;
    param.cancelScheduledValues(now);
    param.setValueAtTime(from, now);
    if (seconds <= 0.01 || from === to) {
      param.linearRampToValueAtTime(to, now + 0.01);
      return;
    }
    param.setValueCurveAtTime(equalPowerCurve(from, to), now, seconds);
  }

  setVolumes(v: Partial<Volumes>): void {
    this.volumes = { ...this.volumes, ...v };
    if (!this.ctx || !this.master || !this.layers) return;
    if (v.master !== undefined && !this.muted) this.ramp(this.master.gain, v.master, 0.05);
    for (const layer of ['music', 'ambience', 'sfx'] as const) {
      if (v[layer] !== undefined) this.ramp(this.layers[layer].gain, v[layer]!, 0.05);
    }
  }

  /**
   * A timer's chime (ADR 0021): two short sine notes on the sfx layer, made here so no sound
   * file ships. Each note rises and falls on a ramp, so nothing starts or stops abruptly; the
   * music layer is not touched, and the master volume and panic mute apply as to everything.
   */
  chime(): void {
    const { ctx, layers } = this.ensure();
    const start = ctx.currentTime + 0.02;
    [880, 1318.51].forEach((frequency, i) => {
      const at = start + i * 0.22;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = frequency;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.35, at + 0.02);
      gain.gain.linearRampToValueAtTime(0, at + 0.7);
      osc.connect(gain);
      gain.connect(layers.sfx);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
      };
      osc.start(at);
      osc.stop(at + 0.75);
    });
  }

  /** Panic mute: master to silence in 50 ms, back over 300 ms. */
  setMuted(muted: boolean): void {
    this.muted = muted;
    if (!this.master) return;
    this.ramp(this.master.gain, muted ? 0 : this.volumes.master, muted ? 0.05 : 0.3);
  }

  /**
   * The output device to play through. It is remembered here and used from the moment audio
   * first starts, or at once when it already has: the saved device must not start the audio
   * context at launch, before any user gesture.
   */
  setSink(deviceId: string | null): void {
    this.wantedSink = deviceId;
    this.applySink();
  }

  private applySink(): void {
    const ctx = this.ctx;
    const id = this.wantedSink;
    if (!ctx || id === this.appliedSink) return;
    const previous = this.appliedSink;
    const sinkable = ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (!sinkable.setSinkId) {
      this.onSinkError?.(new Error('This build cannot choose an output device'));
      return;
    }
    this.appliedSink = id;
    // A device that is unplugged or gone must not stop the music: it stays where it was.
    void sinkable.setSinkId(id ?? '').catch((err: unknown) => {
      if (this.appliedSink === id) this.appliedSink = previous;
      this.onSinkError?.(err);
    });
  }

  /** Decodes the next track ahead of time so a crossfade starts on the keypress. */
  preload(url: string): void {
    if (this.preloaded.has(url)) return;
    const el = new Audio();
    el.crossOrigin = 'anonymous';
    el.preload = 'auto';
    el.src = url;
    el.load();
    this.preloaded.set(url, el);
    if (this.preloaded.size > 3) {
      const [oldest] = this.preloaded.keys();
      const evicted = oldest && oldest !== url ? this.preloaded.get(oldest) : undefined;
      if (oldest && evicted) {
        this.preloaded.delete(oldest);
        // Let go of the file and its buffered data, not only the map entry.
        evicted.removeAttribute('src');
        evicted.load();
      }
    }
  }

  private takeElement(url: string): HTMLAudioElement {
    const el = this.preloaded.get(url) ?? new Audio();
    this.preloaded.delete(url);
    el.crossOrigin = 'anonymous';
    el.preload = 'auto';
    if (!el.src) el.src = url;
    return el;
  }

  /** Crossfades from whatever is playing to this track. `loop` repeats it without a gap. */
  async play(
    trackId: string,
    url: string,
    gainDb: number,
    fadeSec: number,
    loop = false,
  ): Promise<void> {
    const { ctx, layers } = this.ensure();
    const el = this.takeElement(url);
    el.loop = loop;
    const source = ctx.createMediaElementSource(el);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(gain);
    gain.connect(layers.music);
    const voice: Voice = { trackId, el, gain, source };
    el.onended = () => {
      if (this.current === voice) this.onEnded?.(trackId);
    };
    // Before play() settles, a failure is play()'s rejection below; after, it is this.
    let started = false;
    el.onerror = () => {
      if (!started || this.current !== voice) return;
      this.current = null;
      source.disconnect();
      gain.disconnect();
      this.onFailed?.(trackId, new Error(el.error?.message || 'the file could not be read'));
    };
    const previous = this.current;
    this.current = voice;
    const fade = previous ? fadeSec : Math.min(fadeSec, 1);
    if (previous) this.release(previous, fadeSec);
    this.clearPausing();
    try {
      await el.play();
    } catch (err) {
      // Skipped past while it was starting: the track that took its place released it, and a
      // track nobody is waiting for failing is nobody's news.
      if (this.current !== voice) return;
      this.current = null;
      source.disconnect();
      gain.disconnect();
      throw err;
    }
    started = true;
    // Skipped past while it was starting: it is fading out already and must not come back up.
    if (this.current !== voice) return;
    this.ramp(gain.gain, dbToGain(gainDb), fade);
  }

  private clearPausing(): void {
    if (this.pausing !== null) window.clearTimeout(this.pausing);
    this.pausing = null;
  }

  private release(voice: Voice, fadeSec: number): void {
    this.ramp(voice.gain.gain, 0, fadeSec);
    window.setTimeout(
      () => {
        voice.el.pause();
        voice.el.onended = null;
        voice.el.onerror = null;
        voice.source.disconnect();
        voice.gain.disconnect();
        voice.el.src = '';
      },
      fadeSec * 1000 + 100,
    );
  }

  /** Fades the current track out and stops it. */
  stop(fadeSec: number): void {
    const voice = this.current;
    if (!voice) return;
    this.current = null;
    this.clearPausing();
    this.release(voice, fadeSec);
  }

  pause(fadeSec: number): void {
    const voice = this.current;
    if (!voice || voice.el.paused) return;
    this.ramp(voice.gain.gain, 0, fadeSec);
    const el = voice.el;
    this.clearPausing();
    this.pausing = window.setTimeout(() => {
      this.pausing = null;
      if (this.current === voice) el.pause();
    }, fadeSec * 1000);
  }

  async resume(gainDb: number, fadeSec: number): Promise<void> {
    const voice = this.current;
    if (!voice) return;
    this.ensure();
    // A pause still fading out is called off: its timer would pause the track again after this.
    this.clearPausing();
    await voice.el.play();
    if (this.current !== voice) return;
    this.ramp(voice.gain.gain, dbToGain(gainDb), fadeSec);
  }

  /** Re-applies a track's gain after a loudness measurement lands mid-play. */
  setTrackGain(trackId: string, gainDb: number): void {
    const voice = this.current;
    // Not while a pause is fading out: the level would come back up under it.
    if (voice && voice.trackId === trackId && !voice.el.paused && this.pausing === null) {
      this.ramp(voice.gain.gain, dbToGain(gainDb), 0.5);
    }
  }

  /** Repeats the current track in place; a looping element never fires `ended`. */
  setLoop(loop: boolean): void {
    if (this.current) this.current.el.loop = loop;
  }

  seek(seconds: number): void {
    if (this.current) this.current.el.currentTime = seconds;
  }

  position(): { trackId: string | null; current: number; duration: number; paused: boolean } {
    const voice = this.current;
    if (!voice) return { trackId: null, current: 0, duration: 0, paused: true };
    return {
      trackId: voice.trackId,
      current: voice.el.currentTime,
      duration: Number.isFinite(voice.el.duration) ? voice.el.duration : 0,
      paused: voice.el.paused,
    };
  }

  /** Decodes a whole file for the loudness pass; runs off the live graph. */
  async decode(data: ArrayBuffer): Promise<AudioBuffer> {
    const ctx = this.ctx ?? (this.decoder ??= new OfflineAudioContext(2, 1, 48000));
    return ctx.decodeAudioData(data);
  }
}
