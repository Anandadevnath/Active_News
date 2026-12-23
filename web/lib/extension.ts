"use client";

import { useSyncExternalStore } from "react";

import { safeguardOn } from "./safeguard";
import type { FeedPage, Filter, NewsItem, Platform, SearchPage, Sort, SourceStatus } from "./types";

// The Active News browser extension (extension/ in the repo) reads X, Instagram, Facebook, Quora and Reddit with the reader's own
// logins, in the reader's browser: those come only from it. It also reads the reader's own YouTube feed, in place of the server's.
export type LivePlatform = "x" | "instagram" | "facebook" | "quora" | "reddit" | "youtube";
export const EXTENSION_ONLY: readonly Platform[] = ["x", "instagram", "facebook", "quora", "reddit"];

const EXTENSION_TIMEOUT_MS = 60_000; // its requests wait their turn a few seconds apart
const FEED_TIMEOUT_MS: Record<LivePlatform, number> = { x: 300_000, instagram: 300_000, facebook: 300_000, quora: 300_000, reddit: 300_000, youtube: 60_000 }; // X and Instagram sign in first; they may wait out a rate limit (up to ~4 min) before they answer
// live posts kept ready beyond what is shown, so the next page swaps in at once; few for Instagram, whose reads are scarce
const LIVE_AHEAD: Record<LivePlatform, number> = { x: 10, instagram: 2, facebook: 2, quora: 2, reddit: 10, youtube: 10 };
const EXTRAS: Partial<Record<LivePlatform, number>> = { x: 3, instagram: 2, facebook: 2, quora: 2, reddit: 2, youtube: 6 }; // mixed into each page of "All"

interface LiveFeed {
  platform: LivePlatform;
  sort: Sort;
  queue: NewsItem[];
  after: string | null;
  done: boolean; // the platform ran out, or the extension failed
  error: string | null;
  errorAt: number;
  loading: Promise<void> | null;
  turn: Promise<unknown>; // pages take posts in order
}
// live feed posts from the extension for one platform, visit (seed) and sort
const lives = new Map<string, LiveFeed>();

export function hasExtension(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.activeNewsExtension === "1";
}

const noSubscribe = () => () => {};
/** Whether the extension is installed; false while rendering on the server, so the first render matches it. */
export function useHasExtension(): boolean {
  return useSyncExternalStore(noSubscribe, hasExtension, () => false);
}

const BROWSER_STATUS = new Map<Platform, SourceStatus>(
  EXTENSION_ONLY.map((p) => [p, { platform: p, count: 0, error: null, updatedAt: null, refreshing: false, exhausted: false }]),
);

/** The server's platform statuses, plus X and Instagram when only the extension reads them. */
export function withExtensionPlatforms(statuses: Partial<Record<Platform, SourceStatus>>): Partial<Record<Platform, SourceStatus>> {
  const added = EXTENSION_ONLY.filter((p) => !statuses[p]).map((p) => [p, BROWSER_STATUS.get(p)!]);
  return added.length ? { ...statuses, ...Object.fromEntries(added) } : statuses;
}

/** Whether a status stands for a platform only this browser's extension reads (it has no server count or time). */
export const readInBrowser = (s: SourceStatus | undefined): boolean => s !== undefined && BROWSER_STATUS.get(s.platform) === s;

function askExtension(platform: LivePlatform, request: Record<string, unknown>, timeoutMs = EXTENSION_TIMEOUT_MS): Promise<{ items: NewsItem[]; after: string | null }> {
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
      else resolve({ items: msg.items.filter((i) => isItemOf(platform, i)), after: typeof msg.after === "string" ? msg.after : null });
    }
    window.addEventListener("message", onMessage);
    window.postMessage({ ...request, platform, id, safeguard: safeguardOn() }, window.location.origin);
  });
}

function isItemOf(platform: LivePlatform, i: unknown): i is NewsItem {
  const item = i as Partial<NewsItem> | null;
  return item?.platform === platform && typeof item.id === "string" && typeof item.title === "string" && typeof item.url === "string";
}

type Cursors = Map<string, (string | null)[]>; // search -> the extension's cursor for each page
const EMPTY_PAGES = 3; // a filtered page can come back empty with more behind it: look this far before ending

async function pagedSearch(cursors: Cursors, key: string, platform: LivePlatform, query: string, sort: Sort, page: number): Promise<SearchPage> {
  const afters = page === 0 ? [null] : cursors.get(key);
  if (!afters || afters.length <= page) throw new Error(`page ${page} was not reached through the extension`);
  let after: string | null = afters[page] ?? null;
  let items: NewsItem[] = [];
  for (let n = 0; n < EMPTY_PAGES; n += 1) {
    ({ items, after } = await askExtension(platform, { type: "active-news:search", query, sort, after }, FEED_TIMEOUT_MS[platform]));
    if (items.length > 0 || after === null) break;
  }
  afters[page + 1] = after;
  cursors.set(key, afters);
  return { items, hasMore: after !== null && items.length > 0, errors: [] };
}

const instagramAfters: Cursors = new Map();

/** A topic searched on Instagram with the reader's own login: Instagram's post search, else the topic's top accounts. */
export function extensionInstagramSearch(query: string, page = 0): Promise<SearchPage> {
  return pagedSearch(instagramAfters, query, "instagram", query, "hot", page);
}

type XPage = { sort: Sort; after: string | null };
const xPages = new Map<string, XPage[]>(); // query+sort -> where each page starts

/** A topic searched on X with the reader's own login (Top, or Latest for newest first), paged by X's cursor. When Top runs out, Latest carries on. */
export async function extensionXSearch(query: string, page: number, sort: Sort): Promise<SearchPage> {
  const key = `${sort}\u0000${query}`;
  const pages = page === 0 ? [{ sort, after: null }] : xPages.get(key);
  const at = pages?.[page];
  if (!pages || !at) throw new Error(`page ${page} was not reached through the extension`);
  const ask = ({ sort, after }: XPage) => askExtension("x", { type: "active-news:search", query, sort, after }, FEED_TIMEOUT_MS.x);
  let { items, after } = await ask(at);
  let next: XPage | null = after === null ? null : { sort: at.sort, after };
  if (!next && at.sort !== "latest") {
    next = { sort: "latest", after: null };
    if (items.length === 0) {
      ({ items, after } = await ask(next));
      next = after === null ? null : { sort: "latest", after };
    }
  }
  if (next) pages[page + 1] = next;
  xPages.set(key, pages);
  return { items, hasMore: next !== null, errors: [] };
}

/** The reader's newest X posts, read anew (not from the extension's cache). */
export async function extensionNewX(): Promise<NewsItem[]> {
  return (await askExtension("x", { type: "active-news:feed", sort: "hot", after: null, fresh: true }, FEED_TIMEOUT_MS.x)).items;
}

const facebookAfters: Cursors = new Map();

/** A topic searched on Facebook with the reader's own login (Facebook's post search), paged by its cursor. */
export function extensionFacebookSearch(query: string, page = 0): Promise<SearchPage> {
  return pagedSearch(facebookAfters, query, "facebook", query, "hot", page);
}

/** The reader's newest Facebook posts, read anew (not from the extension's cache). */
export async function extensionNewFacebook(): Promise<NewsItem[]> {
  return (await askExtension("facebook", { type: "active-news:feed", sort: "hot", after: null, fresh: true }, FEED_TIMEOUT_MS.facebook)).items;
}

const quoraAfters: Cursors = new Map();

/** A topic searched on Quora with the reader's own login (Quora's answer search), paged by its cursor. */
export function extensionQuoraSearch(query: string, page = 0): Promise<SearchPage> {
  return pagedSearch(quoraAfters, query, "quora", query, "hot", page);
}

/** The reader's newest Quora stories, read anew (not from the extension's cache). */
export async function extensionNewQuora(): Promise<NewsItem[]> {
  return (await askExtension("quora", { type: "active-news:feed", sort: "hot", after: null, fresh: true }, FEED_TIMEOUT_MS.quora)).items;
}

const redditAfters: Cursors = new Map();

/** A topic searched on Reddit with the reader's own login (by relevance, or newest first for Latest), paged by its cursor. */
export function extensionRedditSearch(query: string, page: number, sort: Sort): Promise<SearchPage> {
  return pagedSearch(redditAfters, `${sort}\u0000${query}`, "reddit", query, sort, page);
}

/** The reader's newest Reddit posts, read anew (not from the extension's cache). */
export async function extensionNewReddit(): Promise<NewsItem[]> {
  return (await askExtension("reddit", { type: "active-news:feed", sort: "hot", after: null, fresh: true }, FEED_TIMEOUT_MS.reddit)).items;
}

const youtubeAfters: Cursors = new Map();

/** A topic searched on YouTube with the reader's own login, paged by its cursor. */
export function extensionYoutubeSearch(query: string, page = 0): Promise<SearchPage> {
  if (page === 0) youtubeAfters.delete(query); // a failed first page must not leave an older search's cursors behind
  return pagedSearch(youtubeAfters, query, "youtube", query, "hot", page);
}

/** Whether a later page of this search continues the extension's, so it is not the server's to answer. */
export const reachedByExtension = (query: string, page: number): boolean => youtubeAfters.get(query)?.[page] != null;

// YouTube alone has a server feed to fall back on. Where each visit's tab gets its pages is decided on its first page and
// kept, so later pages never jump between the reader's feed and the server's.
const youtubeFromServer = new Set<string>();
let youtubeOwn = false; // the last YouTube read was the reader's own, so the server's errors and counts are not about it
export const readingOwnYoutube = (): boolean => youtubeOwn;

/** A page of the reader's own YouTube home feed; null = use the server's (no extension, signed out, or it failed). */
export async function extensionYoutubePage(seed: number, sort: Sort, limit: number): Promise<FeedPage | null> {
  const key = `${seed}:${sort}`;
  // home recommendations are only "Being discussed": the other orders are the server's
  if (sort !== "hot" || !hasExtension() || youtubeFromServer.has(key)) {
    youtubeOwn = false;
    return null;
  }
  const live = liveFor("youtube", seed, sort);
  const started = live.after !== null || live.queue.length > 0;
  try {
    return await extensionFeedPage("youtube", seed, sort, limit);
  } catch (err) {
    if (started) throw err; // the reader's feed is on screen: offer "Try again", not other videos under it
    youtubeFromServer.add(key);
    return null;
  }
}

/** The reader's newest Instagram posts, read anew (not from the extension's cache): what has arrived since the page loaded. */
export async function extensionNewInstagram(): Promise<NewsItem[]> {
  return (await askExtension("instagram", { type: "active-news:feed", sort: "hot", after: null, fresh: true }, FEED_TIMEOUT_MS.instagram)).items;
}

function liveFor(platform: LivePlatform, seed: number, sort: Sort): LiveFeed {
  const key = `${platform}:${seed}:${sort}`;
  let live = lives.get(key);
  if (!live) {
    for (const k of lives.keys()) if (k.startsWith(`${platform}:`)) lives.delete(k); // a new visit or sort: the old queue is never asked for again
    live = { platform, sort, queue: [], after: null, done: false, error: null, errorAt: 0, loading: null, turn: Promise.resolve() };
    lives.set(key, live);
  }
  return live;
}

/** Reads the next live page through the extension unless one is on its way; never rejects. */
function loadLive(live: LiveFeed): Promise<void> {
  live.loading ??= askExtension(live.platform, { type: "active-news:feed", sort: live.sort, after: live.after }, FEED_TIMEOUT_MS[live.platform])
    .then(({ items, after }) => {
      live.queue.push(...items);
      live.after = after;
      live.done = after === null;
      if (live.platform === "youtube") youtubeOwn = true;
    })
    .catch((err: unknown) => {
      live.done = true; // no waiting on every page: the server's posts (or an error to retry) from here on
      live.error = err instanceof Error ? err.message : String(err);
      live.errorAt = Date.now();
      if (live.platform === "youtube") youtubeOwn = false;
      console.warn(`[extension] live ${live.platform} feed failed: ${live.error}`);
    })
    .finally(() => (live.loading = null));
  return live.loading;
}

const LIVE: readonly LivePlatform[] = [...(EXTENSION_ONLY as readonly LivePlatform[]), "youtube"];
const livePlatforms = (filter: Filter): LivePlatform[] => (filter === "all" ? [...LIVE] : (LIVE as readonly Filter[]).includes(filter) ? [filter as LivePlatform] : []);

/** Starts reading the live platforms of this feed while the server page loads, so neither waits for the other. */
export function prefetchLive(filter: Filter, seed: number, sort: Sort, hidden: readonly string[] = []): void {
  if (!hasExtension()) return;
  for (const platform of livePlatforms(filter)) {
    if (platform === "youtube" && sort !== "hot") continue;
    if (filter === "all" && hidden.includes(platform)) continue; // no reading an account to throw it away
    const live = liveFor(platform, seed, sort);
    if (!live.done && live.queue.length < LIVE_AHEAD[platform]) void loadLive(live);
  }
}

const RETRY_AFTER_MS = 5_000; // a Retry click reads again; a page asked for right after the failure does not

/** Takes up to n queued posts in page order, reading more while there are none; `retry` clears an earlier failure. */
function take(live: LiveFeed, n: number, retry: boolean): Promise<NewsItem[]> {
  const taken = live.turn.then(async () => {
    if (retry && live.error && live.queue.length === 0 && Date.now() - live.errorAt > RETRY_AFTER_MS) Object.assign(live, { done: false, error: null });
    while (live.queue.length === 0 && !live.done) await loadLive(live);
    const items = live.queue.splice(0, n);
    if (!live.done && live.queue.length < LIVE_AHEAD[live.platform]) void loadLive(live); // ready for the next page
    return items;
  });
  live.turn = taken;
  return taken;
}

/** A page of the X or Instagram tab, read entirely through the extension. */
export async function extensionFeedPage(platform: LivePlatform, seed: number, sort: Sort, limit: number): Promise<FeedPage> {
  const live = liveFor(platform, seed, sort);
  const items = await take(live, limit, true);
  if (items.length === 0 && live.error) throw new Error(live.error);
  return { items, hasMore: !(live.done && live.queue.length === 0), total: 0 };
}

/** A few X and Instagram posts to mix into a page of "All"; none when the extension cannot read them. */
export async function extensionExtras(seed: number, sort: Sort, platforms: readonly Platform[] = EXTENSION_ONLY): Promise<NewsItem[]> {
  if (!hasExtension()) return [];
  const asked = platforms.filter((p) => p !== "youtube" || sort === "hot");
  const lists = await Promise.all(asked.map((p) => take(liveFor(p as LivePlatform, seed, sort), EXTRAS[p as LivePlatform] ?? 0, false)));
  const out: NewsItem[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i += 1) for (const l of lists) if (l[i]) out.push(l[i]!);
  return out;
}
