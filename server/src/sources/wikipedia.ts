import { clip, stripHtml } from "../media.js";
import type { Page, RawItem } from "../types.js";
import { isoOrNull, rawItem } from "./feedItem.js";
import { fetchJson } from "./http.js";
import { stepOf } from "./interests.js";
import { spaced } from "./spaced.js";

/** Wikipedia: today's "In the news" stories, then the most-read articles, from the public feed API. */
const DAY_MS = 86_400_000;
const MAX_DAYS = 365;
const queue = spaced(3_000); // the API answers 429 to quick bursts
const USER_AGENT = "ActiveNews/1.0 (open-source news reader)"; // Wikimedia throttles anonymous browser-like clients and asks API users to identify themselves

interface Page_ {
  title: string;
  extract?: string;
  description?: string;
  thumbnail?: { source: string };
  views?: number;
  content_urls?: { desktop?: { page?: string } };
}
interface Feed {
  news?: { story?: string; links?: Page_[] }[];
  mostread?: { articles?: Page_[] };
}

const https = (u: string | undefined) => (u?.startsWith("https://") ? u : null);

export function parseWikipedia(feed: Feed, now = Date.now()): RawItem[] {
  const published = isoOrNull(now);
  const news = (feed.news ?? []).flatMap((n) => {
    const lead = n.links?.find((l) => https(l.content_urls?.desktop?.page));
    const url = https(lead?.content_urls?.desktop?.page);
    const title = clip(stripHtml(n.story), 300);
    return url && title ? [rawItem("wikipedia", { title, url, author: "In the news", description: clip(lead?.extract), publishedAt: published, thumbnail: https(lead?.thumbnail?.source) })] : [];
  });
  const read = (feed.mostread?.articles ?? []).flatMap((a) => {
    const url = https(a.content_urls?.desktop?.page);
    const title = a.title.replace(/_/g, " ");
    if (!url || title === "Main Page" || title.includes(":")) return []; // special pages are not stories
    return [rawItem("wikipedia", { title, url, author: "Most read", description: clip(a.description ? `${a.description}. ${a.extract ?? ""}` : a.extract), publishedAt: published, thumbnail: https(a.thumbnail?.source), metrics: { views: a.views } })];
  });
  return [...news, ...read];
}

/** cursor null (live refresh) = today; cursor n = n days back. A day not published yet (early in the UTC day) is read as the one before it. */
export async function fetchWikipedia(cursor: string | null): Promise<Page> {
  const back = stepOf(cursor);
  const day = Date.now() - back * DAY_MS;
  const [y, m, d] = new Date(day).toISOString().slice(0, 10).split("-");
  let items: RawItem[] = [];
  try {
    items = parseWikipedia(await queue(() => fetchJson<Feed>(`https://en.wikipedia.org/api/rest_v1/feed/featured/${y}/${m}/${d}`, undefined, USER_AGENT)), day);
  } catch (err) {
    if (back > 0) throw err;
    const [y2, m2, d2] = new Date(day - DAY_MS).toISOString().slice(0, 10).split("-");
    items = parseWikipedia(await queue(() => fetchJson<Feed>(`https://en.wikipedia.org/api/rest_v1/feed/featured/${y2}/${m2}/${d2}`, undefined, USER_AGENT)), day - DAY_MS);
  }
  return { items, next: back + 1 < MAX_DAYS ? String(back + 1) : null };
}
