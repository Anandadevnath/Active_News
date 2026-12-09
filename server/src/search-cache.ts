/**
 * Results of one platform's search, shared by every reader: identical searches in flight share one upstream call,
 * results are reused for `ttlMs`, and when the platform fails (a rate limit, a busy archive) results up to `staleMs`
 * old are served instead of the error. Errors are never stored, so the next search tries again.
 * Least recently used entries go first once there are more than `max`.
 */
export class SearchCache<T> {
  private entries = new Map<string, { at: number; value: T }>();
  private inflight = new Map<string, Promise<T>>();

  constructor(
    private readonly opts: { ttlMs: number; staleMs: number; max: number },
    private readonly now: () => number = Date.now,
  ) {}

  get(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.entries.get(key);
    if (hit && this.now() - hit.at < this.opts.ttlMs) {
      this.remember(key, hit); // most recently used
      return Promise.resolve(hit.value);
    }
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const run = load()
      .then((value) => {
        this.remember(key, { at: this.now(), value });
        return value;
      })
      .catch((err: unknown) => {
        const stale = this.entries.get(key);
        if (stale && this.now() - stale.at < this.opts.staleMs) return stale.value;
        throw err;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, run);
    return run;
  }

  private remember(key: string, entry: { at: number; value: T }): void {
    this.entries.delete(key);
    this.entries.set(key, entry);
    while (this.entries.size > this.opts.max) this.entries.delete(this.entries.keys().next().value!);
  }
}
