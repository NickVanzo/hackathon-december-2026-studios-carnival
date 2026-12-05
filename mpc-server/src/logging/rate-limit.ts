type Window = { start: number; count: number };

/** A fixed-window request counter per key. Windows that have expired are dropped on each call. */
export class RateLimiter {
  readonly #limit: number;
  readonly #windowMs: number;
  readonly #now: () => number;
  readonly #windows = new Map<string, Window>();

  /**
   * @param limit - Calls allowed per key in one window.
   * @param windowMs - Window length in milliseconds.
   * @param now - Clock in milliseconds; defaults to `Date.now`.
   */
  constructor(limit: number, windowMs: number, now: () => number = Date.now) {
    this.#limit = limit;
    this.#windowMs = windowMs;
    this.#now = now;
  }

  /**
   * Counts one call against the key.
   *
   * @param key - The identifier being limited, such as a wallet id.
   * @returns True when the call is within the limit, false when it must be refused.
   */
  tryAcquire(key: string): boolean {
    const current = this.#now();
    this.#pruneExpired(current);
    const window = this.#windows.get(key);
    if (window === undefined) {
      this.#windows.set(key, { start: current, count: 1 });
      return true;
    }
    if (window.count >= this.#limit) {
      return false;
    }
    window.count += 1;
    return true;
  }

  #pruneExpired(current: number): void {
    for (const [key, window] of this.#windows) {
      if (current - window.start >= this.#windowMs) {
        this.#windows.delete(key);
      }
    }
  }
}
