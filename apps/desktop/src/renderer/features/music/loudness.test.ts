import { describe, expect, it } from 'vitest';
import { gainToTarget, integratedLoudness, kWeighting } from './loudness';

function sine(freq: number, seconds: number, amplitude: number, sampleRate = 48000): Float32Array {
  const out = new Float32Array(Math.round(seconds * sampleRate));
  for (let i = 0; i < out.length; i += 1) {
    out[i] = amplitude * Math.sin((2 * Math.PI * freq * i) / sampleRate);
  }
  return out;
}

describe('integrated loudness', () => {
  it('measures a full-scale 1 kHz sine at about −3 LUFS per BS.1770', () => {
    const lufs = integratedLoudness([sine(1000, 3, 1)], 48000);
    expect(lufs).toBeGreaterThan(-3.6);
    expect(lufs).toBeLessThan(-2.6);
  });

  it('adds channels and tracks level changes', () => {
    const stereo = integratedLoudness([sine(1000, 3, 0.5), sine(1000, 3, 0.5)], 44100);
    const mono = integratedLoudness([sine(1000, 3, 0.5)], 44100);
    expect(stereo - mono).toBeCloseTo(3.01, 0);
    const quieter = integratedLoudness([sine(1000, 3, 0.25)], 44100);
    expect(mono - quieter).toBeCloseTo(6.02, 0);
  });

  it('gates silence so a quiet tail does not drag the reading down', () => {
    const loud = sine(1000, 2, 0.5);
    const tail = new Float32Array(2 * 48000);
    const joined = new Float32Array(loud.length + tail.length);
    joined.set(loud);
    joined.set(tail, loud.length);
    const withTail = integratedLoudness([joined], 48000);
    const without = integratedLoudness([loud], 48000);
    expect(Math.abs(withTail - without)).toBeLessThan(0.5);
    expect(integratedLoudness([tail], 48000)).toBe(-Infinity);
  });

  it('gives the readings it gave before it measured in one pass, to the last digit', () => {
    // A tone with noise: stereo at 48 kHz, mono at 11.025 kHz (where a 400 ms block is not four
    // 100 ms hops) and five channels at 44.1 kHz. The numbers are what the copy-and-prefix-sum
    // version read.
    const signal = (n: number, sr: number, seed: number) => {
      const out = new Float32Array(n);
      let x = seed;
      for (let i = 0; i < n; i += 1) {
        x = (x * 1103515245 + 12345) % 2147483648;
        out[i] = 0.3 * Math.sin((2 * Math.PI * 440 * i) / sr) + 0.2 * (x / 2147483648 - 0.5);
      }
      return out;
    };
    expect(integratedLoudness([signal(144000, 48000, 1), signal(144000, 48000, 2)], 48000)).toBe(
      -10.46720395807308,
    );
    expect(integratedLoudness([signal(2 * 11025 + 17, 11025, 3)], 11025)).toBe(-13.579264738753304);
    expect(
      integratedLoudness(
        [1, 2, 3, 4, 5].map((seed) => signal(88200, 44100, seed)),
        44100,
      ),
    ).toBe(-5.825517366791995);
  });

  it('derives gains toward −16 LUFS and clamps them', () => {
    expect(gainToTarget(-23)).toBe(7);
    expect(gainToTarget(-10)).toBe(-6);
    expect(gainToTarget(-60)).toBe(24);
    expect(gainToTarget(-Infinity)).toBe(0);
  });

  it('keeps the K-weighting shelf near unity at 1 kHz and +4 dB at high frequencies', () => {
    const [shelf] = kWeighting(48000);
    const gainAt = (freq: number) => {
      const w = (2 * Math.PI * freq) / 48000;
      const num = {
        re: shelf.b0 + shelf.b1 * Math.cos(w) + shelf.b2 * Math.cos(2 * w),
        im: -(shelf.b1 * Math.sin(w) + shelf.b2 * Math.sin(2 * w)),
      };
      const den = {
        re: 1 + shelf.a1 * Math.cos(w) + shelf.a2 * Math.cos(2 * w),
        im: -(shelf.a1 * Math.sin(w) + shelf.a2 * Math.sin(2 * w)),
      };
      return 20 * Math.log10(Math.hypot(num.re, num.im) / Math.hypot(den.re, den.im));
    };
    expect(Math.abs(gainAt(100))).toBeLessThan(0.1);
    expect(gainAt(10000)).toBeGreaterThan(3.5);
  });
});
