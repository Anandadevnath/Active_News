import { filterByQuery } from "../feed.js";
import { clip, stripHtml } from "../media.js";
import type { Page, RawItem, Sort } from "../types.js";
import { isoOrNull, rawItem } from "./feedItem.js";
import { fetchJson } from "./http.js";
import { dayAgo } from "./pager.js";

/**
 * DEV Community through its public API: the newest articles, today's top ones and the top of the last 30 days, page
 * after page. Search asks the index DEV's own search page does (its API's search returns the newest articles instead).
 */
const PER_PAGE = 30;
const NEWEST_PER_REFRESH = 60; // DEV publishes ~30 articles in 5 minutes
const MAX_PAGE = 50;
// DEV's public search-only key, the same one its search page sends from every browser
const SEARCH_APP = "PRSOBFP46H";
const SEARCH_KEY = "9aa7d31610cba78851c9b1f63776a9dd";
const TODAY_HITS = 100; // today's come by relevance, so the most liked can be far down
const SEARCH_INDEX: Partial<Record<Sort, string>> = { latest: "Article_timestamp_desc_production" };

interface DevArticle {
  title: string;
  url: string;
  description?: string;
  published_timestamp?: string;
  cover_image?: string | null;
  social_image?: string | null;
  public_reactions_count?: number;
  comments_count?: number;
  user?: { profile_image_90?: string; name?: string };
}

export function parseDevArticle(a: DevArticle): RawItem | null {
  if (!a.title || !a.url?.startsWith("https://")) return null;
  return rawItem("devto", {
    title: clip(a.title, 300),
    url: a.url,
    author: a.user?.name ?? "",
    avatar: a.user?.profile_image_90,
    description: clip(a.description),
    publishedAt: isoOrNull(a.published_timestamp),
    discussionUrl: `${a.url}#comments`,
    thumbnail: [a.cover_image, a.social_image].find((u) => u?.startsWith("https://")) ?? null,
    metrics: { score: a.public_reactions_count, comments: a.comments_count },
  });
}

export const articles = (path: string) => fetchJson<DevArticle[]>(`https://dev.to/api/articles${path}`);

/** cursor null (live refresh) = page 1 plus today's top articles and the newest ones; cursor n = page n. */
export async function fetchDevTo(cursor: string | null): Promise<Page> {
  const page = cursor === null ? 1 : Math.max(1, Number(cursor) || 1);
  const [month, ...live] = await Promise.all([
    articles(`?top=30&per_page=${PER_PAGE}&page=${page}`),
    ...(cursor === null ? [articles(`?top=1&per_page=${PER_PAGE}`), articles(`/latest?per_page=${NEWEST_PER_REFRESH}`)].map((read) => read.catch(() => [])) : []),
  ]);
  return { items: [...live.flat(), ...month].map(parseDevArticle).filter((i): i is RawItem => i !== null), next: month.length === PER_PAGE && page < MAX_PAGE ? String(page + 1) : null };
}

interface DevHit {
  title: string;
  path?: string;
  body?: string;
  tag_list?: string[];
  published_at?: number; // epoch seconds
  main_image?: string | null;
  public_reactions_count?: number;
  comments_count?: number;
  user?: { profile_image_90?: string; name?: string };
}

/** DEV's own article search: most relevant first, newest first, or only today's (top). It finds the words anywhere in a long article, so results are re-checked. */
export async function searchDevTo(query: string, page: number, sort: Sort = "hot"): Promise<RawItem[]> {
  if (page >= MAX_PAGE) return [];
  const params = new URLSearchParams({ query, hitsPerPage: String(PER_PAGE), page: String(page), queryType: "prefixNone", "x-algolia-application-id": SEARCH_APP, "x-algolia-api-key": SEARCH_KEY });
  if (sort === "top") {
    params.set("numericFilters", `published_at>${Math.floor(dayAgo() / 1000)}`);
    params.set("hitsPerPage", String(TODAY_HITS));
  }
  const { hits } = await fetchJson<{ hits: DevHit[] }>(`https://${SEARCH_APP.toLowerCase()}-dsn.algolia.net/1/indexes/${SEARCH_INDEX[sort] ?? "Article_production"}?${params}`);
  return filterByQuery(hits, (h) => `${h.title} ${(h.tag_list ?? []).join(" ")} ${stripHtml(h.body)}`, query)
    .map((h) =>
      parseDevArticle({
        ...h,
        url: `https://dev.to${h.path}`,
        description: stripHtml(h.body),
        published_timestamp: h.published_at ? new Date(h.published_at * 1000).toISOString() : undefined,
        cover_image: h.main_image,
      }),
    )
    .filter((i): i is RawItem => i !== null);
}
