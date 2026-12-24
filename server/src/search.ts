import { byHeat, dedupe, filterByQuery, hasTyped, isAuthor, keywords, namedMatch, orderOf, relevance } from "./feed.js";
import { scoreItems } from "./heat.js";
import { errorText } from "./errors.js";
import { LatestMerge, type StreamKey, type StreamRead } from "./latest.js";
import { SearchCache, remember } from "./search-cache.js";
import { urgently } from "./sources/spaced.js";
import type { SourceDef } from "./sources/index.js";
import type { NewsStore } from "./store.js";
import type { Filter, NewsItem, Platform, RawItem, SearchPage, Sort } from "./types.js";

const SEARCH_TIMEOUT_MS = 25_000; // 4chan reads up to 10 boards 1.1s apart (~11s) when its cache is cold
const POOL_PAGE = 30;
const CACHE_TTL_MS = 2 * 60_000;
const CACHE_MAX = 100;
const LATEST_TTL_MS = 10 * 60_000; // a Latest search keeps its place while the reader scrolls
const LATEST_MAX = 50;
const QUICK_MS = 1_500; // a `fast` request answers by then with what the quick platforms found
const FULL_PAGE = 15; // a pill's own order that finds fewer than this leaves room for the platform's best matches
// One platform's results for (query, sort, page), shared by every reader and by "all" and single-platform searches.
// Platforms read through one logged-in account (X allows 50 searches per 15 min) keep results longer.
const PLATFORM_TTL_MS = 10 * 60_000;
const ACCOUNT_TTL_MS = 30 * 60_000;
const ACCOUNT_PLATFORMS: ReadonlySet<Platform> = new Set(["x", "instagram", "facebook", "quora", "reddit"]);
const STALE_MS = 2 * 60 * 60_000; // served when the platform fails (rate limit, busy archive) instead of the error
const PLATFORM_CACHE_MAX = 300;

interface LiveResult {
  platform: Platform;
  items: NewsItem[];
  error: string | null;
}

/** A page being built: `full` once every platform answered; `preview` is what has arrived so far. */
interface PageRun {
  full: Promise<SearchPage>;
  preview: () => SearchPage;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`timed out after ${Math.round(ms / 1000)}s`)), ms).unref()),
  ]);
}

/**
 * Search = matching stories already collected (instant) + live search on each platform that has one.
 * Results are cached for two minutes per (query, filter, pill, page) to avoid hammering the platforms;
 * Latest keeps one newest-first merge per (query, filter) while the reader scrolls.
 * The page after the one served is built in the background, so scrolling rarely waits.
 */
export class Searcher {
  private cache = new Map<string, { at: number; run: PageRun }>();
  private latestRuns = new Map<string, { created: number; at: number; merge: LatestMerge }>();
  private platformCaches = new Map<Platform, SearchCache<RawItem[]>>();
  // each query's matches, for all its pages; keyed by the list searched: a rescore makes a new list, so no match outlives its story
  private matched = new WeakMap<readonly NewsItem[], Map<string, readonly NewsItem[]>>();

  constructor(
    private readonly store: NewsStore,
    private readonly sources: Partial<Record<Platform, SourceDef>>,
    private readonly now: () => number = Date.now,
  ) {}

  private searchable(filter: Filter): Platform[] {
    return (filter === "all" ? this.store.platforms() : [filter]).filter((p) => this.sources[p]?.search);
  }

  private poolMatches(query: string, filter: Filter, sort: Sort): readonly NewsItem[] {
    const items = this.store.items(filter, undefined, sort);
    let byQuery = this.matched.get(items);
    if (!byQuery) this.matched.set(items, (byQuery = new Map()));
    let found = byQuery.get(query);
    if (!found) {
      found = filterByQuery(items, (i) => `${i.title} ${i.description} ${i.author}`, query);
      remember(byQuery, query, found, CACHE_MAX);
    }
    return found;
  }

  /** One platform's answer in one order. */
  private async searchPlatform(platform: Platform, query: string, page: number, sort: Sort, ms = SEARCH_TIMEOUT_MS): Promise<RawItem[]> {
    const key = `${sort}\u0000${page}\u0000${query.trim().toLowerCase()}`;
    // urgently: a reader is waiting, so its requests go ahead of feed polling on the rate-limited queues
    // the reader waits at most SEARCH_TIMEOUT_MS; a slower search (a busy archive, a backup) still finishes into the
    // cache, so the same search a moment later answers at once
    return withTimeout(this.platformCache(platform).get(key, () => urgently(() => this.sources[platform]!.search!(query, page, sort))), ms);
  }

  /** The order a pill asks a platform for: its own; for the pills about now (Top today, Rising) else the newest posts; else the best matches. */
  private orderFor(platform: Platform, sort: Sort): Sort {
    const orders = this.sources[platform]!.orders ?? [];
    if (orders.includes(sort)) return sort;
    return (sort === "top" || sort === "rising") && orders.includes("latest") ? "latest" : "hot";
  }

  /**
   * One platform's live results for a pill, scored together. The best matches of all time come along, page by page, only
   * where the pill's own order failed or left its first page thin: a quiet topic. No age cut: like each platform's own
   * search; heat ranks recent, active posts first.
   */
  private async live(platform: Platform, query: string, page: number, sort: Sort): Promise<LiveResult> {
    const order = this.orderFor(platform, sort);
    const deadline = Date.now() + SEARCH_TIMEOUT_MS; // for both reads together
    const read = async (n: number, by: Sort) => {
      const [result] = await Promise.allSettled([this.searchPlatform(platform, query, n, by, Math.max(QUICK_MS, deadline - Date.now()))]);
      return result;
    };
    const reads = [await read(page, order)];
    if (order !== "hot") {
      const first = page === 0 ? reads[0]! : await read(0, order); // remembered: no request
      if (first.status === "rejected" || first.value.length < FULL_PAGE) reads.push(await read(page, "hot"));
    }
    const failed = reads.find((r): r is PromiseRejectedResult => r.status === "rejected");
    return {
      platform,
      items: scoreItems(reads.flatMap((r) => (r.status === "fulfilled" ? r.value : [])), new Map(), this.now()),
      error: failed ? errorText(failed.reason) : null,
    };
  }

  private platformCache(platform: Platform): SearchCache<RawItem[]> {
    let cache = this.platformCaches.get(platform);
    if (!cache) {
      const ttlMs = ACCOUNT_PLATFORMS.has(platform) ? ACCOUNT_TTL_MS : PLATFORM_TTL_MS;
      cache = new SearchCache<RawItem[]>({ ttlMs, staleMs: STALE_MS, max: PLATFORM_CACHE_MAX }, this.now);
      this.platformCaches.set(platform, cache);
    }
    return cache;
  }

  /**
   * hot: best match first (most keywords in the title), then by heat. latest: newest first across every page.
   * `fast`: if the page is not ready within QUICK_MS, answer with what has arrived (`partial`, the platforms still
   * searching in `pending`); the page keeps building, so asking again returns it.
   */
  async search(query: string, filter: Filter, page: number, sort: Sort = "hot", fast = false): Promise<SearchPage> {
    const result = await this.ranked(query, filter, page, sort, fast);
    // rising, top and discussed put each page in their own order
    return sort === "hot" || sort === "latest" ? result : { ...result, items: [...result.items].sort(orderOf(sort, this.now())) };
  }

  private async ranked(query: string, filter: Filter, page: number, sort: Sort, fast: boolean): Promise<SearchPage> {
    const run = this.run(query, filter, page, sort);
    if (fast) {
      const quick = await Promise.race([run.full, new Promise<null>((r) => setTimeout(() => r(null), QUICK_MS).unref())]);
      const preview = quick ?? run.preview();
      if (quick || preview.items.length > 0) return quick ? this.served(quick, query, filter, page, sort) : preview;
    }
    return this.served(await run.full, query, filter, page, sort);
  }

  private served(result: SearchPage, query: string, filter: Filter, page: number, sort: Sort): SearchPage {
    if (result.hasMore && result.items.length > 0) void this.run(query, filter, page + 1, sort).full.catch(() => undefined); // next page, ready when the reader scrolls
    return result;
  }

  private run(query: string, filter: Filter, page: number, sort: Sort): PageRun {
    return sort === "latest" ? this.latest(query, filter, page) : this.matches(query, filter, page, sort);
  }

  private matches(query: string, filter: Filter, page: number, sort: Sort): PageRun {
    const key = `${sort}\u0000${filter}\u0000${page}\u0000${query.toLowerCase()}`;
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < CACHE_TTL_MS) return hit.run;

    const pool = this.poolMatches(query, filter, sort);
    const platforms = this.searchable(filter);
    const arrived: LiveResult[] = [];
    const build = (): SearchPage => {
      const poolSlice = pool.slice(page * POOL_PAGE, (page + 1) * POOL_PAGE);
      const liveItems = arrived.flatMap((r) => r.items);
      const errors = arrived.flatMap((r) => (r.error ? [{ platform: r.platform, error: r.error }] : []));
      const items = dedupe([...poolSlice, ...liveItems]);
      // titles only: long 4chan threads and posts contain a query's words scattered through unrelated text
      // ties: the query as a name ("Ado") before the same word in lower case ("without further ado")
      // the query's own channel or account ("Ado") counts as a full match and leads its ties
      const own = new Set(items.filter((i) => isAuthor(i.author, query)).map((i) => i.id));
      const full = keywords(query).length;
      const score = new Map(items.map((i) => [i.id, (own.has(i.id) ? full : relevance(i.title, query)) * 3 + Number(hasTyped(i.title, query)) + namedMatch(i.title, query)]));
      return {
        items: items.sort((a, b) => score.get(b.id)! - score.get(a.id)! || Number(own.has(b.id)) - Number(own.has(a.id)) || byHeat(a, b)),
        hasMore: pool.length > (page + 1) * POOL_PAGE || liveItems.length > 0 || errors.length > 0, // a platform that failed may have more
        errors,
      };
    };
    const full = Promise.all(
      platforms.map(async (platform) => {
        arrived.push(await this.live(platform, query, page, sort));
      }),
    ).then(build);
    const run: PageRun = {
      full,
      preview: () => ({ ...build(), hasMore: true, partial: true, pending: platforms.filter((p) => !arrived.some((r) => r.platform === p)) }),
    };
    remember(this.cache, key, { at: this.now(), run }, CACHE_MAX);
    // a page with a failed platform is not kept: the next reader asks that platform again
    void full.then((result) => result.errors.length > 0 && this.cache.get(key)?.run === run && this.cache.delete(key), () => this.cache.delete(key));
    return run;
  }

  private latest(query: string, filter: Filter, page: number): PageRun {
    const key = `${filter}\u0000${query.toLowerCase()}`;
    const run = this.latestRuns.get(key);
    // a new search (page 0) starts over after CACHE_TTL_MS; scrolling keeps its merge while the reader is active
    const stale = !run || this.now() - run.at >= LATEST_TTL_MS || (page === 0 && this.now() - run.created >= CACHE_TTL_MS);
    if (!stale) {
      this.latestRuns.set(key, { ...run, at: this.now() });
      return { full: run.merge.page(page), preview: () => run.merge.preview() };
    }
    const pool = this.poolMatches(query, filter, "latest");
    const reads: Partial<Record<StreamKey, StreamRead>> = {
      pool: async (p) => pool.slice(p * POOL_PAGE, (p + 1) * POOL_PAGE),
      ...Object.fromEntries(this.searchable(filter).map((platform) => [platform, async (p: number) => scoreItems(await this.searchPlatform(platform, query, p, "latest"), new Map(), this.now())])),
    };
    const merge = new LatestMerge(reads);
    remember(this.latestRuns, key, { created: this.now(), at: this.now(), merge }, LATEST_MAX);
    return { full: merge.page(page), preview: () => merge.preview() };
  }
}
