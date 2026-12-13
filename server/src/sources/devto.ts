import { clip } from "../media.js";
import type { Page, RawItem } from "../types.js";
import { isoOrNull, rawItem } from "./feedItem.js";
import { fetchJson } from "./http.js";

/** DEV Community's top articles of the last 30 days, page after page, through its public API. */
const PER_PAGE = 30;
const MAX_PAGE = 50;

interface DevArticle {
  title: string;
  url: string;
  description?: string;
  published_timestamp?: string;
  cover_image?: string | null;
  social_image?: string | null;
  public_reactions_count?: number;
  comments_count?: number;
  user?: { name?: string };
}

export function parseDevArticle(a: DevArticle): RawItem | null {
  if (!a.title || !a.url?.startsWith("https://")) return null;
  return rawItem("devto", {
    title: clip(a.title, 300),
    url: a.url,
    author: a.user?.name ?? "",
    description: clip(a.description),
    publishedAt: isoOrNull(a.published_timestamp),
    discussionUrl: `${a.url}#comments`,
    thumbnail: [a.cover_image, a.social_image].find((u) => u?.startsWith("https://")) ?? null,
    metrics: { score: a.public_reactions_count, comments: a.comments_count },
  });
}

/** cursor null (live refresh) = page 1; cursor n = page n. */
export async function fetchDevTo(cursor: string | null): Promise<Page> {
  const page = cursor === null ? 1 : Math.max(1, Number(cursor) || 1);
  const articles = await fetchJson<DevArticle[]>(`https://dev.to/api/articles?top=30&per_page=${PER_PAGE}&page=${page}`);
  return { items: articles.map(parseDevArticle).filter((i): i is RawItem => i !== null), next: articles.length === PER_PAGE && page < MAX_PAGE ? String(page + 1) : null };
}

/** DEV's own article search, newest and most-liked mixed by its relevance. */
export async function searchDevTo(query: string, page: number): Promise<RawItem[]> {
  if (page + 1 > MAX_PAGE) return [];
  const articles = await fetchJson<DevArticle[]>(`https://dev.to/api/articles/search?q=${encodeURIComponent(query)}&per_page=${PER_PAGE}&page=${page + 1}`);
  return articles.map(parseDevArticle).filter((i): i is RawItem => i !== null);
}
