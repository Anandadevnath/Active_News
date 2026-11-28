import { filterByQuery, keywords } from "../feed.js";
import { clip } from "../media.js";
import type { Page, RawItem, Sort } from "../types.js";
import { INTERESTS, rotation, stepOf, topicAt } from "./interests.js";
import { runReach } from "./reach.js";

const STEP = 30;
const nextRefresh = rotation(INTERESTS.length, 1);

/** Video- and reel-shaped Facebook URLs; the feed skips text/photo posts and page/profile hits. */
const VIDEO_URL = /(\/videos\/|\/watch\/?(?:\?|$)|\/reel\/|fb\.watch)/i;
/** Videos-tab anchors start with (or are) the duration badge ("2:44", "12:58Live news..."); the real title follows it. */
const DURATION_PREFIX = /^\d{1,2}:\d{2}(?::\d{2})?\s*/;
const DURATION_ONLY = /^\d{1,2}:\d{2}(?::\d{2})?$/;

function withRealTitles(items: RawItem[]): RawItem[] {
  return items.map((item) => {
    const raw = item.title.trim();
    const stripped = raw.replace(DURATION_PREFIX, "").trim();
    let title = stripped || raw;
    if (DURATION_ONLY.test(title)) title = item.description ? clip(item.description, 100) : title;
    return { ...item, title };
  });
}

/**
 * Facebook search runs through the shared Agent Reach browser (~15-20 s per query). The adapter reads
 * Facebook's Videos tab (real watch/?v= permalinks; Top ranks Pages/Groups instead) and falls back to
 * Posts, then Top. Every refresh searches the next interest in turn (like the X/Twitter source); the
 * results keep videos and reels only — text posts, photos, pages and profiles are dropped.
 */
export async function fetchFacebook(cursor: string | null): Promise<Page> {
  const step = cursor === null ? nextRefresh()[0]! : stepOf(cursor);
  const items = await runReach("facebook", ["facebook", "search", topicAt(step), "--limit", String(STEP)]);
  return {
    items: withRealTitles(items.filter((item) => VIDEO_URL.test(item.url))),
    next: cursor === null ? "1" : String(step + 1),
  };
}

/** Facebook's search has no cursor: page 0 answers live, later pages come from the pool. */
export async function searchFacebook(query: string, page: number, sort: Sort = "hot"): Promise<RawItem[]> {
  if (page > 0) return [];
  const items = await runReach("facebook", ["facebook", "search", keywords(query).join(" "), "--limit", String(STEP)]);
  return filterByQuery(
    withRealTitles(items.filter((item) => VIDEO_URL.test(item.url))),
    (item) => `${item.title} ${item.description}`,
    query,
  );
}
