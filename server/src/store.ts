import { EventEmitter } from "node:events";

import { errorText } from "./errors.js";
import { byHeat, escapeRegExp, interleave, orderOf, keywords, roundsFor, shuffleByHeat, topByShuffledHeat } from "./feed.js";
import { engagement, itemId, rebase, scoreItems, type Baseline } from "./heat.js";
import type { SourceDef } from "./sources/index.js";
import { kindOf, type FeedPage, type Filter, type Kind, type NewsItem, Platform, RawItem, Sort, SourceStatus, Suggestion } from "./types.js";

const MAX_POOL = 20_000; // per platform; least recently seen stories are dropped first (deeper ones are re-fetched on demand)
const PREFETCH = 30; // load deeper pages when a reader gets this close to the end
const LOAD_MORE_TIMEOUT_MS = 30_000; // when the requested page cannot be filled yet
const MIX_WAIT_MS = 1_000; // "all" with a full page: quick platforms still get mixed in; slow ones finish in the background
const MAX_LOAD_ROUNDS = 3; // deeper pages per platform per feed request
const SNAPSHOT_MAX = 3_000; // stories per platform kept across restarts (best ranked first)
const SNAPSHOT_MAX_AGE_MS = 24 * 60 * 60_000; // older stories beat an empty "offline" tab while the live refresh runs; older than a day is ignored
const EMPTY_RETRY_MS = 30_000; // a platform with nothing to show retries this soon after a failed refresh, not its full interval
const SUGGEST_MAX_TITLE = 80;
const SNAPSHOT_VERSION = 10; // bump when RawItem changes shape, so old files are ignored

/** The pool on disk, so a restart serves stories at once while the live refreshes run. */
export interface Snapshot {
  version: number;
  at: number;
  pools: Partial<Record<Platform, RawItem[]>>;
}

interface Entry {
  raw: RawItem;
  rank: number; // position in the platform's order (page start + index)
  firstSeen: number;
  lastSeen: number;
}

/**
 * A growing pool of stories per platform. Timers refresh each platform's live first page;
 * readers scrolling near the end trigger deeper pages. Emits:
 *   "status" (SourceStatus)                      whenever a platform's state changes
 *   "new"    ({ platform, added: number })       when a refresh finds stories not seen before
 */
export class NewsStore extends EventEmitter {
  private pools = new Map<Platform, ReadonlyMap<string, Entry>>();
  private scored = new Map<Platform, readonly NewsItem[]>();
  private status = new Map<Platform, SourceStatus>();
  private cursors = new Map<Platform, string | null>(); // absent: no deep page fetched yet
  private baselines = new Map<Platform, Map<string, Baseline>>(); // each story's earlier engagement: "rising" is what grew most since
  private loading = new Map<Platform, Promise<void>>();
  private combined: readonly NewsItem[] | null = null;
  // keyed by the scored list itself: a rescore makes a new list, so the old entry is simply collected
  private byKind = new WeakMap<readonly NewsItem[], Partial<Record<Kind, readonly NewsItem[]>>>();
  private fixed = new Map<string, readonly NewsItem[]>(); // each non-hot sort's list per filter, rebuilt after each rescore
  private timers: NodeJS.Timeout[] = [];
  private retries = new Map<Platform, NodeJS.Timeout>(); // at most one pending empty-platform retry each, so failing intervals do not stack chains
  private stops: (() => void)[] = [];

  constructor(
    private readonly sources: Partial<Record<Platform, SourceDef>>,
    private readonly now: () => number = Date.now,
  ) {
    super();
    this.setMaxListeners(0); // one per open page and per waiting feed request: more than Node's 10 is no leak
    for (const p of this.platforms()) {
      this.status.set(p, { platform: p, count: 0, error: null, updatedAt: null, refreshing: false, exhausted: false });
    }
  }

  platforms(): Platform[] {
    return Object.keys(this.sources) as Platform[];
  }

  statuses(): SourceStatus[] {
    return [...this.status.values()];
  }

  /** One collected story by its link, scored; undefined when it is not (or no longer) in the pool. */
  find(platform: Platform, url: string): NewsItem | undefined {
    return this.scored.get(platform)?.find((i) => i.url === url);
  }

  /**
   * Every collected story, scored. "all" takes one story from each platform per round (hottest
   * first within the round), so deep scrolling stays mixed instead of draining into the biggest pool.
   */
  items(filter: Filter = "all", seed?: number, sort: Sort = "hot", kind?: Kind): readonly NewsItem[] {
    if (sort !== "hot") return this.inOrder(filter, sort, kind);
    const ordered = (p: Platform) => {
      const list = this.pool(p, kind);
      return seed === undefined ? list : shuffleByHeat(list, seed);
    };
    if (filter !== "all") return ordered(filter);
    if (seed !== undefined || kind) return interleave(this.platforms().map(ordered));
    this.combined ??= interleave(this.platforms().map(ordered));
    return this.combined;
  }

  /**
   * The first n stories of items(filter, seed, sort), in the same order, computing only what those need: a feed page
   * shuffles a few hundred stories instead of every story in the pool.
   */
  private ranked(filter: Filter, seed: number | undefined, sort: Sort, n: number, kind?: Kind): readonly NewsItem[] {
    if (sort !== "hot" || seed === undefined) return this.items(filter, seed, sort, kind).slice(0, n); // cached orders
    if (filter !== "all") return topByShuffledHeat(this.pool(filter, kind), seed, n);
    const lists = this.platforms().map((p) => this.pool(p, kind));
    const rounds = roundsFor(lists.map((l) => l.length), n);
    return interleave(lists.map((l) => topByShuffledHeat(l, seed, Math.min(l.length, rounds)))).slice(0, n);
  }

  /** One platform's scored stories, only those of `kind` when given. */
  private pool(platform: Platform, kind?: Kind): readonly NewsItem[] {
    const list = this.scored.get(platform) ?? [];
    if (!kind) return list;
    let kinds = this.byKind.get(list);
    if (!kinds) this.byKind.set(list, (kinds = {}));
    return (kinds[kind] ??= list.filter((i) => kindOf(i) === kind));
  }

  /** A platform that holds stories but none of this kind (news has no videos) is not read deeper for it. */
  private offers(platform: Platform, kind?: Kind): boolean {
    return !kind || !this.scored.get(platform)?.length || this.pool(platform, kind).length > 0;
  }

  /** How many stories items(filter) holds, without ordering them. */
  private count(filter: Filter, kind?: Kind): number {
    const targets = filter === "all" ? this.platforms() : [filter];
    return targets.reduce((sum, p) => sum + this.pool(p, kind).length, 0);
  }

  /**
   * Every collected story in a fixed order (latest: newest first, undated last). "all" takes the first remaining
   * story of each platform per round, so a platform with thousands of posts (4chan) cannot bury the rest.
   */
  private inOrder(filter: Filter, sort: Exclude<Sort, "hot">, kind?: Kind): readonly NewsItem[] {
    const key = `${sort}\u0000${filter}\u0000${kind ?? ""}`;
    const cached = this.fixed.get(key);
    if (cached) return cached;
    const order = orderOf(sort, this.now());
    const sorted = (p: Platform) => [...this.pool(p, kind)].sort(order);
    const list =
      filter === "all"
        ? (() => {
            const lists = this.platforms().map(sorted);
            const rounds = Math.max(0, ...lists.map((l) => l.length));
            return Array.from({ length: rounds }, (_, r) => lists.flatMap((l) => (l[r] ? [l[r]] : [])).sort(order)).flat();
          })()
        : sorted(filter);
    this.fixed.set(key, list);
    return list;
  }

  /** Titles whose words start with every query word ("rus" completes "Rust"), hottest first; instant, pool only. */
  suggest(query: string, filter: Filter, limit = 8): Suggestion[] {
    const kws = [...new Set(keywords(query))];
    if (kws.length === 0) return [];
    const patterns = kws.map((k) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(k)}`, "iu"));
    const seen = new Set<string>();
    // whole words lead ("ado" before "Adobe"), then titles that begin with what was typed
    const tiers: Suggestion[][] = [[], [], [], []];
    const typed = query.trim().toLowerCase();
    const whole = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(typed)}($|[^\\p{L}\\p{N}])`, "u");
    for (const i of this.items(filter, undefined, "hot")) {
      if (tiers[0]!.length >= limit) break;
      const title = i.title.trim();
      const key = title.toLowerCase();
      // a long title is a whole post, not a search, and the search box takes 120 characters
      if (!title || title.length > SUGGEST_MAX_TITLE || seen.has(key) || !patterns.every((re) => re.test(title))) continue;
      seen.add(key);
      tiers[(whole.test(key) ? 0 : 2) + (key.startsWith(typed) ? 0 : 1)]!.push({ title, platform: i.platform });
    }
    return tiers.flat().slice(0, limit);
  }

  snapshot(): Snapshot {
    const pools = [...this.pools].map(([p, entries]) => [p, [...entries.values()].sort((a, b) => a.rank - b.rank).slice(0, SNAPSHOT_MAX).map((e) => e.raw)]);
    return { version: SNAPSHOT_VERSION, at: this.now(), pools: Object.fromEntries(pools) };
  }

  /** Serves a recent snapshot's stories until each platform's live refresh replaces or extends them. */
  restore(snap: Partial<Snapshot> | null): void {
    if (snap?.version !== SNAPSHOT_VERSION || typeof snap.at !== "number" || this.now() - snap.at > SNAPSHOT_MAX_AGE_MS) return;
    for (const p of this.platforms()) {
      const items = (Array.isArray(snap.pools?.[p]) ? snap.pools[p] : []).filter((i) => typeof i?.url === "string" && typeof i.title === "string");
      if (items.length === 0 || this.pools.has(p)) continue;
      this.merge(p, items, 0, false, snap.at);
      this.setStatus(p, { count: this.pools.get(p)?.size ?? 0, updatedAt: new Date(snap.at).toISOString() });
    }
  }

  /** Platforms whose stories run out within the reader's next screenful and can still fetch more. */
  private needMore(filter: Filter, upTo: number, seed?: number, sort: Sort = "hot", kind?: Kind): Platform[] {
    const window = this.ranked(filter, seed, sort, upTo, kind);
    const targets = filter === "all" ? this.platforms() : [filter];
    return targets.filter((p) => {
      if (!this.sources[p] || this.cursors.get(p) === null || this.status.get(p)?.error || !this.offers(p, kind)) return false;
      const total = this.pool(p, kind).length;
      const used = window.filter((i) => i.platform === p).length;
      return total === 0 || used + (this.sources[p]!.readAhead ?? PREFETCH / 3) >= total;
    });
  }

  private setStatus(platform: Platform, patch: Partial<SourceStatus>): void {
    const next = { ...this.status.get(platform)!, ...patch };
    this.status.set(platform, next);
    this.emit("status", next);
  }

  /** `at`: when the page was read. */
  private merge(platform: Platform, page: RawItem[], start: number, replace: boolean, at = this.now()): number {
    const current = this.pools.get(platform) ?? new Map<string, Entry>();
    const fresh = new Map(page.map((raw, i) => [itemId(raw), { raw, rank: start + i }]));
    const kept = replace ? [...current].filter(([id]) => fresh.has(id)) : [...current];
    const next = new Map(kept);
    let added = 0;
    for (const [id, { raw, rank }] of fresh) {
      const old = current.get(id);
      if (!old) added += 1;
      next.set(id, { raw, rank: old && start > 0 ? Math.min(old.rank, rank) : rank, firstSeen: old?.firstSeen ?? at, lastSeen: at });
    }
    const pruned = [...next].sort(([, a], [, b]) => b.lastSeen - a.lastSeen || a.rank - b.rank).slice(0, MAX_POOL);
    this.pools.set(platform, new Map(pruned));
    this.rescore(platform, fresh, at);
    return added;
  }

  /** `read`: the stories just read, at `at`; the others were not looked at, so they keep their readings. */
  private rescore(platform: Platform, read: ReadonlyMap<string, unknown>, at: number): void {
    const entries = [...(this.pools.get(platform)?.values() ?? [])].sort((a, b) => a.rank - b.rank);
    const old = this.baselines.get(platform);
    const baselines = new Map(
      entries.map(({ raw }) => {
        const id = itemId(raw);
        const known = old?.get(id);
        return [id, known && !read.has(id) ? known : rebase(known, { engagement: engagement(raw.metrics), at })];
      }),
    );
    this.baselines.set(platform, baselines);
    const items = scoreItems(entries.map((e) => e.raw), baselines, this.now(), { ranked: this.sources[platform]?.ranked, lastSeen: entries.map((e) => e.lastSeen) });
    this.scored.set(platform, items.sort(byHeat));
    this.combined = null;
    this.fixed.clear();
  }

  private async run(platform: Platform, task: () => Promise<void>): Promise<void> {
    const pending = this.loading.get(platform);
    if (pending) return pending; // one fetch per platform at a time
    const job = task().finally(() => this.loading.delete(platform));
    this.loading.set(platform, job);
    return job;
  }

  private fail(platform: Platform, err: unknown): void {
    const message = errorText(err);
    console.error(`[${platform}] ${message}`);
    this.setStatus(platform, { error: message, refreshing: false });
  }

  refresh(platform: Platform): Promise<void> {
    const def = this.sources[platform];
    if (!def) return Promise.resolve();
    return this.run(platform, async () => {
      this.setStatus(platform, { refreshing: true });
      try {
        const hadItems = (this.pools.get(platform)?.size ?? 0) > 0;
        const page = await def.fetch(null);
        const added = this.merge(platform, page.items, 0, def.replaceOnRefresh ?? false);
        if (!this.cursors.has(platform)) this.cursors.set(platform, page.next);
        this.setStatus(platform, {
          count: this.pools.get(platform)?.size ?? 0,
          error: null,
          updatedAt: new Date(this.now()).toISOString(),
          refreshing: false,
          exhausted: this.cursors.get(platform) === null,
        });
        if (hadItems && added > 0) this.emit("new", { platform, added });
      } catch (err) {
        this.fail(platform, err);
        // only while running (start() was called), so a stopped store or a test never retries
        if (this.timers.length > 0 && !this.retries.has(platform) && (this.pools.get(platform)?.size ?? 0) === 0) {
          const retry = setTimeout(() => {
            this.retries.delete(platform);
            void this.refresh(platform);
          }, def.retryMs ?? EMPTY_RETRY_MS);
          this.retries.set(platform, retry.unref());
        }
      }
    });
  }

  loadMore(platform: Platform): Promise<void> {
    const def = this.sources[platform];
    if (!def) return Promise.resolve();
    if (!this.cursors.has(platform)) return this.refresh(platform);
    const cursor = this.cursors.get(platform);
    if (cursor === null || cursor === undefined) return Promise.resolve();
    return this.run(platform, async () => {
      try {
        const page = await def.fetch(cursor);
        this.merge(platform, page.items, this.pools.get(platform)?.size ?? 0, false);
        this.cursors.set(platform, page.next);
        this.setStatus(platform, { count: this.pools.get(platform)?.size ?? 0, exhausted: page.next === null });
      } catch (err) {
        this.fail(platform, err);
      }
    });
  }

  canGrow(filter: Filter, kind?: Kind): boolean {
    const targets = filter === "all" ? this.platforms() : [filter];
    return targets.some((p) => this.sources[p] && this.cursors.get(p) !== null && !this.status.get(p)?.error && this.offers(p, kind));
  }

  /**
   * A page of the feed; pulls deeper pages from the platforms when the reader nears the end.
   * A full page answers at once (deeper "all" pages after 1s, so quick platforms stay mixed in) while the loads finish
   * in the background; a page that is not full answers as soon as it fills, waiting at most 30s.
   * `seed` (one per visit) shuffles stories of similar heat so each reload leads with different ones.
   */
  async feed(filter: Filter, offset: number, limit: number, seed?: number, sort: Sort = "hot", kind?: Kind): Promise<FeedPage> {
    const deadline = this.now() + LOAD_MORE_TIMEOUT_MS;
    const mixUntil = Math.min(deadline, this.now() + MIX_WAIT_MS);
    const want = offset + limit;
    let waitedToFill = false;
    for (let round = 0; ; round += 1) {
      const targets = this.needMore(filter, want + PREFETCH, seed, sort, kind);
      if (targets.length === 0) break;
      const before = this.count(filter, kind);
      const cursorsBefore = targets.map((p) => this.cursors.get(p));
      const loads = Promise.allSettled(targets.map((p) => this.loadMore(p)));
      const full = before >= want;
      // wait to mix only on deeper "all" pages: one platform has nothing to mix, and page 1 and a page just filled answer now
      if (full && (filter !== "all" || offset === 0 || waitedToFill)) break;
      const until = full ? mixUntil : deadline;
      let check = () => {};
      const filled = new Promise<void>((resolve) => {
        check = () => void (!full && this.count(filter, kind) >= want && resolve());
        this.on("status", check);
      });
      const timeout = new Promise((r) => setTimeout(r, Math.max(0, until - this.now())).unref());
      try {
        await Promise.race([loads, filled, timeout]);
      } finally {
        this.off("status", check);
      }
      waitedToFill = !full;
      if (this.now() >= until) break; // out of time
      // a page of stories already held (restored from the snapshot) adds nothing but moves the cursor on: an unfilled page keeps reading
      const moved = targets.some((p, i) => this.cursors.get(p) !== cursorsBefore[i]);
      if (this.count(filter, kind) === before && (full || !moved)) break; // nothing new, nowhere further to go
      if ((full || kind) && round + 1 >= MAX_LOAD_ROUNDS) break;
    }
    const total = this.count(filter, kind);
    const items = this.ranked(filter, seed, sort, offset + limit, kind).slice(offset);
    return { items, hasMore: total > offset + limit || this.canGrow(filter, kind), total };
  }

  start(): void {
    for (const platform of this.platforms()) {
      void this.refresh(platform);
      this.timers.push(setInterval(() => void this.refresh(platform), this.sources[platform]!.intervalMs));
      const live = this.sources[platform]!.live;
      if (live) this.stops.push(live((items) => this.pushLive(platform, items)));
    }
  }

  stop(): void {
    this.timers.forEach(clearInterval);
    this.timers = [];
    this.retries.forEach(clearTimeout);
    this.retries.clear();
    this.stops.forEach((stop) => stop());
    this.stops = [];
  }

  /** Stories a live stream just pushed: merged at the top and announced like a refresh's new stories. */
  private pushLive(platform: Platform, items: RawItem[]): void {
    const added = this.merge(platform, items, 0, false);
    if (added === 0) return;
    this.setStatus(platform, { count: this.pools.get(platform)?.size ?? 0, error: null, updatedAt: new Date(this.now()).toISOString() });
    this.emit("new", { platform, added });
  }
}
