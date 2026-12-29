"use client";

import { useSyncExternalStore } from "react";

import { errorText } from "./format";
import { safeguardOn } from "./safeguard";
import { noSubscribe } from "./subscribe";
import { postOrder, rescored, type FeedPage, type Filter, type Kind, type NewsItem, type Platform, type SearchPage, type Sort, type SourceStatus, type Comment } from "./types";

// The Active News browser extension (extension/ in the repo) reads X, Instagram, Facebook, Quora and Reddit with the reader's own
// logins, in the reader's browser: those come only from it. It also reads the reader's own YouTube and Threads feeds, in place of the server's.
export type LivePlatform = "x" | "instagram" | "facebook" | "quora" | "reddit" | "youtube" | "threads";
const EXTENSION_ONLY: readonly LivePlatform[] = ["x", "instagram", "facebook", "quora", "reddit"];
const HAS_SERVER: readonly LivePlatform[] = ["youtube", "threads"]; // the server's feed stands in without a login
export const LIVE: readonly LivePlatform[] = [...EXTENSION_ONLY, ...HAS_SERVER];
/** Whether the server reads this platform too, so a failed read of the reader's account is not the reader's problem. */
export const hasServerFeed = (platform: Platform): platform is LivePlatform => (HAS_SERVER as readonly Platform[]).includes(platform);
/** Whether only the extension reads this platform, with the reader's own login. */
export const isExtensionOnly = (filter: Filter): filter is LivePlatform => (EXTENSION_ONLY as readonly Filter[]).includes(filter);

export const LOGIN_URL: Record<LivePlatform, string> = {
  x: "https://x.com/i/flow/login",
  instagram: "https://www.instagram.com/accounts/login/",
  facebook: "https://www.facebook.com/login/",
  quora: "https://www.quora.com/",
  reddit: "https://www.reddit.com/login/",
  youtube: "https://www.youtube.com/",
  threads: "https://www.threads.com/login",
};

// a read is up to two requests of 25 s, each asked again once after 20 s; one with a server feed to turn to is never asked twice
const timeoutFor = (platform: LivePlatform) => (hasServerFeed(platform) ? 60_000 : 150_000);
const STATUS_TIMEOUT_MS = 5_000;
// live posts kept ready beyond what is shown, so the next page swaps in at once. Not few for Instagram: its first answer can
// be the few posts of its start page, and the next one takes 5 s
const LIVE_AHEAD: Record<LivePlatform, number> = { x: 10, instagram: 10, facebook: 2, quora: 2, reddit: 10, youtube: 10, threads: 5 };
const EXTRAS: Record<LivePlatform, number> = { x: 3, instagram: 2, facebook: 2, quora: 2, reddit: 2, youtube: 6, threads: 2 }; // mixed into each page of "All"
const OWN_NEWEST: readonly LivePlatform[] = ["x", "instagram", "reddit"]; // have a newest-first feed of their own
const MAX_READS = 3; // of the reader's account for one page of posts
// A platform's own tab keeps more ready: an answer takes 3-5 s and can bring less than a screen (Facebook's: about 2 posts)
const TAB_AHEAD = 25;
const AHEAD_READS = 2; // in a row, then not before the reader takes the next page

export function hasExtension(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.activeNewsExtension === "1";
}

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

interface Answer {
  type?: string;
  id?: string;
  items?: unknown;
  after?: unknown;
  sessions?: unknown;
  error?: unknown;
}

/** One message to the extension; rejects with the error it answers, or when no answer comes. */
function send(request: Record<string, unknown>, timeoutMs: number): Promise<Answer> {
  const id = Math.random().toString(36).slice(2);
  return new Promise((resolve, reject) => {
    const done = () => {
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
    };
    const timer = setTimeout(() => (done(), reject(new Error("The extension did not answer"))), timeoutMs);
    function onMessage(event: MessageEvent) {
      const msg = event.data as Answer | null;
      if (event.source !== window || msg?.type !== "active-news:result" || msg.id !== id) return;
      done();
      if (typeof msg.error === "string") reject(new Error(msg.error));
      else resolve(msg);
    }
    window.addEventListener("message", onMessage);
    window.postMessage({ ...request, id, safeguard: safeguardOn() }, window.location.origin);
  });
}

async function askExtension(platform: LivePlatform, request: Record<string, unknown>): Promise<{ items: NewsItem[]; after: string | null }> {
  try {
    const { items, after } = await send({ ...request, platform }, timeoutFor(platform));
    if (!Array.isArray(items)) throw new Error("The extension sent an unexpected answer");
    const known = status.sessions[platform];
    if (known && (!known.signedIn || known.resting)) void checkSessions(); // it works after all
    return { items: items.filter((i) => isItemOf(platform, i)), after: typeof after === "string" ? after : null };
  } catch (err) {
    void checkSessions(); // a lost login or a pause may be why: the guide shows it at once
    throw err;
  }
}

function isItemOf(platform: LivePlatform, i: unknown): i is NewsItem {
  const item = i as Partial<NewsItem> | null;
  return item?.platform === platform && typeof item.id === "string" && typeof item.title === "string" && typeof item.url === "string";
}

// ---- the reader's logins, as the extension sees them

export interface Session {
  signedIn: boolean | null; // null: the platform has not told yet
  since: number; // changes with the account, and when a refused login is renewed
  resting: string | null; // why the platform is not asked right now
}

export interface ExtensionStatus {
  notice: string | null; // the extension itself does not work as it should
  sessions: Partial<Record<LivePlatform, Session>>;
  changes: Partial<Record<LivePlatform, number>>; // how often each login changed while this page was open
}

const UNKNOWN: ExtensionStatus = { notice: null, sessions: {}, changes: {} };
let status = UNKNOWN;
const known = new Map<LivePlatform, number>(); // the `since` of each login the posts on this page were read with
const listeners = new Set<() => void>();

/**
 * Asks the extension which logins work and which platforms rest; nothing is sent to any platform. Only a reader who was away can have
 * changed a login, so only then (`returned`) are the posts of the last one dropped: a site that renews its cookie on every
 * read must not make the page read again and again.
 */
async function checkSessions(returned = false): Promise<void> {
  if (!hasExtension()) return;
  let next: ExtensionStatus;
  try {
    const sessions = ((await send({ type: "active-news:status" }, STATUS_TIMEOUT_MS)).sessions ?? {}) as ExtensionStatus["sessions"];
    const changes = { ...status.changes };
    for (const platform of LIVE) {
      const since = sessions[platform]?.since;
      const before = known.get(platform);
      if (since === undefined || since === before || (before !== undefined && !returned)) continue;
      known.set(platform, since);
      if (before === undefined) continue;
      for (const key of poolKeys(platform)) pools.delete(key);
      changes[platform] = (changes[platform] ?? 0) + 1;
    }
    next = { notice: null, sessions, changes };
  } catch (err) {
    next = { ...status, notice: errorText(err) };
  }
  if (JSON.stringify(next) === JSON.stringify(status)) return;
  status = next;
  listeners.forEach((l) => l());
}

function subscribeSessions(onChange: () => void): () => void {
  listeners.add(onChange);
  const visible = () => document.visibilityState === "visible";
  const back = () => visible() && void checkSessions(true);
  const timer = setInterval(() => visible() && void checkSessions(), 60_000); // a pause ends by itself
  window.addEventListener("focus", back);
  document.addEventListener("visibilitychange", back);
  void checkSessions();
  return () => {
    listeners.delete(onChange);
    clearInterval(timer);
    window.removeEventListener("focus", back);
    document.removeEventListener("visibilitychange", back);
  };
}

/** The reader's logins; empty without the extension. */
export function useSessions(): ExtensionStatus {
  return useSyncExternalStore(subscribeSessions, () => status, () => UNKNOWN);
}

// ---- profiles

/** Whether the installed extension can list the posts of an account on this platform. */
export function readsProfiles(platform: Platform): platform is LivePlatform {
  return typeof document !== "undefined" && (document.documentElement.dataset.activeNewsProfiles?.split(" ").includes(platform) ?? false);
}

/** One page of the posts of whoever wrote the post at `url`, read with the reader's own login. */
export const extensionProfile = (platform: LivePlatform, url: string, author: string, after: string | null) =>
  askExtension(platform, { type: "active-news:profile", url, author, after });

// ---- topic search

interface Position {
  sort: Sort;
  after: string | null;
}
const positions = new Map<string, Position[]>(); // search -> where each of its pages starts
const searchKey = (platform: LivePlatform, query: string, sort: Sort) => [platform, sort, query].join("\u0000");
const ENOUGH = 20; // results a pill's order can work with; the platform's own order needs only one page

/** A topic searched on a platform with the reader's own login, paged by the platform's cursor and put in the pill's order. */
export async function extensionSearch(platform: LivePlatform, query: string, page: number, sort: Sort): Promise<SearchPage> {
  const key = searchKey(platform, query, sort);
  if (page === 0) positions.set(key, [{ sort, after: null }]); // a failed first page must not leave an older search's cursors behind
  const starts = positions.get(key);
  let next: Position | null = starts?.[page] ?? null;
  if (!starts || !next) throw new Error(`page ${page} was not reached through the extension`);
  // X and Reddit answer in the order asked for; a filtered page can also come back empty with more behind it
  const enough = sort === "hot" || platform === "reddit" || (platform === "x" && sort === "latest") ? 1 : ENOUGH;
  let items: NewsItem[] = [];
  for (let reads = 0; next && reads < MAX_READS && items.length < enough; reads += 1) {
    try {
      const found = await askExtension(platform, { type: "active-news:search", query, ...next });
      items.push(...found.items);
      // when X's Top runs out, its Latest carries on
      next = found.after !== null ? { sort: next.sort, after: found.after } : platform === "x" && !["latest", "rising"].includes(next.sort) ? { sort: "latest", after: null } : null;
    } catch (err) {
      if (items.length === 0) throw err;
      break; // the next page asks again from here
    }
  }
  if (next) starts[page + 1] = next;
  if (sort !== "hot") items = rescored(items, Date.now()).sort(postOrder(sort, Date.now()));
  return { items, hasMore: next !== null && items.length > 0, errors: [] };
}

/** Whether a later page of this search continues the extension's, so it is not the server's to answer. */
export const reachedByExtension = (platform: LivePlatform, query: string, page: number, sort: Sort): boolean => positions.get(searchKey(platform, query, sort))?.[page] !== undefined;

// ---- feeds

/** The posts read so far from one feed of the reader's account. Every pill orders these same posts, so changing pills costs no new read. */
interface Pool {
  platform: LivePlatform;
  asks: Sort; // "latest": the platform's own newest-first feed; "hot": its usual one
  kind?: Kind; // "video": the platform's own list of videos
  posts: NewsItem[]; // in the platform's order
  given: Map<number, Set<string>>; // visit (seed) -> the posts it was handed
  startedAt: number;
  after: string | null;
  done: boolean; // the platform ran out, or the extension failed
  error: string | null;
  errorAt: number;
  loading: Promise<void> | null;
  turn: Promise<unknown>; // pages take posts in order
}
const pools = new Map<string, Pool>();
const poolKeys = (platform: LivePlatform) => [platform, `${platform}:latest`, `${platform}:video`];
let shown: Pool | null = null; // the list in the reader's platform tab: one they left is not read ahead, which would hold up this one

/** Facebook keeps its videos in an endless list of their own, the Reels tab: the Videos pill of its tab shows that, not the few among the posts. */
export const hasOwnVideos = (filter: Filter, kind?: Kind): boolean => filter === "facebook" && kind === "video";

/** The pool a visit reads from: the one it began with, else one still as new as the extension's own saved answers, else a new one. `seen`: posts the visit does not want. */
function poolFor(platform: LivePlatform, seed: number, sort: Sort, seen?: ReadonlySet<string>, kind?: Kind): Pool {
  const asks = sort === "latest" && OWN_NEWEST.includes(platform) ? "latest" : "hot";
  const videos = hasOwnVideos(platform, kind);
  const key = videos ? `${platform}:video` : asks === "latest" ? `${platform}:latest` : platform;
  let pool = pools.get(key);
  // one that failed is still good for the posts it has: when they run out, the page that failed is asked for again
  // Facebook answers about 2 posts in 3 s: its posts stay 10 minutes, and the "N new" check brings what came since
  const minutes = safeguardOn() || platform === "facebook" ? 10 : 1;
  const young = pool && (!pool.error || pool.posts.length > 0) && Date.now() - pool.startedAt < minutes * 60_000;
  if (!pool || !(young || pool.given.has(seed))) {
    pool = { platform, asks, kind: videos ? kind : undefined, posts: [], given: new Map(), startedAt: Date.now(), after: null, done: false, error: null, errorAt: 0, loading: null, turn: Promise.resolve() };
    pools.set(key, pool);
  }
  if (!pool.given.has(seed)) pool.given.set(seed, new Set(seen));
  return pool;
}

const left = (pool: Pool, seed: number): NewsItem[] => pool.posts.filter((i) => !pool.given.get(seed)?.has(i.id));

/** Reads the next page through the extension unless one is on its way; never rejects. */
function load(pool: Pool): Promise<void> {
  pool.loading ??= askExtension(pool.platform, { type: "active-news:feed", sort: pool.asks, kind: pool.kind, after: pool.after })
    .then(({ items, after }) => {
      pool.posts = rescored([...new Map([...pool.posts, ...items].map((i) => [i.id, i])).values()], Date.now());
      pool.after = after;
      pool.done = after === null;
    })
    .catch((err: unknown) => {
      pool.done = true; // no waiting on every page: the server's posts (or an error to retry) from here on
      pool.error = errorText(err);
      pool.errorAt = Date.now();
      console.warn(`[extension] live ${pool.platform} feed failed: ${pool.error}`);
    })
    .finally(() => (pool.loading = null));
  return pool.loading;
}

/** Reads on, one answer after the other, until enough posts are ready for the next page. "All" shows a few of each platform: one read. */
async function readAhead(pool: Pool, seed: number, tab: boolean): Promise<void> {
  const [ready, most] = tab ? [TAB_AHEAD, AHEAD_READS] : [LIVE_AHEAD[pool.platform], 1];
  for (let reads = 0; !pool.done && reads < most && left(pool, seed).length < ready && (!tab || pool === shown); reads += 1) await load(pool);
}

/** Starts reading the live platforms of this feed while the server page loads, so neither waits for the other. "All" passes over the posts already `seen`. */
export function prefetchLive(filter: Filter, seed: number, sort: Sort, hidden: readonly string[], seen: ReadonlySet<string>, kind?: Kind): void {
  if (!hasExtension()) return;
  for (const platform of LIVE) {
    if (filter !== "all" && filter !== platform) continue;
    if (hasServerFeed(platform) && sort !== "hot") continue;
    if (filter === "all" && hidden.includes(platform)) continue; // no reading an account to throw it away
    const pool = filter === "all" ? poolFor(platform, seed, sort, seen) : poolFor(platform, seed, sort, undefined, kind);
    if (!pool.done && left(pool, seed).length < LIVE_AHEAD[platform]) void load(pool);
  }
}

const RETRY_AFTER_MS = 5_000; // a Retry click reads again; a page asked for right after the failure does not
const RETRY_IN_ALL_MS = 120_000; // "All" has other stories to show meanwhile

/** Takes up to n posts this visit was not handed yet, in the pill's order. The platform's own tab (`tab`) may read a few pages of the account for it; "All" reads one at most. */
function take(pool: Pool, seed: number, sort: Sort, n: number, tab: boolean): Promise<NewsItem[]> {
  const taken = pool.turn.then(async () => {
    if (pool.error && left(pool, seed).length === 0 && Date.now() - pool.errorAt > (tab ? RETRY_AFTER_MS : RETRY_IN_ALL_MS)) Object.assign(pool, { done: false, error: null });
    // the platform's own order works from the first post; any other needs a page of posts to choose from
    const enough = sort === "hot" || pool.asks === "latest" ? 1 : n;
    for (let reads = 0; !pool.done && reads < (tab ? MAX_READS : 1) && left(pool, seed).length < enough; reads += 1) await load(pool);
    const posts = left(pool, seed);
    // shortcut: a post read later can outrank one already on screen, as nothing above the reader is moved; read more first if that shows
    const items = (sort === "hot" ? posts : posts.sort(postOrder(sort, Date.now()))).slice(0, n);
    items.forEach((i) => pool.given.get(seed)?.add(i.id));
    void readAhead(pool, seed, tab);
    if (hasServerFeed(pool.platform)) ownRead[pool.platform] = pool.error === null;
    return items;
  });
  pool.turn = taken.catch(() => {}); // one bad page must not stop the ones after it
  return taken;
}

/** A page of a platform's tab, read entirely through the extension. */
export async function extensionFeedPage(platform: LivePlatform, seed: number, sort: Sort, limit: number, kind?: Kind): Promise<FeedPage> {
  const pool = (shown = poolFor(platform, seed, sort, undefined, kind));
  const items = await take(pool, seed, sort, limit, true);
  if (items.length === 0 && pool.error) throw new Error(pool.error);
  return { items, hasMore: left(pool, seed).length > 0 || !pool.done || pool.error !== null, total: 0 }; // after a failure the next page says why
}

/** A few of the reader's own posts from one platform to mix into a page of "All"; none when the extension cannot read them. */
export async function extensionExtras(platform: LivePlatform, seed: number, sort: Sort): Promise<NewsItem[]> {
  if (!hasExtension() || (hasServerFeed(platform) && sort !== "hot")) return [];
  return take(poolFor(platform, seed, sort), seed, sort, EXTRAS[platform], false);
}

/** A platform's posts as they are now, read anew (not from the extension's saved answers). */
export async function extensionNew(platform: LivePlatform, sort: Sort): Promise<NewsItem[]> {
  return (await askExtension(platform, { type: "active-news:feed", sort, after: null, fresh: true })).items;
}

/** The posts this page already read from a platform, from the list that holds the post at `url` if one does; asks for nothing. */
export function alreadyRead(platform: LivePlatform, url?: string): readonly NewsItem[] {
  const read = poolKeys(platform).map((key) => pools.get(key)?.posts ?? []).filter((posts) => posts.length > 0);
  return read.find((posts) => posts.some((i) => i.url === url)) ?? read[0] ?? [];
}

// Where each visit's tab gets its pages of a platform the server reads too is decided as it goes and kept, so later
// pages never jump between the reader's feed and the server's.
const fromServer = new Set<string>();
const ownRead: Partial<Record<Platform, boolean>> = {};
/** Whether the last read of this platform was the reader's own, so the server's errors and counts are not about it. */
export const readingOwn = (platform: Platform): boolean => ownRead[platform] === true;

/**
 * A page of the reader's own feed where the server has one too; null = use the server's (no extension, signed out, or it
 * failed). Threads sends one batch: the server's pages follow it. YouTube's feed goes on by itself.
 */
export async function extensionOwnPage(platform: LivePlatform, seed: number, sort: Sort, limit: number): Promise<FeedPage | null> {
  const visit = `${platform}:${seed}`;
  // the reader's own feed is only "Being discussed": the other orders are the server's
  if (sort !== "hot" || !hasExtension() || fromServer.has(visit)) {
    ownRead[platform] = false;
    return null;
  }
  const started = (poolFor(platform, seed, sort).given.get(seed)?.size ?? 0) > 0;
  const toServer = () => {
    fromServer.add(visit);
    ownRead[platform] = false;
    return null;
  };
  try {
    const page = await extensionFeedPage(platform, seed, sort, limit);
    if (platform === "youtube") return page;
    return page.items.length > 0 ? { ...page, hasMore: true } : toServer();
  } catch (err) {
    if (started && platform === "youtube") throw err; // the reader's feed is on screen: offer "Try again", not other videos under it
    return toServer();
  }
}

/** The platforms whose replies the extension reads. */
export const EXTENSION_REPLIES: ReadonlySet<Platform> = new Set(["x", "reddit", "threads"]);

/** Whether the installed extension reads this platform's replies; an older one says nothing, and is not asked. */
export const readsReplies = (platform: Platform) => hasExtension() && (document.documentElement.dataset.activeNewsReplies ?? "").split(" ").includes(platform);

const isComment = (c: unknown): c is Comment => {
  const it = c as Partial<Comment> | null;
  return typeof it?.author === "string" && typeof it.text === "string" && Array.isArray(it.replies) && it.replies.every(isComment);
};

/** One post's replies and pictures, read with the reader's own login. They stay in this tab: never stored, never sent to the server. */
export async function extensionReplies(platform: Platform, url: string): Promise<{ text: string | null; comments: Comment[]; images: string[] }> {
  const { text, comments, images } = (await send({ type: "active-news:replies", platform, url }, 30_000)) as unknown as { text?: unknown; comments?: unknown; images?: unknown };
  if (!Array.isArray(comments)) throw new Error("The extension sent an unexpected answer");
  return { text: typeof text === "string" && text ? text : null, comments: comments.filter(isComment), images: Array.isArray(images) ? images.filter((i): i is string => typeof i === "string") : [] };
}
