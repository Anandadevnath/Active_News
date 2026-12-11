import * as cheerio from "cheerio";

import { clip } from "../media.js";
import type { Page, RawItem } from "../types.js";
import { isoOrNull, rawItem } from "./feedItem.js";
import { fetchText } from "./http.js";

/** Google Trends "trending now" (US) from its public RSS: each story is a trending search with the news behind it. */
const URL_ = "https://trends.google.com/trending/rss?geo=US";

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

/** One page: today's trending searches, in Google's order. */
export async function fetchTrends(): Promise<Page> {
  return { items: parseTrends(await fetchText(URL_)), next: null };
}
