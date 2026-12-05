/**
 * The path of a request target, percent-decoded, or null when the target is malformed: `//` is
 * not a URL and a stray `%` does not decode, and either would throw where the table server reads
 * it. The server answers such a request with an error instead of leaving it open, or bringing
 * the app down: anything on the network can send one.
 */
export function requestPath(target: string | undefined): string | null {
  try {
    return decodeURIComponent(new URL(target ?? '/', 'http://x').pathname);
  } catch {
    return null;
  }
}
