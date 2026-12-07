/** A PDF field's name as matched: lower case, runs of spaces made one, trimmed. */
export function fieldKey(name: string): string {
  return name.toLowerCase().replace(/\s+/g, ' ').trim();
}
