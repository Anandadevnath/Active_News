import type { FeedPage, Filter, NewsItem, Platform, SearchPage, Sort, Story, SuggestPage } from "./types";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

async function request<T>(path: string, params: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const resp = await fetch(`${API_URL}${path}?${new URLSearchParams(params)}`, { signal, cache: "no-store" });
  const body = (await resp.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!resp.ok) throw new Error(body?.error ?? `The news server answered ${resp.status}.`);
  if (!body) throw new Error("The news server sent an unexpected response.");
  return body;
}

async function getJson<T extends { items: unknown }>(path: string, params: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const body = await request<T>(path, params, signal);
  if (!Array.isArray(body.items)) throw new Error("The news server sent an unexpected response.");
  return body;
}

/** `seed` picks this visit's order; keep it for every page of one visit so paging stays consistent. */
export async function getFeed(filter: Filter, offset: number, limit: number, seed: number, sort: Sort, signal?: AbortSignal): Promise<FeedPage> {
  const page = await getJson<FeedPage>(
    "/api/feed",
    { platform: filter, offset: String(offset), limit: String(limit), seed: String(seed), sort },
    signal,
  );
  return hasExtension() ? withLiveReddit(page, seed, sort) : page;
}

export function newSeed(): number {
  return Math.floor(Math.random() * 2_147_483_647);
}

/** `fast`: answer within ~1.5s with what the quick platforms found (`partial`); ask again without it for the full page. */
export async function searchNews(query: string, filter: Filter, page: number, sort: Sort, fast = false, signal?: AbortSignal): Promise<SearchPage> {
  if (filter === "reddit" && hasExtension()) {
    try {
      return await extensionRedditSearch(query, page, sort);
    } catch (err) {
      console.warn(`[extension] Reddit search failed, using the server: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return getJson<SearchPage>("/api/search", { q: query, platform: filter, page: String(page), sort, ...(fast ? { fast: "1" } : {}) }, signal);
}

// The Active News browser extension (extension/ in the repo) reads the Reddit feed and search with the reader's own session.
const EXTENSION_TIMEOUT_MS = 60_000; // its requests wait their turn a few seconds apart
const FEED_TIMEOUT_MS = 15_000; // the feed has the server's archive posts to fall back on: wait less
const redditAfters = new Map<string, (string | null)[]>(); // query+sort -> Reddit's `after` token for each page
// live feed posts from the extension for one visit (seed) and sort: those not shown yet, and Reddit's next `after`
const liveReddit = new Map<string, { queue: NewsItem[]; after: string | null; done: boolean }>();

export function hasExtension(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.activeNewsExtension === "1";
}

function askExtension(request: Record<string, unknown>, timeoutMs = EXTENSION_TIMEOUT_MS): Promise<{ items: NewsItem[]; after: string | null }> {
  const id = Math.random().toString(36).slice(2);
  return new Promise((resolve, reject) => {
    const done = () => {
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
    };
    const timer = setTimeout(() => (done(), reject(new Error("the extension did not answer"))), timeoutMs);
    function onMessage(event: MessageEvent) {
      const msg = event.data as { type?: string; id?: string; items?: unknown; after?: unknown; error?: unknown } | null;
      if (event.source !== window || msg?.type !== "active-news:result" || msg.id !== id) return;
      done();
      if (typeof msg.error === "string") reject(new Error(msg.error));
      else if (!Array.isArray(msg.items)) reject(new Error("the extension sent an unexpected answer"));
      else resolve({ items: msg.items.filter(isRedditItem), after: typeof msg.after === "string" ? msg.after : null });
    }
    window.addEventListener("message", onMessage);
    window.postMessage({ ...request, id }, window.location.origin);
  });
}

function isRedditItem(i: unknown): i is NewsItem {
  const item = i as Partial<NewsItem> | null;
  return item?.platform === "reddit" && typeof item.id === "string" && typeof item.title === "string" && typeof item.url === "string";
}

async function extensionRedditSearch(query: string, page: number, sort: Sort): Promise<SearchPage> {
  const key = `${sort}\u0000${query}`;
  const afters = page === 0 ? [null] : redditAfters.get(key);
  if (!afters || afters.length <= page) throw new Error(`page ${page} was not reached through the extension`);
  const { items, after } = await askExtension({ type: "active-news:search", platform: "reddit", query, sort, after: afters[page]! });
  afters[page + 1] = after;
  redditAfters.set(key, afters);
  return { items, hasMore: after !== null, errors: [] };
}

/**
 * Swaps the server's archive Reddit posts on a feed page for live ones the extension reads with the reader's own
 * Reddit login, in the same slots, so the page keeps its size and the server's paging offsets stay right.
 * Archive posts stay where the extension fails or runs out.
 */
async function withLiveReddit(page: FeedPage, seed: number, sort: Sort): Promise<FeedPage> {
  const slots = page.items.flatMap((item, i) => (item.platform === "reddit" ? [i] : []));
  if (slots.length === 0) return page;
  const key = `${seed}:${sort}`;
  let live = liveReddit.get(key);
  if (!live) {
    liveReddit.clear(); // a new visit or sort: the old queue is never asked for again
    live = { queue: [], after: null, done: false };
    liveReddit.set(key, live);
  }
  try {
    while (live.queue.length < slots.length && !live.done) {
      const { items, after } = await askExtension({ type: "active-news:feed", sort, after: live.after }, FEED_TIMEOUT_MS);
      live.queue.push(...items);
      live.after = after;
      live.done = after === null;
    }
  } catch (err) {
    live.done = true; // archive posts for the rest of this visit, rather than a wait on every page
    console.warn(`[extension] live Reddit feed failed, using the server: ${err instanceof Error ? err.message : String(err)}`);
  }
  const items = [...page.items];
  for (const i of slots) {
    const next = live.queue.shift();
    if (!next) break;
    items[i] = next;
  }
  return { ...page, items };
}

/** Titles from the already-collected stories that continue the typed words; instant, so it can follow every pause in typing. */
export function suggestNews(query: string, filter: Filter, signal?: AbortSignal): Promise<SuggestPage> {
  return request<SuggestPage>("/api/suggest", { q: query, platform: filter }, signal);
}

/** A story's full text, linked article and discussion; `discussion` lets the server find a search result that is not in its pool. */
export function getStory(platform: Platform, url: string, discussion: string | null, signal?: AbortSignal): Promise<Story> {
  return request<Story>("/api/story", { platform, url, ...(discussion ? { discussion } : {}) }, signal);
}
