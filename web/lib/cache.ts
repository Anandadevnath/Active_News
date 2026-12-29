// The stories of views already read, so one opens at once and survives the server being down.
// Only what the public server answered is kept: never the posts read with the reader's own logins.

import { getFeed, newSeed } from "./api";
import { hasExtension, isExtensionOnly } from "./extension";
import type { Filter, Kind, NewsItem, Sort } from "./types";

export interface CachedView {
  at: number;
  seed: number; // the order these stories came in: asked for again with it, they stay in place
  items: NewsItem[];
  shelf?: NewsItem[]; // the server-rendered page's: picked from more stories than it sends
}

const STORE = "active-news:views";
const MAX_STORED = 8;
const MAX_AGE_MS = 24 * 3_600_000;
const FRESH_MS = 60_000;
const views = new Map<string, CachedView>(); // this tab's, pages scrolled to included
const reading = new Map<string, { seed: number; page: ReturnType<typeof getFeed> }>();

export const viewKey = (filter: Filter, sort: Sort, kind?: Kind, query = "") => [filter, sort, kind ?? "", query].join("\u0000");

function stored(): [string, CachedView][] {
  try {
    const all = JSON.parse(localStorage.getItem(STORE) ?? "[]") as [string, CachedView][];
    return all.filter(([, v]) => Array.isArray(v?.items) && Date.now() - v.at < MAX_AGE_MS);
  } catch {
    return []; // unreadable or blocked storage: no cache
  }
}

/** Whether this tab has read the view itself: its stories come back as they were, seen or not. */
export const inTab = (key: string) => Boolean(views.get(key)?.items.length);

export function readView(key: string): CachedView | undefined {
  const held = views.get(key);
  return held?.items.length ? held : stored().find(([k]) => k === key)?.[1];
}

/** `keep`: also across visits (feed pages, not searches: what the reader typed is not written down). */
export function saveView(key: string, view: CachedView, keep = false): void {
  views.set(key, view);
  if (!keep) return;
  try {
    localStorage.setItem(STORE, JSON.stringify([[key, view], ...stored().filter(([k]) => k !== key)].slice(0, MAX_STORED)));
  } catch {
    // full or blocked: the tab's copy remains
  }
}

/** The reader asked for new stories: the ones held must not come back first. */
export function dropViews(): void {
  views.clear();
  try {
    localStorage.removeItem(STORE);
  } catch {
    // blocked storage holds nothing
  }
}

/** A slow or metered connection: nothing is fetched ahead of being asked for. */
export function slowNet(): boolean {
  const net = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return Boolean(net?.saveData || /2g|3g/.test(net?.effectiveType ?? ""));
}

/** Reads a view the reader is about to open (a pointer is on its button); not on a slow or metered connection. */
export function prefetchView(filter: Filter, sort: Sort, kind?: Kind): void {
  if (slowNet() || (isExtensionOnly(filter) && hasExtension())) return;
  const key = viewKey(filter, sort, kind);
  const held = views.get(key);
  if (reading.has(key) || (held && Date.now() - held.at < FRESH_MS)) return; // one request per view, however often the pointer crosses
  const seed = newSeed();
  const page = getFeed(filter, 0, 30, seed, sort, undefined, kind);
  reading.set(key, { seed, page });
  page
    .then((p) => saveView(key, { at: Date.now(), seed, items: p.items }, true))
    .catch(() => {}) // the list that opens asks again and says what failed
    .finally(() => reading.delete(key));
}

/** The first page still on its way from a prefetch: the list that opens waits for it instead of asking twice. */
export const prefetched = (key: string) => reading.get(key);
