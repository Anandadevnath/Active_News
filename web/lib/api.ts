import { EXTENSION_ONLY, extensionFacebookSearch, extensionInstagramSearch, extensionQuoraSearch, extensionRedditSearch, extensionXSearch, extensionYoutubeSearch, hasExtension, reachedByExtension } from "./extension";
import { hiddenKeys } from "./hidden";
import type { FeedPage, Filter, Kind, Platform, SearchPage, Sort, Story, SuggestPage } from "./types";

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
export function getFeed(filter: Filter, offset: number, limit: number, seed: number, sort: Sort, signal?: AbortSignal, kind?: Kind): Promise<FeedPage> {
  return getJson<FeedPage>(
    "/api/feed",
    { platform: filter, offset: String(offset), limit: String(limit), seed: String(seed), sort, ...(kind ? { kind } : {}) },
    signal,
  );
}

export function newSeed(): number {
  return Math.floor(Math.random() * 2_147_483_647);
}

/** `fast`: answer within ~1.5s with what the quick platforms found (`partial`); ask again without it for the full page. */
export async function searchNews(query: string, filter: Filter, page: number, sort: Sort, fast = false, signal?: AbortSignal): Promise<SearchPage> {
  const server = (): Promise<SearchPage> => getJson<SearchPage>("/api/search", { q: query, platform: filter, page: String(page), sort, ...(fast ? { fast: "1" } : {}) }, signal);
  const viaExtension = hasExtension() && page === 0;
  const own: Partial<Record<Filter, () => Promise<SearchPage>>> = {
    x: () => extensionXSearch(query, page, sort),
    instagram: () => extensionInstagramSearch(query, page),
    facebook: () => extensionFacebookSearch(query, page),
    quora: () => extensionQuoraSearch(query, page),
    reddit: () => extensionRedditSearch(query, page, sort),
  };
  if (own[filter] && hasExtension()) {
    try {
      return await own[filter]();
    } catch (err) {
      console.warn(`[extension] ${filter} search failed: ${err instanceof Error ? err.message : String(err)}`);
      // a server set up with its own X or Instagram login can answer the first page
      if (page === 0 && (filter === "x" || filter === "instagram")) {
        const result = await server().catch(() => null);
        const why = err instanceof Error ? err.message : String(err);
        // the server's pages do not continue into the extension's: this one is all, and the reader is told why
        if (result && result.items.length > 0) return { ...result, hasMore: false, errors: [...result.errors.filter((e) => e.platform !== filter), { platform: filter, error: why }] };
      }
      throw err; // shown with "Try again": an empty answer would read as the end of the results
    }
  }
  // YouTube: the reader's own results, else the server's. Newest-first stays with the server, which reads upload windows.
  if (filter === "youtube" && hasExtension() && sort !== "latest" && (page === 0 || reachedByExtension(query, page))) {
    try {
      return await extensionYoutubeSearch(query, page);
    } catch (err) {
      if (page > 0) throw err;
      console.warn(`[extension] youtube search failed: ${err instanceof Error ? err.message : String(err)}`);
      return server();
    }
  }
  // "All": the reader's Instagram and X posts on the topic join the server's results (not on the quick first look)
  if (filter === "all" && viaExtension && !fast) {
    // a hidden source is not searched: no reading an account to throw the posts away
    const hidden = hiddenKeys();
    const read = (platform: Platform, search: () => Promise<SearchPage>): Promise<SearchPage> => (hidden.includes(platform) ? Promise.resolve({ items: [], hasMore: false, errors: [] }) : search());
    const [found, insta, tweets, fb, quora, reddit, youtube] = await Promise.allSettled([
      server(),
      read("instagram", () => extensionInstagramSearch(query)),
      read("x", () => extensionXSearch(query, 0, sort)),
      read("facebook", () => extensionFacebookSearch(query)),
      read("quora", () => extensionQuoraSearch(query)),
      read("reddit", () => extensionRedditSearch(query, 0, sort)),
      sort === "latest" ? Promise.reject(new Error("the server's")) : read("youtube", () => extensionYoutubeSearch(query)),
    ]);
    if (found.status === "rejected") throw found.reason;
    const errors = found.value.errors.filter((e) => !EXTENSION_ONLY.includes(e.platform)); // their own searches report below
    let items = found.value.items;
    // the reader's own YouTube results replace the server's; without them the server's stay, with nothing to report
    const mine = youtube.status === "fulfilled" ? youtube.value.items : [];
    if (mine.length > 0) items = spread(items.filter((i) => i.platform !== "youtube"), mine);
    for (const [platform, result] of [["instagram", insta], ["x", tweets], ["facebook", fb], ["quora", quora], ["reddit", reddit]] as const) {
      if (result.status === "fulfilled") items = spread(items, result.value.items);
      else errors.push({ platform, error: result.reason instanceof Error ? result.reason.message : String(result.reason) });
    }
    return { ...found.value, items, errors: mine.length > 0 ? errors.filter((e) => e.platform !== "youtube") : errors };
  }
  const result = await server();
  if (filter !== "all" || !hasExtension()) return result;
  // the extension reads these with the reader's own login: the server lacking its own cookies is not the reader's problem
  return { ...result, errors: result.errors.filter((e) => !EXTENSION_ONLY.includes(e.platform)) };
}

function spread<T>(items: T[], extra: T[]): T[] {
  const out = [...items];
  extra.forEach((item, j) => out.splice(Math.min(out.length, Math.floor(((j + 1) * out.length) / (extra.length + 1)) + j), 0, item));
  return out;
}

/** Titles from the already-collected stories that continue the typed words; instant, so it can follow every pause in typing. */
export function suggestNews(query: string, filter: Filter, signal?: AbortSignal): Promise<SuggestPage> {
  return request<SuggestPage>("/api/suggest", { q: query, platform: filter }, signal);
}

/** A story's full text, linked article and discussion; `discussion` lets the server find a search result that is not in its pool. */
export function getStory(platform: Platform, url: string, discussion: string | null, signal?: AbortSignal): Promise<Story> {
  return request<Story>("/api/story", { platform, url, ...(discussion ? { discussion } : {}) }, signal);
}
