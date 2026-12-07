/** Small pieces of wording shared by the rules, the console and the phone page. */

/** The text with its first character in capitals and the rest as it is: "fiend" → "Fiend". */
export function capitalize(s: string): string {
  return s.length === 0 ? s : s[0]!.toUpperCase() + s.slice(1);
}

/** A spell level as an ordinal: 1 → "1st", 2 → "2nd", 3 → "3rd", 4 to 9 → "4th"… "9th". */
export function ordinal(n: number): string {
  const suffix = n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th';
  return `${n}${suffix}`;
}
