/**
 * A name's trailing bracket group, balanced: `Improved Critical (Champion (Legacy))` gives
 * `Improved Critical` and `Champion (Legacy)`. Null when the name does not end in one.
 */
export function trailingGroup(name: string): { head: string; group: string } | null {
  const s = name.trim();
  if (!s.endsWith(')')) return null;
  let depth = 0;
  for (let i = s.length - 1; i >= 0; i -= 1) {
    if (s[i] === ')') depth += 1;
    else if (s[i] === '(') {
      depth -= 1;
      if (depth === 0) return { head: s.slice(0, i).trim(), group: s.slice(i + 1, -1).trim() };
    }
  }
  return null;
}

/** Splits on commas that are not inside brackets: "Book (prayers, hymns), Robe" → two, untrimmed. */
export function splitOutsideBrackets(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of text) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}
