import type { RawItem } from "../types.js";

export interface CursorPage<C> {
  items: RawItem[];
  next: C | null; // null: no more pages
}

type Slot<C> = { cursor: C | undefined } | null; // undefined cursor = first page; null slot = exhausted

const DAY_MS = 86_400_000;
const WINDOW_DAYS = [1, 7, 30, 365]; // then any time

/** Where "Top today" starts, in ms. */
export const dayAgo = (): number => Date.now() - DAY_MS;

/** Where a search by age windows goes on: the next window, and the page inside the last one, "any time". */
export interface WindowCursor {
  window: number;
  page: number;
}

/**
 * One page of a newest-first search on a platform that only filters by age: the next window that holds something. `read`
 * gets the window in days; null is any time, the only window read page by page, in the platform's own order. What is newer
 * than `newest` (ms) belongs to the windows of the pages before and is dropped: a platform that can leave it out should.
 */
export async function windowPage(cursor: WindowCursor | undefined, read: (days: number | null, page: number, newest: number) => Promise<RawItem[]>): Promise<CursorPage<WindowCursor>> {
  const { window: first, page } = cursor ?? { window: 0, page: 0 };
  const newest = first === 0 ? Infinity : Date.now() - WINDOW_DAYS[first - 1]! * DAY_MS;
  for (let window = first; ; window += 1) {
    const days = WINDOW_DAYS[window] ?? null;
    const found = await read(days, page, newest);
    const items = found.filter((i) => !i.publishedAt || Date.parse(i.publishedAt) <= newest);
    if (days === null) return { items, next: found.length > 0 ? { window, page: page + 1 } : null };
    if (items.length > 0) return { items, next: { window: window + 1, page: 0 } };
  }
}

const MAX_QUERIES = 100;
const DEFAULT_TTL_MS = 10 * 60_000;

/**
 * Turns cursor-paged sources into the Searcher's page-number interface: remembers, per query, the
 * cursor that fetches each page, so page N continues from page N-1 instead of starting over.
 */
export class QueryPager<C> {
  private entries = new Map<string, { at: number; slots: Slot<C>[] }>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly ttlMs = DEFAULT_TTL_MS,
  ) {}

  async page(query: string, page: number, fetchPage: (cursor: C | undefined) => Promise<CursorPage<C>>): Promise<RawItem[]> {
    const key = query.toLowerCase();
    const cached = this.entries.get(key);
    const fresh = cached && this.now() - cached.at < this.ttlMs ? cached : { at: this.now(), slots: [{ cursor: undefined }] as Slot<C>[] };
    const entry = { ...fresh, at: this.now() }; // sliding expiry: active scrolling keeps its position
    this.entries.delete(key); // re-insert: most recently used last
    this.entries.set(key, entry);
    if (this.entries.size > MAX_QUERIES) this.entries.delete(this.entries.keys().next().value!);

    let items: RawItem[] = [];
    for (let n = Math.min(page, entry.slots.length - 1); n <= page; n += 1) {
      const slot = entry.slots[n];
      if (!slot) return []; // this query ran out before page n
      const result = await fetchPage(slot.cursor);
      entry.slots[n + 1] = result.next === null ? null : { cursor: result.next };
      items = result.items;
    }
    return items;
  }
}
