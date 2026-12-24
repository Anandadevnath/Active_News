import * as cheerio from "cheerio";

import { searchText } from "../feed.js";
import { clip } from "../media.js";
import type { Page, RawItem, Sort } from "../types.js";
import { rawItem } from "./feedItem.js";
import { fetchJson, fetchText } from "./http.js";
import { stepOf } from "./interests.js";
import { QueryPager, windowPage, type WindowCursor } from "./pager.js";

/** GitHub Trending (read from the public trending page) plus "hidden gems": young, active repos with few stars, from the search API. */
const PAGE_MAX_BYTES = 3 * 1024 * 1024;
const LANGUAGES = ["python", "javascript", "typescript", "go", "rust", "java", "c++", "c", "c%23", "php", "ruby", "swift", "kotlin", "shell", "html"];
/** Page 0-2: all languages today / this week / this month; then each language's weekly list. */
const PAGES = [
  ...(["daily", "weekly", "monthly"] as const).map((since) => ({ lang: "", since, gems: false })),
  ...LANGUAGES.map((lang) => ({ lang, since: "weekly", gems: false })),
  ...["", ...LANGUAGES].map((lang) => ({ lang, since: "", gems: true })), // then hidden gems: all languages, then each
];
const DAYS: Record<string, number> = { daily: 1, weekly: 7, monthly: 30 };
const DAY = 86_400_000;
const day = (ago: number) => new Date(Date.now() - ago * DAY).toISOString().slice(0, 10);

interface Repo {
  full_name: string;
  html_url: string;
  description?: string | null;
  language?: string | null;
  stargazers_count: number;
  created_at?: string;
  owner?: { avatar_url?: string };
}
const num = (s: string) => Number(s.replace(/[^\d]/g, "")) || undefined;

/** `days`: how many the list's star counts cover. The score is stars a day, so a month's list does not drown today's. */
export function parseTrending(html: string, days = 1): RawItem[] {
  const $ = cheerio.load(html);
  return $("article.Box-row")
    .toArray()
    .flatMap((el) => {
      const row = $(el);
      const path = row.find("h2 a").first().attr("href")?.trim(); // "/owner/repo"
      if (!path || !/^\/[^/]+\/[^/]+$/.test(path)) return [];
      const stars = num(row.find("span.d-inline-block.float-sm-right").text());
      return [
        rawItem("github", {
          title: path.slice(1),
          url: `https://github.com${path}`,
          author: row.find('[itemprop="programmingLanguage"]').text().trim(),
          description: clip(row.find("p").first().text()),
          metrics: { score: stars && Math.round(stars / days) },
        }),
      ];
    });
}

export function parseGem(r: Repo, label = "Hidden gem"): RawItem | null {
  if (!r.full_name || !r.html_url?.startsWith("https://github.com/")) return null;
  return rawItem("github", {
    title: r.full_name,
    url: r.html_url,
    author: [label, r.language].filter(Boolean).join(" · "),
    description: clip(r.description ?? ""),
    publishedAt: r.created_at ?? null,
    metrics: { score: r.stargazers_count },
  });
}

/** Repos made in the last 6 months, pushed to in the last 2 weeks, with 20-1500 stars: good work most people have not seen. */
async function fetchGems(lang: string): Promise<RawItem[]> {
  // shortcut: unauthenticated search API allows 10 requests/min, add a GITHUB_TOKEN header if gems paging gets throttled
  const q = `stars:20..1500 created:>${day(180)} pushed:>${day(14)}${lang ? ` language:${decodeURIComponent(lang)}` : ""}`;
  const res = await fetchJson<{ items?: Repo[] }>(`https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=30`);
  return (res.items ?? []).flatMap((r) => parseGem(r) ?? []);
}

const firstList = new Map<string, number>(); // repo -> the first list it was on: one repo's stars a day must not jump between two lists

/** cursor null (live refresh) = today's top repos; cursor n = the n-th list, without the repos of the lists before it. */
export async function fetchGitHub(cursor: string | null): Promise<Page> {
  const step = stepOf(cursor);
  const { lang, since, gems } = PAGES[step]!;
  const items = gems ? await fetchGems(lang) : parseTrending(await fetchText(`https://github.com/trending${lang ? `/${lang}` : ""}?since=${since}`, 15_000, PAGE_MAX_BYTES), DAYS[since]);
  if (items.length === 0 && step === 0) throw new Error("GitHub Trending returned no repositories");
  const own = items.filter((i) => {
    const first = Math.min(firstList.get(i.url) ?? step, step);
    firstList.set(i.url, first);
    return first === step;
  });
  return { items: own, next: step + 1 < PAGES.length ? String(step + 1) : null };
}

/** One page of GitHub's repo search, by its best match or `sort`; `days`: only repos made within that many, `newest` (ms): and none made later. */
async function searchRepos(query: string, page: number, perPage: number, sort?: "updated" | "stars", days: number | null = null, newest = Infinity): Promise<RawItem[]> {
  const time = (ms: number) => (Number.isFinite(ms) ? `${new Date(ms).toISOString().slice(0, 19)}Z` : "*");
  const made = days || newest < Infinity ? ` created:${time(days ? Date.now() - days * DAY : -Infinity)}..${time(newest)}` : "";
  const params = new URLSearchParams({ q: searchText(query).text + made, per_page: String(perPage), page: String(page + 1), ...(sort ? { sort, order: "desc" } : {}) });
  const res = await fetchJson<{ items?: Repo[] }>(`https://api.github.com/search/repositories?${params}`);
  return (res.items ?? []).flatMap((r) => parseGem(r, "") ?? []);
}

const latestPager = new QueryPager<WindowCursor>();

/** Live search over all of GitHub's repos: hot = its own best match, latest = newest made, top = most stars among those made in the last day. */
export async function searchGitHub(query: string, page: number, sort: Sort = "hot"): Promise<RawItem[]> {
  if (page >= 10) return []; // the search API serves at most 1000 results
  // GitHub cannot sort by age, only filter by it
  if (sort === "latest") return latestPager.page(query, page, (cursor) => windowPage(cursor, (days, n, newest) => searchRepos(query, n, days ? 100 : 30, "updated", days, newest)));
  return sort === "top" ? searchRepos(query, page, 30, "stars", 1) : searchRepos(query, page, 30);
}
