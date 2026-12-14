/**
 * Integrated loudness per ITU-R BS.1770-4 / EBU R128 (DESIGN.md §6.6), in plain TypeScript so it
 * runs on decoded channel data with no native dependency: K-weighting (a high shelf then a high
 * pass), 400 ms blocks with 75 % overlap, an absolute gate at −70 LUFS and a relative gate 10 LU
 * below the ungated mean. Returns LUFS, or -Infinity for silence.
 */

const LOUDNESS_TARGET_LUFS = -16;

interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/** BS.1770 stage-1 shelf and stage-2 high-pass, re-derived for any sample rate. */
export function kWeighting(sampleRate: number): [Biquad, Biquad] {
  // Stage 1: high shelf, f0 = 1681.97 Hz, Q = 0.7072, gain = +3.9998 dB.
  const f0 = 1681.974450955533;
  const g = 3.999843853973347;
  const q1 = 0.7071752369554196;
  const k1 = Math.tan((Math.PI * f0) / sampleRate);
  const vh = Math.pow(10, g / 20);
  const vb = Math.pow(vh, 0.4996667741545416);
  const a0 = 1 + k1 / q1 + k1 * k1;
  const shelf: Biquad = {
    b0: (vh + (vb * k1) / q1 + k1 * k1) / a0,
    b1: (2 * (k1 * k1 - vh)) / a0,
    b2: (vh - (vb * k1) / q1 + k1 * k1) / a0,
    a1: (2 * (k1 * k1 - 1)) / a0,
    a2: (1 - k1 / q1 + k1 * k1) / a0,
  };
  // Stage 2: high pass, f0 = 38.135 Hz, Q = 0.5003.
  const f2 = 38.13547087602444;
  const q2 = 0.5003270373238773;
  const k2 = Math.tan((Math.PI * f2) / sampleRate);
  const d0 = 1 + k2 / q2 + k2 * k2;
  const highpass: Biquad = {
    b0: 1 / d0,
    b1: -2 / d0,
    b2: 1 / d0,
    a1: (2 * (k2 * k2 - 1)) / d0,
    a2: (1 - k2 / q2 + k2 * k2) / d0,
  };
  return [shelf, highpass];
}

/** Channel weights: L, R, C = 1; Ls, Rs = 1.41 (five-channel order per BS.1770). */
function weightFor(channel: number, channels: number): number {
  return channels >= 5 && (channel === 3 || channel === 4) ? 1.41 : 1;
}

/**
 * Measures in one pass over each channel as decoded, with no copy of it: both filter stages run
 * sample by sample (each stage's output held at 32-bit, as the channel data is), and the running
 * sum of squares is noted only where a block starts and ends. Memory beyond the decoded audio is
 * a few numbers per 100 ms block, where a copy and a prefix array would be 12 bytes a sample.
 */
export function integratedLoudness(channels: readonly Float32Array[], sampleRate: number): number {
  if (channels.length === 0 || (channels[0]?.length ?? 0) === 0) return -Infinity;
  const [shelf, highpass] = kWeighting(sampleRate);
  const blockLen = Math.round(0.4 * sampleRate);
  const hop = Math.round(0.1 * sampleRate);
  const length = channels[0]!.length;
  if (length < blockLen) return -Infinity;

  // Mean square per block, summed over weighted channels.
  const blockCount = Math.floor((length - blockLen) / hop) + 1;
  const power = new Float64Array(blockCount);
  const starts = new Float64Array(blockCount);
  const ends = new Float64Array(blockCount);
  channels.forEach((source, ch) => {
    const weight = weightFor(ch, channels.length);
    // Stage 1 (shelf) and stage 2 (high pass) state.
    let sx1 = 0;
    let sx2 = 0;
    let sy1 = 0;
    let sy2 = 0;
    let hx1 = 0;
    let hx2 = 0;
    let hy1 = 0;
    let hy2 = 0;
    let sum = 0;
    let nextStart = 0;
    let nextEnd = 0;
    for (let i = 0; i <= length; i += 1) {
      while (nextStart < blockCount && nextStart * hop === i) starts[nextStart++] = sum;
      while (nextEnd < blockCount && nextEnd * hop + blockLen === i) ends[nextEnd++] = sum;
      if (i === length) break;
      const x0 = source[i]!;
      const sy0 = shelf.b0 * x0 + shelf.b1 * sx1 + shelf.b2 * sx2 - shelf.a1 * sy1 - shelf.a2 * sy2;
      sx2 = sx1;
      sx1 = x0;
      sy2 = sy1;
      sy1 = sy0;
      const h0 = Math.fround(sy0);
      const hy0 =
        highpass.b0 * h0 +
        highpass.b1 * hx1 +
        highpass.b2 * hx2 -
        highpass.a1 * hy1 -
        highpass.a2 * hy2;
      hx2 = hx1;
      hx1 = h0;
      hy2 = hy1;
      hy1 = hy0;
      const y = Math.fround(hy0);
      sum += y * y;
    }
    for (let b = 0; b < blockCount; b += 1)
      power[b]! += (weight * (ends[b]! - starts[b]!)) / blockLen;
  });

  const toLufs = (p: number) => -0.691 + 10 * Math.log10(p);
  const absoluteGate = -70;
  let sum = 0;
  let n = 0;
  for (const p of power) {
    if (p > 0 && toLufs(p) > absoluteGate) {
      sum += p;
      n += 1;
    }
  }
  if (n === 0) return -Infinity;
  const relativeGate = toLufs(sum / n) - 10;
  sum = 0;
  n = 0;
  for (const p of power) {
    if (p > 0 && toLufs(p) > relativeGate) {
      sum += p;
      n += 1;
    }
  }
  return n === 0 ? -Infinity : toLufs(sum / n);
}

/** The per-track gain that brings `lufs` to the target, clamped to a sane range. */
export function gainToTarget(lufs: number): number {
  if (!Number.isFinite(lufs)) return 0;
  return Math.max(-24, Math.min(24, Math.round((LOUDNESS_TARGET_LUFS - lufs) * 10) / 10));
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}
