import type { Page, Platform, RawItem, Sort } from "../types.js";
import { fetchProductHunt, fetchSubstack, searchProductHunt, searchSubstack } from "./feeds.js";
import { fetchBluesky, searchBluesky } from "./bluesky.js";
import { fetchFourchan, searchFourchan } from "./fourchan.js";
import { fetchDevTo, searchDevTo } from "./devto.js";
import { fetchGitHub, searchGitHub } from "./github.js";
import { fetchHackerNews, searchHackerNews, watchHackerNews } from "./hackernews.js";
import { fetchInstagram, hasInstagram, searchInstagram } from "./instagram.js";
import { fetchLemmy, searchLemmy } from "./lemmy.js";
import { fetchMastodon, searchMastodon } from "./mastodon.js";
import { hasMonid } from "./monid.js";
import { fetchNews, searchNews } from "./news.js";
import { fetchTrends, searchTrends } from "./trends.js";
import { fetchX, hasX, searchX } from "./x.js";
import { fetchYouTube, searchYouTube } from "./youtube.js";

const MINUTE = 60_000;

export interface SourceDef {
  /** cursor null = the live first page (used for refresh); otherwise a deeper page. */
  fetch: (cursor: string | null) => Promise<Page>;
  /** Live search on the platform itself (newest first for "latest" where it can); without one, only the collected pool is searched. */
  search?: (query: string, page: number, sort: Sort) => Promise<RawItem[]>;
  /** The orders `search` has beside the platform's best matches. */
  orders?: readonly Sort[];
  intervalMs: number;
  /** The first page is the platform's complete live set: drop collected items it no longer lists. */
  replaceOnRefresh?: boolean;
  /** A live stream: calls `push` with new stories the moment the platform publishes them; returns a stop function. */
  live?: (push: (items: RawItem[]) => void) => () => void;
  /** Stories kept ready past the reader's next screenful (default 10); more for slow platforms, so a page is fetched before it is needed. */
  readAhead?: number;
  /** The platform's own order is its Hot: its counts cover different periods, so they cannot be compared. */
  ranked?: boolean;
  /** How soon an empty platform retries after a failed refresh (default 30 s); longer for platforms that punish retries. */
  retryMs?: number;
}

const SOURCES: Record<Platform, SourceDef> = {
  hackernews: { fetch: fetchHackerNews, search: searchHackerNews, orders: ["latest", "top"], live: watchHackerNews, intervalMs: 1 * MINUTE }, // new stories arrive live
  "4chan": { fetch: fetchFourchan, search: searchFourchan, intervalMs: 3 * MINUTE, replaceOnRefresh: true }, // one pass reads ~50 boards, 1 per second
  youtube: { fetch: fetchYouTube, search: searchYouTube, orders: ["latest", "top", "rising"], intervalMs: 3 * MINUTE },
  bluesky: { fetch: fetchBluesky, search: searchBluesky, orders: ["latest", "top"], intervalMs: 1 * MINUTE }, // public API, no login; three requests per refresh
  mastodon: { fetch: fetchMastodon, search: searchMastodon, intervalMs: 2 * MINUTE }, // mastodon.social public API
  lemmy: { fetch: fetchLemmy, search: searchLemmy, orders: ["latest", "top", "discussed"], intervalMs: 2 * MINUTE }, // lemmy.world public API
  instagram: { fetch: fetchInstagram, search: searchInstagram, intervalMs: 10 * MINUTE, retryMs: 10 * MINUTE, readAhead: 12 }, // logged-in private API: a 429 means back off, not retry in 30 s
  x: { fetch: fetchX, search: searchX, intervalMs: 3 * MINUTE, retryMs: 5 * MINUTE }, // logged-in private API, requests spaced 1.5 s
  facebook: { fetch: () => Promise.reject(new Error("Facebook is read only through the browser extension")), intervalMs: 30 * MINUTE }, // never enabled: the reader's own login stays in the reader's browser
  quora: { fetch: () => Promise.reject(new Error("Quora is read only through the browser extension")), intervalMs: 30 * MINUTE }, // never enabled, like Facebook
  reddit: { fetch: () => Promise.reject(new Error("Reddit is read only through the browser extension")), intervalMs: 30 * MINUTE }, // never enabled, like Facebook
  news: { fetch: fetchNews, search: searchNews, orders: ["latest"], intervalMs: 5 * MINUTE }, // Google News RSS, spaced 2 s apart
  trends: { fetch: fetchTrends, search: searchTrends, intervalMs: 10 * MINUTE }, // one country per page
  github: { fetch: fetchGitHub, search: searchGitHub, orders: ["latest", "top"], intervalMs: 30 * MINUTE, ranked: true }, // today / week / month, then per language
  producthunt: { fetch: fetchProductHunt, search: searchProductHunt, intervalMs: 15 * MINUTE },
  substack: { fetch: fetchSubstack, search: searchSubstack, orders: ["latest"], intervalMs: 15 * MINUTE },
  devto: { fetch: fetchDevTo, search: searchDevTo, orders: ["latest", "top"], intervalMs: 2 * MINUTE }, // ~7 new articles a minute
};

/** The sources this server can actually read: Instagram and X need session cookies, so each is left out until set. */
export function enabledSources(): Partial<Record<Platform, SourceDef>> {
  const limits: Partial<Record<Platform, boolean>> = { instagram: hasInstagram() || hasMonid(), x: hasX(), facebook: false, quora: false, reddit: false };
  return Object.fromEntries(Object.entries(SOURCES).filter(([p]) => limits[p as Platform] !== false)) as Partial<Record<Platform, SourceDef>>;
}
