/** Small number helpers the rules share. */

/** `n` held between `lo` and `hi`. */
export const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** A class or character level held to 1–20. */
export const clampLevel = (level: number): number => clamp(level, 1, 20);

/** "+3", "-1", "+0", with a plain hyphen: for dice text and modifiers. */
export const signed = (n: number): string => (n >= 0 ? `+${n}` : String(n));

/** "+3", "−1" with a true minus sign (U+2212): for a sentence. */
export const signedProse = (n: number): string => (n >= 0 ? `+${n}` : `−${-n}`);
