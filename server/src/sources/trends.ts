import * as cheerio from "cheerio";

import { clip } from "../media.js";
import type { Page, RawItem } from "../types.js";
import { isoOrNull, rawItem } from "./feedItem.js";
import { fetchText } from "./http.js";
import { filterByQuery } from "../feed.js";
import { stepOf } from "./interests.js";

/** Google Trends "trending now" from its public RSS: each story is a trending search with the news behind it. One country per page. */
const GEOS = ["US", "GB", "IN", "CA", "AU", "DE", "FR", "BR", "JP", "MX", "ES", "IT", "ID", "NG", "ZA", "KR", "TR", "PH", "SG", "NL"] as const;

/** "200+", "2K+", "1M+" -> a number. */
const searches = (raw: string): number | undefined => {
  const m = /^([\d,.]+)\s*([KM]?)/i.exec(raw.trim());
  if (!m) return undefined;
  return Math.round(Number(m[1]!.replace(/,/g, "")) * ({ "": 1, K: 1e3, M: 1e6 }[m[2]!.toUpperCase() as "" | "K" | "M"] ?? 1));
};

/**
 * Each trending search becomes a story, followed by the news articles Google lists behind it (about three per trend), so
 * a page shows the whole trending list rather than ten bare search terms. A trend with no article opens its Trends page.
 */
export function parseTrends(xml: string): RawItem[] {
  const $ = cheerio.load(xml, { xml: true });
  const seen = new Set<string>();
  return $("item")
    .toArray()
    .flatMap((el) => {
      const item = $(el);
      const term = item.children("title").first().text().trim();
      if (!term) return [];
      const views = searches(item.children("ht\\:approx_traffic").text());
      const publishedAt = isoOrNull(item.children("pubDate").text());
      const picture = item.children("ht\\:picture").text().trim();
      const articles = item
        .find("ht\\:news_item")
        .toArray()
        .map((n) => ({
          title: $(n).find("ht\\:news_item_title").text().trim(),
          url: $(n).find("ht\\:news_item_url").text().trim(),
          source: $(n).find("ht\\:news_item_source").text().trim(),
          image: $(n).find("ht\\:news_item_picture").text().trim(),
        }))
        .filter((a) => a.title && a.url.startsWith("https://") && !seen.has(a.url));
      const trend = rawItem("trends", {
        title: term,
        url: articles[0]?.url ?? "https://trends.google.com/trending",
        author: articles[0]?.source ?? "Google Trends",
        description: clip(articles[0]?.title),
        publishedAt,
        thumbnail: picture.startsWith("https://") ? picture : null,
        metrics: { views },
      });
      const related = articles.slice(1).map((a) =>
        rawItem("trends", { title: a.title, url: a.url, author: a.source, description: `Trending: ${term}`, publishedAt, thumbnail: a.image.startsWith("https://") ? a.image : null, metrics: { views } }),
      );
      for (const a of articles) seen.add(a.url);
      return [trend, ...related];
    });
}

/** cursor null (live refresh) = the US; cursor n = the n-th country. */
export async function fetchTrends(cursor: string | null): Promise<Page> {
  const step = stepOf(cursor);
  const items = parseTrends(await fetchText(`https://trends.google.com/trending/rss?geo=${GEOS[step]}`));
  return { items, next: step + 1 < GEOS.length ? String(step + 1) : null };
}

/** Google Trends has no search: read every country's trending list and keep the stories that match. One page. */
export async function searchTrends(query: string, page: number): Promise<RawItem[]> {
  if (page > 0) return [];
  const lists = await Promise.allSettled(GEOS.map(async (g) => parseTrends(await fetchText(`https://trends.google.com/trending/rss?geo=${g}`))));
  const all = lists.flatMap((l) => (l.status === "fulfilled" ? l.value : []));
  return filterByQuery([...new Map(all.map((i) => [i.url, i])).values()], (i) => `${i.title} ${i.description}`, query);
}
