/**
 * One rule for repeat alerts (findings 50, 51): a problem alerts when it starts, and alerts again only once it has been
 * clear for REARM_MS. A flapping sensor or healthcheck alerts once, not on every flap; a different problem alerts at once.
 */
export const REARM_MS = 15 * 60_000;

export class Rearm {
  private readonly clearedAt = new Map<string, number>();

  /** Problem `key` has started: true when it may alert. */
  starts(key: string, now: number): boolean {
    const c = this.clearedAt.get(key);
    return c === undefined || now - c >= REARM_MS;
  }

  /** Problem `key` has cleared. */
  ended(key: string, now: number): void {
    this.clearedAt.set(key, now);
  }
}
