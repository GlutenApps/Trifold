/**
 * At most `count` of one kind of request from a device in any `windowMs`: what a person does is
 * far below it, and a changed client cannot make the GM's Trifold work flat out (roll floats,
 * renames, older messages).
 */
export class Pace {
  private times = new Map<string, number[]>();

  constructor(
    private readonly count: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Whether `key` may go now; counted when it may. */
  allow(key: string): boolean {
    const now = this.now();
    const recent = (this.times.get(key) ?? []).filter((t) => now - t < this.windowMs);
    const ok = recent.length < this.count;
    if (ok) recent.push(now);
    if (recent.length) this.times.set(key, recent);
    else this.times.delete(key);
    return ok;
  }

  clear(): void {
    this.times.clear();
  }
}
