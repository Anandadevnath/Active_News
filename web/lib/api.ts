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
export function getFeed(filter: Filter, offset: number, limit: number, seed: number, sort: Sort, signal?: AbortSignal): Promise<FeedPage> {
  return getJson<FeedPage>(
    "/api/feed",
    { platform: filter, offset: String(offset), limit: String(limit), seed: String(seed), sort },
    signal,
  );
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

// The Active News browser extension (extension/ in the repo) searches Reddit with the reader's own session.
const EXTENSION_TIMEOUT_MS = 60_000; // its requests wait their turn a few seconds apart
const redditAfters = new Map<string, (string | null)[]>(); // query+sort -> Reddit's `after` token for each page

function hasExtension(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.activeNewsExtension === "1";
}

function askExtension(query: string, sort: Sort, after: string | null): Promise<{ items: NewsItem[]; after: string | null }> {
  const id = Math.random().toString(36).slice(2);
  return new Promise((resolve, reject) => {
    const done = () => {
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
    };
    const timer = setTimeout(() => (done(), reject(new Error("the extension did not answer"))), EXTENSION_TIMEOUT_MS);
    function onMessage(event: MessageEvent) {
      const msg = event.data as { type?: string; id?: string; items?: unknown; after?: unknown; error?: unknown } | null;
      if (event.source !== window || msg?.type !== "active-news:result" || msg.id !== id) return;
      done();
      if (typeof msg.error === "string") reject(new Error(msg.error));
      else if (!Array.isArray(msg.items)) reject(new Error("the extension sent an unexpected answer"));
      else resolve({ items: msg.items.filter(isRedditItem), after: typeof msg.after === "string" ? msg.after : null });
    }
    window.addEventListener("message", onMessage);
    window.postMessage({ type: "active-news:search", id, platform: "reddit", query, sort, after }, window.location.origin);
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
  const { items, after } = await askExtension(query, sort, afters[page]!);
  afters[page + 1] = after;
  redditAfters.set(key, afters);
  return { items, hasMore: after !== null, errors: [] };
}

/** Titles from the already-collected stories that continue the typed words; instant, so it can follow every pause in typing. */
export function suggestNews(query: string, filter: Filter, signal?: AbortSignal): Promise<SuggestPage> {
  return request<SuggestPage>("/api/suggest", { q: query, platform: filter }, signal);
}

/** A story's full text, linked article and discussion; `discussion` lets the server find a search result that is not in its pool. */
export function getStory(platform: Platform, url: string, discussion: string | null, signal?: AbortSignal): Promise<Story> {
  return request<Story>("/api/story", { platform, url, ...(discussion ? { discussion } : {}) }, signal);
}
