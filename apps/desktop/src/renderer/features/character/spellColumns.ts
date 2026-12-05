/**
 * Where the spell levels split into two columns: the levels stay in order, the first column
 * reading down into the second, and the split falls where the taller column is shortest. Each
 * level weighs its rows plus its heading, so a short cantrip list stacks over level 1 instead of
 * holding a column of its own. Counted from the rows, not measured, so opening a spell to read
 * it lengthens its own column and never moves a level to the other one.
 *
 * Returns how many levels go in the first column (all of them when there is one level).
 */
export function spellColumnSplit(rows: readonly number[]): number {
  if (rows.length < 2) return rows.length;
  const weights = rows.map((n) => n + 2);
  const total = weights.reduce((a, b) => a + b, 0);
  let best = 1;
  let bestTall = Infinity;
  let first = 0;
  for (let i = 1; i < weights.length; i++) {
    first += weights[i - 1]!;
    const tall = Math.max(first, total - first);
    if (tall < bestTall) {
      bestTall = tall;
      best = i;
    }
  }
  return best;
}
