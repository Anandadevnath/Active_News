import { filterByQuery, searchText } from "../feed.js";
import { clip, isVideoFile, videoFor, youtubeThumb } from "../media.js";
import type { Page, RawItem, Sort } from "../types.js";
import { fetchJson } from "./http.js";
import { stepOf } from "./interests.js";

/**
 * Lemmy (Reddit-like communities across the fediverse) through lemmy.world's public API, no login: the "Hot" list
 * of every community it knows, page after page, today's top posts, and title search. NSFW posts and communities are dropped.
 */
const BASE = "https://lemmy.world/api/v3";
const SITE = "https://lemmy.world";
const LIMIT = 50;
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|avif)(\?|$)/i;
const MAX_PAGE = 100; // lemmy.world answers 400 past page 100
const SEARCH_SORT: Partial<Record<Sort, string>> = { latest: "New", top: "TopDay", discussed: "MostComments" }; // Lemmy's own orders; else best of all time
const SEARCH_BUDGET = 9; // lemmy.world allows ~100 searches per 600 s per IP, and the app prefetches
const SEARCH_WINDOW_MS = 60_000;
const SEARCH_MAX_WAIT_MS = 15_000; // a search waits this long for a free slot (searches time out at 25 s)
let searchTimes: number[] = [];

/** Test helper: forget past searches. */
export const resetLemmySearchBudget = () => {
  searchTimes = [];
};

interface LemmyPostView {
  post: {
    id: number;
    name: string;
    url?: string | null;
    body?: string | null;
    nsfw: boolean;
    published: string;
    thumbnail_url?: string | null;
    embed_description?: string | null;
    embed_video_url?: string | null;
    url_content_type?: string | null;
  };
  community: { name: string; nsfw: boolean };
  counts: { score: number; comments: number };
}

const https = (url: string | null | undefined) => (url?.startsWith("https://") ? url : null);

export function parseLemmyPost(v: LemmyPostView): RawItem | null {
  if (v.post.nsfw || v.community.nsfw) return null;
  const title = clip(v.post.name, 300);
  if (!title) return null;
  const postUrl = `${SITE}/post/${v.post.id}`;
  const link = https(v.post.url);
  const image = link && ((v.post.url_content_type ?? "").startsWith("image/") || IMAGE_EXT.test(link)) ? link : null;
  const file = https(v.post.embed_video_url) ?? (link && isVideoFile(link) ? link : null);
  const video = link ? videoFor(link, file) : null;
  const date = Date.parse(v.post.published);
  return {
    platform: "lemmy",
    title,
    url: link && !image ? link : postUrl, // a picture post opens its discussion
    author: `c/${v.community.name}`,
    description: clip(v.post.body) || clip(v.post.embed_description),
    publishedAt: Number.isNaN(date) ? null : new Date(date).toISOString(),
    discussionUrl: postUrl,
    video,
    thumbnail: youtubeThumb(video) ?? image ?? https(v.post.thumbnail_url),
    metrics: { score: v.counts.score, comments: v.counts.comments },
  };
}

const toItems = (posts: LemmyPostView[]) => posts.map(parseLemmyPost).filter((i): i is RawItem => i !== null);

const listPage = async (sort: "Hot" | "TopDay", page: number) =>
  (await fetchJson<{ posts: LemmyPostView[] }>(`${BASE}/post/list?type_=All&sort=${sort}&limit=${LIMIT}&page=${page}`)).posts;

/** cursor null (live refresh) = Hot page 1 plus the day's top posts; cursor n = Hot page n. Ends when Lemmy has no more. */
export async function fetchLemmy(cursor: string | null): Promise<Page> {
  const page = cursor === null ? 1 : Math.max(1, stepOf(cursor));
  const [posts, top] = await Promise.all([listPage("Hot", page), cursor === null ? listPage("TopDay", 1).catch(() => []) : []]);
  return { items: toItems([...posts, ...top]), next: posts.length > 0 && page < MAX_PAGE ? String(page + 1) : null };
}

/**
 * Hot: best of all time first; the other orders are Lemmy's own. Titles only: Lemmy finds the words inside any long post, even
 * inside other words, which buries the posts about the topic. Results are re-checked for the same reason.
 */
export async function searchLemmy(query: string, page: number, sort: Sort = "hot"): Promise<RawItem[]> {
  if (page + 1 > MAX_PAGE) return [];
  const now = Date.now();
  searchTimes = searchTimes.filter((t) => now - t < SEARCH_WINDOW_MS); // reserved future slots stay
  // the earliest time the window has room again: when the BUDGET-th latest search leaves it
  const slot = searchTimes.length < SEARCH_BUDGET ? now : searchTimes[searchTimes.length - SEARCH_BUDGET]! + SEARCH_WINDOW_MS;
  if (slot - now > SEARCH_MAX_WAIT_MS) throw new Error("Lemmy search limit reached; retrying soon");
  searchTimes = [...searchTimes, slot].sort((a, b) => a - b);
  if (slot > now) await new Promise((r) => setTimeout(r, slot - now));
  const params = new URLSearchParams({ q: searchText(query).text, type_: "Posts", listing_type: "All", post_title_only: "true", sort: SEARCH_SORT[sort] ?? "TopAll", limit: String(LIMIT), page: String(page + 1) });
  const { posts } = await fetchJson<{ posts: LemmyPostView[] }>(`${BASE}/search?${params}`);
  return filterByQuery(toItems(posts), (i) => `${i.title} ${i.description}`, query);
}
