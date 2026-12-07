import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine, equalPowerCurve } from './engine';

/* A recording stand-in for the Web Audio graph: every AudioParam remembers how it was asked to
   change, so the tests can assert that levels move on a curve and never jump. */

class FakeParam {
  value = 1;
  calls: string[] = [];
  cancelScheduledValues(): void {
    this.calls.push('cancel');
  }
  setValueAtTime(v: number): void {
    this.value = v;
  }
  linearRampToValueAtTime(v: number): void {
    this.calls.push(`linear→${v}`);
    this.value = v;
  }
  setValueCurveAtTime(curve: Float32Array, _at: number, seconds: number): void {
    const to = curve[curve.length - 1]!;
    this.calls.push(`curve→${to.toFixed(2)} over ${seconds}s`);
    this.value = to;
  }
}

class FakeGain {
  gain = new FakeParam();
  connect(): void {}
  disconnect(): void {}
}

class FakeContext {
  static last: FakeContext | null = null;
  currentTime = 0;
  state = 'running';
  destination = {};
  gains: FakeGain[] = [];
  constructor() {
    FakeContext.last = this;
  }
  createGain(): FakeGain {
    const g = new FakeGain();
    this.gains.push(g);
    return g;
  }
  createMediaElementSource(): { connect(): void; disconnect(): void } {
    return { connect() {}, disconnect() {} };
  }
  resume(): Promise<void> {
    return Promise.resolve();
  }
  /** Output devices asked for, in order; one named `gone` is refused. */
  sinks: string[] = [];
  setSinkId(id: string): Promise<void> {
    this.sinks.push(id);
    return id === 'gone' ? Promise.reject(new Error('device not found')) : Promise.resolve();
  }
}

class FakeAudio {
  static all: FakeAudio[] = [];
  src = '';
  loop = false;
  paused = true;
  crossOrigin = '';
  preload = '';
  currentTime = 0;
  duration = NaN;
  onended: (() => void) | null = null;
  constructor() {
    FakeAudio.all.push(this);
  }
  loads = 0;
  load(): void {
    this.loads += 1;
  }
  removeAttribute(name: string): void {
    if (name === 'src') this.src = '';
  }
  /** Set by a test to hold `play()` open until it settles it, as a slow file does. */
  static hold: Array<{ resolve(): void; reject(err: Error): void }> | null = null;
  play(): Promise<void> {
    this.paused = false;
    if (!FakeAudio.hold) return Promise.resolve();
    return new Promise((resolve, reject) => FakeAudio.hold!.push({ resolve, reject }));
  }
  pause(): void {
    this.paused = true;
  }
}

/** Gains are created in order: master, music, ambience, sfx, then one per played track. */
const voiceGain = (n: number) => FakeContext.last!.gains[4 + n]!;

describe('equalPowerCurve', () => {
  it('starts and ends exactly on the requested levels', () => {
    const up = equalPowerCurve(0, 0.8);
    expect(up[0]).toBeCloseTo(0);
    expect(up[up.length - 1]).toBeCloseTo(0.8);
    const down = equalPowerCurve(0.8, 0);
    expect(down[0]).toBeCloseTo(0.8);
    expect(down[down.length - 1]).toBeCloseTo(0);
  });

  it('is monotonic and crosses the midpoint on the sine, not the line', () => {
    const up = equalPowerCurve(0, 1);
    for (let i = 1; i < up.length; i += 1) expect(up[i]).toBeGreaterThanOrEqual(up[i - 1]!);
    const mid = up[Math.floor(up.length / 2)]!;
    expect(mid).toBeGreaterThan(0.6); // sin(π/4) ≈ 0.71; a linear fade would sit at 0.5
  });
});

describe('AudioEngine', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('AudioContext', FakeContext);
    vi.stubGlobal('Audio', FakeAudio);
    FakeAudio.all = [];
    FakeAudio.hold = null;
    FakeContext.last = null;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('fades a new track in on a curve from silence', async () => {
    const engine = new AudioEngine();
    await engine.play('t1', 'trifold-media://a.mp3', 0, 2);
    expect(voiceGain(0).gain.calls).toEqual(['cancel', 'curve→1.00 over 1s']); // first start caps at 1 s
  });

  it('crossfades: the outgoing track ramps to silence and is paused only after the fade', async () => {
    const engine = new AudioEngine();
    await engine.play('t1', 'trifold-media://a.mp3', 0, 2);
    await engine.play('t2', 'trifold-media://b.mp3', 0, 2);
    const first = FakeAudio.all[0]!;
    expect(voiceGain(0).gain.calls.at(-1)).toBe('curve→0.00 over 2s');
    expect(first.paused).toBe(false);
    vi.advanceTimersByTime(2100);
    expect(first.paused).toBe(true);
    expect(voiceGain(1).gain.calls.at(-1)).toBe('curve→1.00 over 2s');
  });

  it('never stops without a fade', async () => {
    const engine = new AudioEngine();
    await engine.play('t1', 'trifold-media://a.mp3', 0, 1);
    engine.stop(0.5);
    const el = FakeAudio.all[0]!;
    expect(voiceGain(0).gain.calls.at(-1)).toBe('curve→0.00 over 0.5s');
    expect(el.paused).toBe(false);
    vi.advanceTimersByTime(600);
    expect(el.paused).toBe(true);
    expect(engine.position().trackId).toBeNull();
  });

  it('panic mute drops the master in 50 ms and restores it over 300 ms', async () => {
    const engine = new AudioEngine();
    await engine.play('t1', 'trifold-media://a.mp3', 0, 1);
    const master = FakeContext.last!.gains[0]!.gain;
    engine.setMuted(true);
    expect(master.calls.at(-1)).toBe('curve→0.00 over 0.05s');
    engine.setMuted(false);
    expect(master.calls.at(-1)).toBe('curve→0.80 over 0.3s');
  });

  it('leaves a track that was skipped while it was starting to fade out', async () => {
    const engine = new AudioEngine();
    FakeAudio.hold = [];
    const first = engine.play('t1', 'trifold-media://a.mp3', 0, 2);
    const second = engine.play('t2', 'trifold-media://b.mp3', 0, 2);
    // The second play released the first; the first's own start lands after that.
    FakeAudio.hold[0]!.resolve();
    FakeAudio.hold[1]!.resolve();
    await Promise.all([first, second]);
    // It never came up, so it is silent still: nothing ramps it back in.
    expect(voiceGain(0).gain.value).toBe(0);
    expect(voiceGain(0).gain.calls.some((c) => c.startsWith('curve→1'))).toBe(false);
    expect(voiceGain(1).gain.calls.at(-1)).toBe('curve→1.00 over 2s');
    expect(engine.position().trackId).toBe('t2');
  });

  it('forgets a track that failed to start, and says nothing of one already skipped', async () => {
    const engine = new AudioEngine();
    FakeAudio.hold = [];
    const only = engine.play('t1', 'trifold-media://a.mp3', 0, 1);
    FakeAudio.hold[0]!.reject(new Error('no such file'));
    await expect(only).rejects.toThrow('no such file');
    expect(engine.position().trackId).toBeNull();

    const skipped = engine.play('t2', 'trifold-media://b.mp3', 0, 1);
    const next = engine.play('t3', 'trifold-media://c.mp3', 0, 1);
    FakeAudio.hold[1]!.reject(new Error('no such file'));
    FakeAudio.hold[2]!.resolve();
    await expect(skipped).resolves.toBeUndefined();
    await next;
    expect(engine.position().trackId).toBe('t3');
  });

  it('plays on when Play is pressed again inside a pause’s fade', async () => {
    const engine = new AudioEngine();
    await engine.play('t1', 'trifold-media://a.mp3', 0, 1);
    const el = FakeAudio.all[0]!;
    engine.pause(1);
    vi.advanceTimersByTime(400);
    await engine.resume(0, 1);
    vi.advanceTimersByTime(2000);
    expect(el.paused).toBe(false);
    expect(voiceGain(0).gain.calls.at(-1)).toBe('curve→1.00 over 1s');
    // A pause left alone still pauses once its fade is done.
    engine.pause(1);
    vi.advanceTimersByTime(1000);
    expect(el.paused).toBe(true);
  });

  it('does not bring the level back up under a pause that is fading out', async () => {
    const engine = new AudioEngine();
    await engine.play('t1', 'trifold-media://a.mp3', 0, 1);
    engine.pause(1);
    engine.setTrackGain('t1', -6);
    expect(voiceGain(0).gain.calls.at(-1)).toBe('curve→0.00 over 1s');
  });

  it('uses the saved output device from the first sound, without starting audio for it', async () => {
    const engine = new AudioEngine();
    engine.setSink('speakers');
    expect(FakeContext.last).toBeNull();
    await engine.play('t1', 'trifold-media://a.mp3', 0, 1);
    expect(FakeContext.last!.sinks).toEqual(['speakers']);
    // The same device again asks for nothing; another, or the system's, is set at once.
    engine.setSink('speakers');
    engine.setSink(null);
    expect(FakeContext.last!.sinks).toEqual(['speakers', '']);
  });

  it('plays through the device it had when the chosen one is gone, and says so', async () => {
    const engine = new AudioEngine();
    const told = vi.fn();
    engine.onSinkError = told;
    engine.setSink('gone');
    await expect(engine.play('t1', 'trifold-media://a.mp3', 0, 1)).resolves.toBeUndefined();
    await Promise.resolve();
    expect(told).toHaveBeenCalledWith(expect.objectContaining({ message: 'device not found' }));
    expect(engine.position()).toMatchObject({ trackId: 't1', paused: false });
  });

  it('lets go of the oldest preloaded file once more than three are held', () => {
    const engine = new AudioEngine();
    for (const name of ['a', 'b', 'c', 'd']) engine.preload(`trifold-media://${name}.mp3`);
    const [oldest, ...rest] = FakeAudio.all;
    expect(oldest!.src).toBe('');
    expect(oldest!.loads).toBe(2);
    expect(rest.map((el) => el.src)).toEqual([
      'trifold-media://b.mp3',
      'trifold-media://c.mp3',
      'trifold-media://d.mp3',
    ]);
  });

  it('decodes for loudness on one offline context, however many files', async () => {
    const made: unknown[] = [];
    class FakeOffline {
      constructor() {
        made.push(this);
      }
      decodeAudioData(): Promise<string> {
        return Promise.resolve('buffer');
      }
    }
    vi.stubGlobal('OfflineAudioContext', FakeOffline);
    const engine = new AudioEngine();
    await engine.decode(new ArrayBuffer(8));
    await engine.decode(new ArrayBuffer(8));
    expect(made).toHaveLength(1);
  });
});
