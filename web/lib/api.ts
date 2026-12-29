import { LIVE, extensionProfile, extensionSearch, readsProfiles, hasExtension, hasServerFeed, isExtensionOnly, reachedByExtension, type LivePlatform } from "./extension";
import { errorText } from "./format";
import { hiddenKeys } from "./hidden";
import type { ProfileOf } from "./story";
import { PLATFORMS, postOrder, type FeedPage, type Filter, type Kind, type NewsItem, type Platform, type SearchPage, type Sort, type Story, type SuggestPage } from "./types";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

/** The request never got an answer from the server: worth asking again by itself. */
export const UNREACHABLE = "The news server cannot be reached right now.";
// the server itself waits up to 30 s for a platform
const TIMEOUT_MS = 40_000;
const EXTENSION_WAIT_MS = 20_000; // "All" search: the longest one platform of the reader's is waited for

async function request<T>(path: string, params: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const resp = await fetch(`${API_URL}${path}?${new URLSearchParams(params)}`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, cache: "no-store" }).catch((err: unknown) => {
    if (signal?.aborted) throw err;
    throw new Error(UNREACHABLE);
  });
  const body = (await resp.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!resp.ok) throw new Error(body?.error ?? ([502, 503, 504].includes(resp.status) ? UNREACHABLE : `The news server answered ${resp.status}.`));
  if (!body) throw new Error("The news server sent an unexpected response.");
  return body;
}

async function getJson<T extends { items: unknown }>(path: string, params: Record<string, string>, signal?: AbortSignal): Promise<T & { dropped?: number }> {
  const body = await request<T>(path, params, signal);
  if (!Array.isArray(body.items)) throw new Error("The news server sent an unexpected response.");
  // a server deployed before or after the site can send a platform this build cannot draw
  const items = (body.items as { platform: Platform }[]).filter((i) => PLATFORMS.includes(i.platform));
  // `dropped` keeps the feed's offset counting in the server's stories, so the next page does not overlap
  return { ...body, items, dropped: body.items.length - items.length };
}

/** `seed` picks this visit's order; keep it for every page of one visit so paging stays consistent. */
export function getFeed(filter: Filter, offset: number, limit: number, seed: number, sort: Sort, signal?: AbortSignal, kind?: Kind): Promise<FeedPage & { dropped?: number }> {
  return getJson<FeedPage>(
    "/api/feed",
    { platform: filter, offset: String(offset), limit: String(limit), seed: String(seed), sort, ...(kind ? { kind } : {}) },
    signal,
  );
}

export function newSeed(): number {
  return Math.floor(Math.random() * 2_147_483_647);
}

const held = new Map<string, NewsItem[]>(); // "All" searches, newest first: the reader's own posts older than every page shown so far

/** The reader's own posts among a page of the server's, in the pill's order. Newest first, one older than the page waits for the page it belongs on. */
function merge(query: string, page: SearchPage, own: readonly NewsItem[], sort: Exclude<Sort, "hot">): NewsItem[] {
  const all = [...page.items, ...own].sort(postOrder(sort, Date.now()));
  const last = page.items.at(-1);
  const end = sort === "latest" && page.hasMore && last ? all.indexOf(last) + 1 : all.length;
  if (end < all.length) held.set(query, all.slice(end));
  else held.delete(query);
  return all.slice(0, end);
}

/** `fast`: answer within ~1.5s with what the quick platforms found (`partial`); ask again without it for the full page. */
export async function searchNews(query: string, filter: Filter, page: number, sort: Sort, fast = false, signal?: AbortSignal): Promise<SearchPage> {
  const server = (): Promise<SearchPage> => getJson<SearchPage>("/api/search", { q: query, platform: filter, page: String(page), sort, ...(fast ? { fast: "1" } : {}) }, signal);
  if (isExtensionOnly(filter) && hasExtension()) {
    try {
      return await extensionSearch(filter, query, page, sort);
    } catch (err) {
      const why = errorText(err);
      console.warn(`[extension] ${filter} search failed: ${why}`);
      // a server set up with its own X or Instagram login can answer the first page
      if (page === 0 && (filter === "x" || filter === "instagram")) {
        const result = await server().catch(() => null);
        // the server's pages do not continue into the extension's: this one is all, and the reader is told why
        if (result && result.items.length > 0) return { ...result, hasMore: false, errors: [...result.errors.filter((e) => e.platform !== filter), { platform: filter, error: why }] };
      }
      throw err; // shown with "Try again": an empty answer would read as the end of the results
    }
  }
  // YouTube and Threads: the reader's own best matches, else the server's. YouTube's pills about dates stay with the server, which asks by upload date.
  if ((filter === "threads" || (filter === "youtube" && sort === "hot")) && hasExtension() && (page === 0 || reachedByExtension(filter, query, page, sort))) {
    try {
      return await extensionSearch(filter, query, page, sort);
    } catch (err) {
      if (page > 0) throw err;
      console.warn(`[extension] ${filter} search failed: ${errorText(err)}`);
      return server();
    }
  }
  if (filter !== "all" || !hasExtension()) return server();
  // "All": the reader's own posts on the topic join the server's first page (not on the quick first look)
  const hidden = hiddenKeys(); // a hidden source is not searched: no reading an account to throw the posts away
  const asked: LivePlatform[] = page > 0 || fast ? [] : LIVE.filter((p) => !hidden.includes(p) && (!hasServerFeed(p) || sort === "hot"));
  // a slow platform must not hold back the others: its posts are left out of this page
  const inTime = <R>(read: Promise<R>) => Promise.race([read, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("The extension did not answer in time")), EXTENSION_WAIT_MS))]);
  const [found, ...own] = await Promise.allSettled([server(), ...asked.map((p) => inTime(extensionSearch(p, query, 0, sort)))]);
  if (found.status === "rejected") throw found.reason;
  // the extension reads these with the reader's own login: the server lacking its own cookies is not the reader's problem
  let errors = found.value.errors.filter((e) => !isExtensionOnly(e.platform));
  let items = found.value.items;
  const posts = new Map<LivePlatform, NewsItem[]>();
  asked.forEach((platform, i) => {
    const result = own[i]!;
    if (result.status === "fulfilled") posts.set(platform, result.value.items);
    else if (!hasServerFeed(platform)) errors.push({ platform, error: errorText(result.reason) });
  });
  // the reader's own results replace the server's; without them the server's stay, with nothing to report
  for (const [platform, own] of posts) {
    if (!hasServerFeed(platform) || own.length === 0) continue;
    items = items.filter((i) => i.platform !== platform);
    errors = errors.filter((e) => e.platform !== platform);
  }
  if (sort === "hot") for (const list of posts.values()) items = spread(items, list);
  else if (!fast) items = merge(query, { ...found.value, items }, page > 0 ? (held.get(query) ?? []) : [...posts.values()].flat(), sort);
  return { ...found.value, items, errors };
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

export interface ProfilePage {
  name: string;
  avatar?: string;
  items: NewsItem[];
  hasMore: boolean;
}

const profileCursors = new Map<string, (string | null)[]>(); // profile -> where each of its pages starts, as the extension told

/** One page of the posts of whoever posted the story at `url`: from the reader's extension where only a login reads them, else from the server. */
export async function getProfile({ platform, url, author }: ProfileOf, page: number, signal?: AbortSignal): Promise<ProfilePage> {
  if (platform !== "youtube" && LIVE.includes(platform as LivePlatform)) {
    if (!readsProfiles(platform)) throw new Error("Add or update the Active News extension, then reload this page to see this profile.");
    const key = `${platform}\u0000${url}`;
    const starts = page === 0 ? [null] : (profileCursors.get(key) ?? [null]);
    const found = await extensionProfile(platform, url, author, starts[page] ?? null);
    starts[page + 1] = found.after;
    profileCursors.set(key, starts);
    const name = author.split(" · ").at(-1) ?? author; // Reddit: "r/sub · u/name"
    // a repost carries its own writer's picture
    const own = platform === "reddit" ? undefined : found.items.find((i) => i.author === author);
    return { name, avatar: own?.avatar, items: found.items, hasMore: found.after !== null && found.items.length > 0 };
  }
  return getJson<ProfilePage>("/api/profile", { platform, url, author, page: String(page) }, signal);
}
