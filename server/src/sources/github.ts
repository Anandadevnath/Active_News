import * as cheerio from "cheerio";

import { clip } from "../media.js";
import type { Page, RawItem } from "../types.js";
import { rawItem } from "./feedItem.js";
import { fetchText } from "./http.js";
import { stepOf } from "./interests.js";

/** GitHub Trending, read from the public trending page; the repos that gained the most stars. */
const PAGE_MAX_BYTES = 3 * 1024 * 1024;
const LANGUAGES = ["python", "javascript", "typescript", "go", "rust", "java", "c++", "c", "c%23", "php", "ruby", "swift", "kotlin", "shell", "html"];
/** Page 0-2: all languages today / this week / this month; then each language's weekly list. */
const PAGES = [...(["daily", "weekly", "monthly"] as const).map((since) => ({ lang: "", since })), ...LANGUAGES.map((lang) => ({ lang, since: "weekly" }))];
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

/** cursor null (live refresh) = today's top repos; cursor n = the n-th list. */
export async function fetchGitHub(cursor: string | null): Promise<Page> {
  const step = stepOf(cursor);
  const { lang, since } = PAGES[step]!;
  const items = parseTrending(await fetchText(`https://github.com/trending${lang ? `/${lang}` : ""}?since=${since}`, 15_000, PAGE_MAX_BYTES));
  if (items.length === 0 && step === 0) throw new Error("GitHub Trending returned no repositories");
  return { items, next: step + 1 < PAGES.length ? String(step + 1) : null };
}
