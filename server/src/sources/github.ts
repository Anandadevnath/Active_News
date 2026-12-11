import * as cheerio from "cheerio";

import { clip } from "../media.js";
import type { Page, RawItem } from "../types.js";
import { rawItem } from "./feedItem.js";
import { fetchText } from "./http.js";

/** GitHub Trending (today), read from the public trending page; the repos that gained the most stars. */
const PAGE_MAX_BYTES = 3 * 1024 * 1024;
const num = (s: string) => Number(s.replace(/[^\d]/g, "")) || undefined;

export function parseTrending(html: string): RawItem[] {
  const $ = cheerio.load(html);
  return $("article.Box-row")
    .toArray()
    .flatMap((el) => {
      const row = $(el);
      const path = row.find("h2 a").first().attr("href")?.trim(); // "/owner/repo"
      if (!path || !/^\/[^/]+\/[^/]+$/.test(path)) return [];
      const today = num(row.find("span.d-inline-block.float-sm-right").text());
      return [
        rawItem("github", {
          title: path.slice(1),
          url: `https://github.com${path}`,
          author: row.find('[itemprop="programmingLanguage"]').text().trim(),
          description: clip(row.find("p").first().text()),
          metrics: { score: today ?? num(row.find(`a[href$="/stargazers"]`).first().text()) },
        }),
      ];
    });
}

export async function fetchGitHub(): Promise<Page> {
  const items = parseTrending(await fetchText("https://github.com/trending", 15_000, PAGE_MAX_BYTES));
  if (items.length === 0) throw new Error("GitHub Trending returned no repositories");
  return { items, next: null };
}
