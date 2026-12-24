import { filterByQuery } from "../feed.js";
import { clip } from "../media.js";
import type { Page, Platform, RawItem, Sort } from "../types.js";
import { isoOrNull, rawItem } from "./feedItem.js";
import { fetchJson, fetchText } from "./http.js";
import { stepOf } from "./interests.js";
import { parseOutletFeed } from "./outlets.js";
import { QueryPager, searchLists, windowPage, type WindowCursor } from "./pager.js";
import { spaced } from "./spaced.js";

/** Platforms that are plain RSS / Atom feeds: Product Hunt and Substack publications. */

const FEED_MAX_BYTES = 5 * 1024 * 1024;

const readFeed = async (platform: Platform, url: string): Promise<RawItem[]> => parseOutletFeed(await fetchText(url, 10_000, FEED_MAX_BYTES), platform, 100);

async function readFeeds(platform: Platform, urls: readonly string[]): Promise<RawItem[]> {
  const pages = await Promise.allSettled(urls.map((url) => readFeed(platform, url)));
  const items = pages.flatMap((p) => (p.status === "fulfilled" ? p.value : []));
  if (items.length === 0) throw new Error(`${platform} feeds returned no stories`);
  return items;
}

const PH_CATEGORIES = ["artificial-intelligence", "developer-tools", "productivity", "design-tools", "marketing", "fintech", "health-and-fitness", "saas", "no-code", "social-media", "education", "games", "music", "e-commerce", "web3", "hardware", "open-source", "writing", "photography", "travel"];

const PH_FEEDS = ["https://www.producthunt.com/feed", ...PH_CATEGORIES.map((c) => `https://www.producthunt.com/feed?category=${c}`)];

/** cursor null (live refresh) = today's launches; cursor n = the n-th category's latest 50. */
export async function fetchProductHunt(cursor: string | null): Promise<Page> {
  const step = stepOf(cursor);
  return { items: await readFeeds("producthunt", [PH_FEEDS[step]!]), next: step + 1 < PH_FEEDS.length ? String(step + 1) : null };
}

const SUBSTACKS = ["www.astralcodexten.com", "www.platformer.news", "noahpinion.substack.com", "www.lennysnewsletter.com", "newsletter.pragmaticengineer.com", "www.slowboring.com", "heathercoxrichardson.substack.com", "thezvi.substack.com", "garymarcus.substack.com", "www.thefp.com", "www.exponentialview.co", "www.notboring.co", "www.construction-physics.com", "www.theintrinsicperspective.com", "www.interconnects.ai", "www.dwarkesh.com", "www.bensbites.com", "www.hottakes.space"];

/** Popular publications' newsletters: each feed lists its newest ~20 posts, so one pass is the whole set. */
export async function fetchSubstack(): Promise<Page> {
  return { items: await readFeeds("substack", SUBSTACKS.map((h) => `https://${h}/feed`)), next: null };
}

/** Product Hunt has no feed search: today's launches and every category are read for it. */
export const searchProductHunt = searchLists(PH_FEEDS, (url) => readFeed("producthunt", url));

interface SubstackPost {
  title?: string;
  canonical_url?: string;
  subtitle?: string | null;
  description?: string | null;
  cover_image?: string | null;
  post_date?: string;
  reaction_count?: number;
  comment_count?: number;
  publishedBylines?: { name?: string }[];
}

export function parseSubstackPost(p: SubstackPost): RawItem | null {
  if (!p.title || !p.canonical_url?.startsWith("https://")) return null;
  return rawItem("substack", {
    title: clip(p.title, 300),
    url: p.canonical_url,
    author: p.publishedBylines?.[0]?.name ?? "",
    description: clip(p.subtitle || p.description || ""),
    publishedAt: isoOrNull(p.post_date),
    thumbnail: p.cover_image?.startsWith("https://") ? p.cover_image : null,
    metrics: { score: p.reaction_count, comments: p.comment_count },
  });
}

const DATE_RANGE = new Map([[1, "day"], [7, "week"], [30, "month"], [365, "year"]]);
const WINDOW_READS = 3; // 12 posts each, by relevance
const MANY = 6; // posts of a page that say the topic: with fewer, the next page has none
const queue = spaced(500); // Substack answered 429 to about 20 searches in 15 s

async function substackPage(query: string, page: number, days: number | null = null): Promise<RawItem[]> {
  const params = new URLSearchParams({ query, page: String(page), includePlatformResults: "true", ...(days ? { dateRange: DATE_RANGE.get(days)! } : {}) });
  const res = await queue(() => fetchJson<{ results?: SubstackPost[] }>(`https://substack.com/api/v1/post/search?${params}`));
  return (res.results ?? []).flatMap((p) => parseSubstackPost(p) ?? []);
}

const latestPager = new QueryPager<WindowCursor>();
const about = (items: RawItem[], query: string) => filterByQuery(items, (i) => `${i.title} ${i.description}`, query);

/**
 * Substack's own post search across every publication: best matches first. Latest: the posts of the last day, then week,
 * month and year; Substack fills those up with loose matches, so they are re-checked.
 */
export async function searchSubstack(query: string, page: number, sort: Sort = "hot"): Promise<RawItem[]> {
  if (sort !== "latest") return substackPage(query, page);
  return latestPager.page(query, page, (cursor) =>
    windowPage(cursor, async (days, n) => {
      let last = await substackPage(query, n, days);
      const found = [...last];
      for (let read = 1; days && read < WINDOW_READS && about(last, query).length >= MANY; read += 1) {
        last = await substackPage(query, read, days).catch(() => []);
        found.push(...last);
      }
      return about(found, query);
    }),
  );
}
