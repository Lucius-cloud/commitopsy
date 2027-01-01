export const MAX_REQUESTS_PER_MINUTE = 240;

const WINDOW_MS = 60_000;

/**
 * Counts the requests of each person in the current minute. It is kept in
 * memory, because this API runs as a single process.
 */
export class RequestLimiter {
  private windowStart = 0;
  private readonly counts = new Map<string, number>();

  constructor(
    private readonly limit = MAX_REQUESTS_PER_MINUTE,
    private readonly now: () => number = Date.now
  ) {}

  /** Returns 0 if allowed, or else the seconds until the next minute. */
  secondsToWait(person: string): number {
    const now = this.now();

    if (now - this.windowStart >= WINDOW_MS) {
      this.windowStart = now;
      this.counts.clear();
    }

    const count = (this.counts.get(person) ?? 0) + 1;
    this.counts.set(person, count);

    return count <= this.limit
      ? 0
      : Math.ceil((this.windowStart + WINDOW_MS - now) / 1_000);
  }
}
