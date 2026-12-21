import { extensionInstagramSearch, extensionRedditSearch, hasExtension } from "./extension";
import type { FeedPage, Filter, Platform, SearchPage, Sort, Story, SuggestPage } from "./types";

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
  const server = (): Promise<SearchPage> => getJson<SearchPage>("/api/search", { q: query, platform: filter, page: String(page), sort, ...(fast ? { fast: "1" } : {}) }, signal);
  const viaExtension = hasExtension() && page === 0;
  if (filter === "instagram" && hasExtension()) {
    try {
      return await extensionInstagramSearch(query, page);
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      console.warn(`[extension] Instagram search failed, using the server: ${why}`);
      // the server's own Instagram error says nothing about the reader's login: when it finds nothing too, report the extension's
      const page = await server();
      return page.items.length > 0 ? page : { ...page, errors: [{ platform: "instagram", error: why }] };
    }
  }
  // "All": the reader's Instagram posts on the topic join the server's results (not on the quick first look)
  if (filter === "all" && viaExtension && !fast) {
    const [found, insta] = await Promise.allSettled([server(), extensionInstagramSearch(query)]);
    if (found.status === "rejected") throw found.reason;
    if (insta.status === "rejected") return { ...found.value, errors: [...found.value.errors, { platform: "instagram", error: insta.reason instanceof Error ? insta.reason.message : String(insta.reason) }] };
    return { ...found.value, items: spread(found.value.items, insta.value.items) };
  }
  return server();
}

/** `extra` posts placed evenly through `items`. */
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
