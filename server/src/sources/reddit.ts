import { clip, decodeEntities, epochIso, videoFor, youtubeThumb } from "../media.js";
import type { Page, RawItem, Sort } from "../types.js";
import { fetchJson } from "./http.js";
import { ARCTIC_CURSOR, arcticRefresh, arcticSearchPage, arcticStep, type RedditSearchCursor } from "./arctic.js";
import { INTERESTS } from "./interests.js";
import { hasRedditApi, redditApiGet } from "./reddit-api.js";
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
  if (page === 0) {
    const params = new URLSearchParams({ q: query, sort: sort === "latest" ? "new" : "relevance", t: "all", limit: String(SEARCH_PAGE_SIZE), raw_json: "1" });
    try {
      const direct = parseListing(
        hasRedditApi() ? await redditApiGet<Listing>(`/search?${params}`) : await fetchJson<Listing>(`https://www.reddit.com/search.json?${params}`),
      );
      if (direct.length > 0) return [...direct, ...(await searchPager.page(key, 0, (c) => arcticSearchPage(query, c, sort)))];
    } catch {
      // blocked network: the archives below cover it
    }
  }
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
  if (posts.length > 0) return parseListing({ data: { children: posts.map((data) => ({ data })) } });
  return archive; // monid found nothing: the archives' answer, or their error
}
