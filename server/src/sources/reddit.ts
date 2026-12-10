import { clip, decodeEntities, epochIso, videoFor, youtubeThumb } from "../media.js";
import type { Page, RawItem, Sort } from "../types.js";
import { fetchJson } from "./http.js";
import { ARCTIC_CURSOR, arcticRefresh, arcticSearchPage, arcticStep, type RedditSearchCursor } from "./arctic.js";
import { INTERESTS } from "./interests.js";
import { hasRedditApi, hasRedditCookie, redditApiGet, redditCookieGet } from "./reddit-api.js";
import { hasMonid, monidRedditSearch } from "./monid.js";
import { QueryPager } from "./pager.js";

/** Every interest's subreddits (news, gaming, music, sports, ...). */
export const SUBREDDITS = INTERESTS.flatMap((i) => i.subreddits);
const PAGE_SIZE = 50;
const SEARCH_PAGE_SIZE = 50;
// a question no subreddit is named after leaves only PullPush, which often takes 30 s or is down: monid answers in ~10 s
const ARCHIVE_PATIENCE_MS = 5_000;

export interface RedditPostData {
  title: string;
  permalink: string;
  url?: string;
  author?: string;
  selftext?: string;
  score?: number;
  num_comments?: number;
  created_utc?: number;
  stickied?: boolean;
  over_18?: boolean;
  removed_by_category?: string | null;
  subreddit?: string;
  media?: { reddit_video?: { fallback_url?: string } } | null;
  preview?: { images?: { source?: { url?: string } }[] };
}

interface Listing {
  data?: { children?: { data: RedditPostData }[]; after?: string | null };
}

export function parseListing(listing: Listing): RawItem[] {
  return (listing.data?.children ?? [])
    .map((c) => c.data)
    .filter((p) => !p.stickied && !p.removed_by_category && !/^\[\s*(removed|deleted)/i.test(p.title) && p.selftext !== "[removed]")
    .map((p) => {
      const discussionUrl = `https://www.reddit.com${p.permalink}`;
      const url = p.url && !p.url.startsWith("/") ? p.url : discussionUrl;
      const video = videoFor(url, p.media?.reddit_video?.fallback_url);
      const preview = p.preview?.images?.[0]?.source?.url;
      return {
        platform: "reddit" as const,
        title: decodeEntities(p.title),
        url,
        author: p.subreddit ? `r/${p.subreddit} · u/${p.author ?? ""}` : (p.author ?? ""),
        description: clip(p.selftext),
        publishedAt: epochIso(p.created_utc),
        discussionUrl,
        video,
        thumbnail: youtubeThumb(video) ?? (preview ? decodeEntities(preview) : null),
        metrics: { score: p.score ?? 0, comments: p.num_comments ?? 0 },
      };
    });
}

const searchPager = new QueryPager<RedditSearchCursor>();
const directPager = new QueryPager<string>(); // Reddit's own search, paged by its `after`

// a question the archives cannot search ("how to make anime website"): monid finds a few posts, and the subreddits
// they came from (r/StreamingAnime, r/animepiracy) give many more on the next pages, kept when they match
const MAX_LED_SUBS = 6;
const MAX_LED_QUERIES = 100;
const ledSubs = new Map<string, string[]>();
const ledPager = new QueryPager<RedditSearchCursor>();

function ledPage(query: string, key: string, subs: readonly string[], page: number, sort: Sort): Promise<RawItem[]> {
  const start: RedditSearchCursor = { subs: {}, filtered: Object.fromEntries(subs.map((s) => [s, 0])), page: 0, pullpush: null };
  return ledPager.page(key, page, (c) => arcticSearchPage(query, c ?? start, sort));
}

/**
 * Reddit "hot" across every interest's subreddits through the official API (REDDIT_CLIENT_ID/SECRET) or the
 * public JSON, paged with Reddit's `after`. Reddit blocks many networks (403); then, and after the last `after`
 * page, posts come from the Arctic Shift archive: each refresh reads the next interests, deeper pages go back in time.
 */
export async function fetchReddit(cursor: string | null): Promise<Page> {
  if (cursor?.startsWith(ARCTIC_CURSOR)) return arcticStep(cursor);
  const params = new URLSearchParams({ limit: String(PAGE_SIZE), raw_json: "1" });
  if (cursor) params.set("after", cursor);
  try {
    const path = `/r/${SUBREDDITS.join("+")}/hot`;
    const listing = hasRedditApi()
      ? await redditApiGet<Listing>(`${path}?${params}`)
      : await fetchJson<Listing>(`https://www.reddit.com${path}.json?${params}`);
    return { items: parseListing(listing), next: listing.data?.after ?? `${ARCTIC_CURSOR}0` };
  } catch (direct) {
    try {
      return await arcticRefresh();
    } catch (fallback) {
      throw new Error(`${(direct as Error).message}; ${(fallback as Error).message}`);
    }
  }
}

/** Reddit's own search when reachable, else every post of the query's subreddits plus archive title matches. */
export async function searchReddit(query: string, page: number, sort: Sort = "hot"): Promise<RawItem[]> {
  const key = `${sort}\u0000${query}`;
  // Reddit's own search with the official API or a logged-in session: every post, page after page
  const directGet = hasRedditApi() ? redditApiGet : hasRedditCookie() ? redditCookieGet : null;
  if (directGet) {
    const params = { q: query, sort: sort === "latest" ? "new" : "relevance", t: "all", limit: String(SEARCH_PAGE_SIZE), raw_json: "1" };
    const path = hasRedditApi() ? "/search" : "/search.json";
    try {
      return await directPager.page(key, page, async (after) => {
        const listing = await directGet<Listing>(`${path}?${new URLSearchParams(after ? { ...params, after } : params)}`);
        return { items: parseListing(listing), next: listing.data?.after ?? null };
      });
    } catch (err) {
      console.warn(`[reddit] own search failed, using the archives: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (page === 0 && !directGet) {
    const params = new URLSearchParams({ q: query, sort: sort === "latest" ? "new" : "relevance", t: "all", limit: String(SEARCH_PAGE_SIZE), raw_json: "1" });
    try {
      const direct = parseListing(await fetchJson<Listing>(`https://www.reddit.com/search.json?${params}`));
      if (direct.length > 0) return [...direct, ...(await searchPager.page(key, 0, (c) => arcticSearchPage(query, c, sort)))];
    } catch {
      // blocked network: the archives below cover it
    }
  }
  const led = ledSubs.get(key);
  if (page > 0 && led) return ledPage(query, key, led, page - 1, sort);
  const archive = searchPager.page(key, page, (c) => arcticSearchPage(query, c, sort));
  archive.catch(() => {}); // read below; this keeps an early failure from counting as unhandled
  if (page !== 0 || !hasMonid()) return archive;
  // monid, the backup (first page only, it has no paging): asked once the archives fail or keep the reader waiting
  const slow = await Promise.race([
    archive.then(() => false, () => false),
    new Promise<boolean>((r) => setTimeout(() => r(true), ARCHIVE_PATIENCE_MS).unref()),
  ]);
  if (!slow) {
    try {
      return await archive;
    } catch {
      // fall through to monid
    }
  }
  const posts = await monidRedditSearch(query, sort === "latest").catch(() => []);
  if (posts.length === 0) return archive;
  const subs = [...new Set(posts.flatMap((p) => (p.subreddit ? [p.subreddit] : [])))].slice(0, MAX_LED_SUBS);
  ledSubs.delete(key);
  ledSubs.set(key, subs);
  if (ledSubs.size > MAX_LED_QUERIES) ledSubs.delete(ledSubs.keys().next().value!);
  // monid's posts now; their subreddits are read for the pages after, so the reader is not kept waiting
  return parseListing({ data: { children: posts.map((data) => ({ data })) } }); // monid found nothing: the archives' answer, or their error
}
