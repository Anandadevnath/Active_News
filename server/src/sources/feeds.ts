import { filterByQuery } from "../feed.js";
import { clip } from "../media.js";
import type { Page, Platform, RawItem } from "../types.js";
import { isoOrNull, rawItem } from "./feedItem.js";
import { fetchJson, fetchText } from "./http.js";
import { stepOf } from "./interests.js";
import { parseOutletFeed } from "./outlets.js";

/** Platforms that are plain RSS / Atom feeds: Product Hunt and Substack publications. */
const FEED_MAX_BYTES = 5 * 1024 * 1024;

async function readFeeds(platform: Platform, urls: readonly string[]): Promise<Page["items"]> {
  const pages = await Promise.allSettled(urls.map(async (url) => parseOutletFeed(await fetchText(url, 10_000, FEED_MAX_BYTES), platform, 100)));
  const items = pages.flatMap((p) => (p.status === "fulfilled" ? p.value : []));
  if (items.length === 0) throw new Error(`${platform} feeds returned no stories`);
  return items;
}

const PH_CATEGORIES = ["artificial-intelligence", "developer-tools", "productivity", "design-tools", "marketing", "fintech", "health-and-fitness", "saas", "no-code", "social-media", "education", "games", "music", "e-commerce", "web3", "hardware", "open-source", "writing", "photography", "travel"];

/** cursor null (live refresh) = today's launches; cursor n = the n-th category's latest 50. */
export async function fetchProductHunt(cursor: string | null): Promise<Page> {
  const step = stepOf(cursor);
  const url = step === 0 ? "https://www.producthunt.com/feed" : `https://www.producthunt.com/feed?category=${PH_CATEGORIES[step - 1]}`;
  return { items: await readFeeds("producthunt", [url]), next: step < PH_CATEGORIES.length ? String(step + 1) : null };
}

const SUBSTACKS = ["www.astralcodexten.com", "www.platformer.news", "noahpinion.substack.com", "www.lennysnewsletter.com", "newsletter.pragmaticengineer.com", "www.slowboring.com", "heathercoxrichardson.substack.com", "thezvi.substack.com", "garymarcus.substack.com", "www.thefp.com", "www.exponentialview.co", "www.notboring.co", "www.construction-physics.com", "www.theintrinsicperspective.com", "www.interconnects.ai", "www.dwarkesh.com", "www.bensbites.com", "www.hottakes.space"];

/** Popular publications' newsletters: each feed lists its newest ~20 posts, so one pass is the whole set. */
export async function fetchSubstack(): Promise<Page> {
  return { items: await readFeeds("substack", SUBSTACKS.map((h) => `https://${h}/feed`)), next: null };
}

/** Product Hunt has no feed search: read today's launches and every category, keep the matches. One page. */
export async function searchProductHunt(query: string, page: number): Promise<RawItem[]> {
  if (page > 0) return [];
  const urls = ["https://www.producthunt.com/feed", ...PH_CATEGORIES.map((c) => `https://www.producthunt.com/feed?category=${c}`)];
  const lists = await Promise.allSettled(urls.map(async (url) => parseOutletFeed(await fetchText(url, 10_000, FEED_MAX_BYTES), "producthunt", 100)));
  const all = lists.flatMap((l) => (l.status === "fulfilled" ? l.value : []));
  return filterByQuery([...new Map(all.map((i) => [i.url, i])).values()], (i) => `${i.title} ${i.description}`, query);
}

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

/** Substack's own post search across every publication. */
export async function searchSubstack(query: string, page: number): Promise<RawItem[]> {
  const res = await fetchJson<{ results?: SubstackPost[] }>(`https://substack.com/api/v1/post/search?query=${encodeURIComponent(query)}&page=${page}&includePlatformResults=true`);
  return (res.results ?? []).flatMap((p) => parseSubstackPost(p) ?? []);
}
