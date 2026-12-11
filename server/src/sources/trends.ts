import * as cheerio from "cheerio";

import { clip } from "../media.js";
import type { Page, RawItem } from "../types.js";
import { isoOrNull, rawItem } from "./feedItem.js";
import { fetchText } from "./http.js";
import { stepOf } from "./interests.js";

/** Google Trends "trending now" from its public RSS: each story is a trending search with the news behind it. One country per page. */
const GEOS = ["US", "GB", "IN", "CA", "AU", "DE", "FR", "BR", "JP", "MX", "ES", "IT", "ID", "NG", "ZA", "KR", "TR", "PH", "SG", "NL"] as const;

/** "200+", "2K+", "1M+" -> a number. */
const searches = (raw: string): number | undefined => {
  const m = /^([\d,.]+)\s*([KM]?)/i.exec(raw.trim());
  if (!m) return undefined;
  return Math.round(Number(m[1]!.replace(/,/g, "")) * ({ "": 1, K: 1e3, M: 1e6 }[m[2]!.toUpperCase() as "" | "K" | "M"] ?? 1));
};

export function parseTrends(xml: string): RawItem[] {
  const $ = cheerio.load(xml, { xml: true });
  return $("item")
    .toArray()
    .flatMap((el) => {
      const item = $(el);
      const term = item.children("title").first().text().trim();
      const news = item.find("ht\\:news_item").first();
      const url = news.find("ht\\:news_item_url").text().trim();
      if (!term || !url.startsWith("https://")) return [];
      const headline = news.find("ht\\:news_item_title").text().trim();
      const picture = item.children("ht\\:picture").text().trim();
      return [
        rawItem("trends", {
          title: term,
          url,
          author: news.find("ht\\:news_item_source").text().trim(),
          description: clip(headline),
          publishedAt: isoOrNull(item.children("pubDate").text()),
          thumbnail: picture.startsWith("https://") ? picture : null,
          metrics: { views: searches(item.children("ht\\:approx_traffic").text()) },
        }),
      ];
    });
}

/** cursor null (live refresh) = the US; cursor n = the n-th country. */
export async function fetchTrends(cursor: string | null): Promise<Page> {
  const step = stepOf(cursor);
  const items = parseTrends(await fetchText(`https://trends.google.com/trending/rss?geo=${GEOS[step]}`));
  return { items, next: step + 1 < GEOS.length ? String(step + 1) : null };
}
