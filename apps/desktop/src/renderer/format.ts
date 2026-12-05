/** One-line text formatters that more than one feature shows. */

/** "1 fight", "3 fights"; `many` is for a plural that is not the word with an s. */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** An edition as the lists name it: the 2014 rules read "legacy". */
export function editionLabel(edition: string): string {
  return edition === '2014' ? 'legacy' : edition;
}

/** A stored time as a medium date and a short time, in the computer's own format. */
export function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** A campaign's name as the lists show it; one that has none still gets a line. */
export function campaignLabel(name: string): string {
  return name || 'Unnamed campaign';
}
